import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor, isAdmin } from '@/lib/work-auth';
import { approverIdsFor, loadReviewCtx, menuAccessOf } from '@/lib/org-server';

const ymd = (d: Date) => d.toISOString().slice(0, 10);

// GET /api/approvals - requests waiting for the caller's decision: everybody's for admins, otherwise those the caller may decide
// (approverIdsFor: the approvers of the 部署 the request is for, one level above when the applicant is an approver there; a 役員's requests: the other 役員).
export async function GET() {
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const admin = isAdmin(actor);
  if (!admin && !(await menuAccessOf(actor)).can_approve) return NextResponse.json({ expenses: [], trips: [], allowed: false });
  const ctx = admin ? null : await loadReviewCtx();
  const mine = <T extends { user_id: string; unit_id: string | null }>(r: T) => !ctx || approverIdsFor(ctx, r.user_id, r.unit_id).has(actor.id);
  const notMine = admin ? {} : { user_id: { not: actor.id } };

  const [expenses, trips] = await Promise.all([
    prisma.expense_claims.findMany({ where: { status: 'pending', ...notMine }, orderBy: { created_at: 'asc' }, take: 500, include: { user: { select: { id: true, name: true } }, unit: { select: { id: true, name: true } }, receipts: { select: { id: true, filename: true }, orderBy: { created_at: 'asc' } } } }),
    prisma.business_trips.findMany({ where: { status: 'pending', ...notMine }, orderBy: { created_at: 'asc' }, take: 500, include: { user: { select: { id: true, name: true } }, unit: { select: { id: true, name: true } } } }),
  ]);
  return NextResponse.json({
    allowed: true,
    expenses: expenses.filter(mine).slice(0, 200).map(c => ({ id: c.id, user: c.user, unit: c.unit, receipts: c.receipts, title: c.title, category: c.category, amount: c.amount, payment_method: c.payment_method, expense_date: ymd(c.expense_date) })),
    trips: trips.filter(mine).slice(0, 200).map(t => ({ id: t.id, user: t.user, unit: t.unit, destination: t.destination, purpose: t.purpose, start_date: ymd(t.start_date), end_date: ymd(t.end_date) })),
  });
}
