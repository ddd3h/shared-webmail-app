import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor, isFinance } from '@/lib/work-auth';
import { generatePayslipPdf } from '@/lib/payslip-pdf';
import { payslipPdfTitle } from '@/lib/payslip-sheet';
import { companyName, payslipAttendance } from '@/lib/payslip-server';
import type { WorkerType } from '@/lib/work';

// GET /api/work/payslips/:id/pdf - the statement as a PDF.
// The owner can download their own statement; finance staff and admins can download anyone's (as with GET /api/work/payslips).
// Only a paid statement is offered: a planned one can still change, so it gets 409 payslip_not_paid.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const p = await prisma.payslips.findUnique({
    where: { id },
    include: {
      items: { orderBy: { sort: 'asc' } },
      expense_claims: { select: { id: true, title: true, amount: true, expense_date: true }, orderBy: { expense_date: 'asc' } },
      user: { select: { id: true, name: true, worker_type: true, org_memberships: { select: { unit: { select: { name: true } } }, orderBy: [{ unit: { sort: 'asc' } }, { unit: { name: 'asc' } }] } } },
    },
  });
  // Do not tell someone who may not see the statement whether its id exists.
  if (!p || (p.user_id !== actor.id && !isFinance(actor))) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  // Checked after the 404 above, so someone who may not see the statement learns nothing about its state either.
  if (p.status !== 'paid') {
    return NextResponse.json({ error: 'payslip_not_paid' }, { status: 409 });
  }

  let pdf: Uint8Array;
  try {
    const worker_type = p.user.worker_type as WorkerType;
    const [company, attendance] = await Promise.all([companyName(), payslipAttendance({ ...p, user: { id: p.user.id, worker_type } })]);
    pdf = await generatePayslipPdf({
      id: p.id,
      pay_month: p.pay_month,
      title: p.title,
      pay_date: p.pay_date ? p.pay_date.toISOString().slice(0, 10) : null,
      note: p.note,
      user: { name: p.user.name, worker_type },
      company: company.name,
      units: p.user.org_memberships.map(m => m.unit.name),
      attendance,
      items: p.items.map(i => ({ kind: i.kind, label: i.label, amount: i.amount })),
      claims: p.expense_claims.map(c => ({ id: c.id, title: c.title, amount: c.amount, expense_date: c.expense_date.toISOString().slice(0, 10) })),
    });
  } catch (err) {
    console.error('[payslip-pdf] failed to generate', id, err);
    return NextResponse.json({ error: 'pdf_failed' }, { status: 500 });
  }

  const filename = `${payslipPdfTitle(p.title)}_${p.pay_month}.pdf`;
  return new NextResponse(Buffer.from(pdf), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Length': String(pdf.byteLength),
      'Content-Disposition': `attachment; filename="payslip-${p.pay_month}.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
