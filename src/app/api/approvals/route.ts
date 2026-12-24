import { NextResponse } from 'next/server';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor } from '@/lib/work-auth';
import { reviewableExpenses } from '@/lib/expense-actions';
import { reviewableTrips } from '@/lib/trip-actions';
import { canUseFeature } from '@/lib/features';

// GET /api/approvals - requests waiting for the caller's decision: everybody's for admins, otherwise those the caller may decide
// (approverIdsFor: the approvers of the 部署 the request is for, one level above when the applicant is an approver there; a 役員's requests: the other 役員).
export async function GET() {
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  // 経費・出張の機能を使わないアカウントには何も返さない（画面と合わせる）
  if (!canUseFeature(actor, 'expenses')) return NextResponse.json({ allowed: false, expenses: [], trips: [] });

  const [expenses, trips] = await Promise.all([reviewableExpenses(actor), reviewableTrips(actor)]);
  if (!expenses && !trips) return NextResponse.json({ expenses: [], trips: [], allowed: false });
  return NextResponse.json({ allowed: true, expenses: expenses ?? [], trips: trips ?? [] });
}
