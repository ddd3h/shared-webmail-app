import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { EXPENSE_CATEGORIES } from '@/lib/expense';
import { unitsOf } from '@/lib/org-server';

// GET /api/token/expenses/categories - what a claim can be filed as, and the 部署 the owner can claim for (unit_id)
export async function GET(req: NextRequest) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  return NextResponse.json({ categories: EXPENSE_CATEGORIES, units: await unitsOf(t.actor.id) });
}
