import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { reviewableExpenses } from '@/lib/expense-actions';

// GET /api/token/expenses/reviews - pending claims waiting for the token owner's decision (empty when they approve nothing)
export async function GET(req: NextRequest) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  return NextResponse.json({ items: (await reviewableExpenses(t.actor)) ?? [] });
}
