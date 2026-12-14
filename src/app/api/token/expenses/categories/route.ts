import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { EXPENSE_CATEGORIES } from '@/lib/expense';
import { unitsOf } from '@/lib/org-server';
import { linkableTrips } from '@/lib/trip-actions';

// GET /api/token/expenses/categories - what a claim can be filed as, the 部署 the owner can claim for (unit_id),
// and the owner's approved trips an expense can be linked to (trip_id).
export async function GET(req: NextRequest) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  const [units, trips] = await Promise.all([unitsOf(t.actor.id), linkableTrips(t.actor.id)]);
  return NextResponse.json({ categories: EXPENSE_CATEGORIES, units, trips });
}
