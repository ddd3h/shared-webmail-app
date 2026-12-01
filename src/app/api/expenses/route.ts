import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor, isFinance } from '@/lib/work-auth';
import { isValidMonth, monthRange } from '@/lib/work';
import { summarize } from '@/lib/expense';
import { loadSchedules } from '@/lib/pay-schedule-server';
import { claimInclude, createClaim, serializeClaim, toResponse } from '@/lib/expense-actions';

// GET /api/expenses?scope=mine|all&status=&month=YYYY-MM&userId=
// `mine` (default) is the caller's own claims; `all` is admin only.
// `summary` always covers the whole scope (not the status/month filter).
export async function GET(req: NextRequest) {
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const sp = new URL(req.url).searchParams;
  const all = sp.get('scope') === 'all';
  if (all && !isFinance(actor)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const month = sp.get('month');
  if (month && !isValidMonth(month)) return NextResponse.json({ error: 'invalid_query' }, { status: 400 });
  const status = sp.get('status');
  if (status && !['pending', 'approved', 'rejected', 'paid', 'to_reimburse', 'in_payslip', 'owed'].includes(status)) {
    return NextResponse.json({ error: 'invalid_query' }, { status: 400 });
  }

  const scope = all ? (sp.get('userId') ? { user_id: sp.get('userId')! } : {}) : { user_id: actor.id };
  const filter: any = { ...scope };
  if (month) { const { start, end } = monthRange(month); filter.expense_date = { gte: start, lt: end }; }
  // to_reimburse: nothing done yet / in_payslip: merged into an unpaid statement / owed: both
  if (status === 'to_reimburse') { filter.status = 'approved'; filter.payment_method = 'personal'; filter.payslip_id = null; }
  else if (status === 'in_payslip') { filter.status = 'approved'; filter.payment_method = 'personal'; filter.payslip_id = { not: null }; }
  else if (status === 'owed') { filter.status = 'approved'; filter.payment_method = 'personal'; }
  else if (status) filter.status = status;

  const [rows, scoped, { schedules }] = await Promise.all([
    prisma.expense_claims.findMany({ where: filter, include: claimInclude, orderBy: [{ expense_date: 'desc' }, { created_at: 'desc' }], take: 500 }),
    prisma.expense_claims.findMany({ where: scope, select: { status: true, payment_method: true, amount: true, payslip_id: true, user_id: true, user: { select: { name: true } } } }),
    loadSchedules(),
  ]);

  let byUser: { user_id: string; name: string; count: number; amount: number }[] | undefined;
  if (all) {
    const map = new Map<string, { user_id: string; name: string; count: number; amount: number }>();
    for (const c of scoped) {
      if (c.status !== 'approved' || c.payment_method !== 'personal' || c.payslip_id) continue;
      const e = map.get(c.user_id) ?? { user_id: c.user_id, name: c.user.name, count: 0, amount: 0 };
      e.count++; e.amount += c.amount; map.set(c.user_id, e);
    }
    byUser = [...map.values()].sort((a, b) => b.amount - a.amount);
  }
  return NextResponse.json({ items: rows.map(c => serializeClaim(c, schedules)), summary: summarize(scoped), to_reimburse_by_user: byUser });
}

// POST /api/expenses - submit a claim (multipart: fields + `file` receipts)
export async function POST(req: NextRequest) {
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  let fd: FormData;
  try { fd = await req.formData(); } catch { return NextResponse.json({ error: 'file_too_large' }, { status: 413 }); }
  return toResponse(await createClaim(actor, fd));
}
