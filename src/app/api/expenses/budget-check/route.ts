import { NextRequest, NextResponse } from 'next/server';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor } from '@/lib/work-auth';
import { previewBudget, toResponse } from '@/lib/expense-actions';

// POST /api/expenses/budget-check { unit_id?, expense_date, amount, claim_id? } - would this claim of mine go over a budget?
// Answers what follows (reject / escalate / warn, null = within) and by how much; never how large the budget is.
export async function POST(req: NextRequest) {
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return toResponse(await previewBudget(actor, await req.json().catch(() => ({}))));
}
