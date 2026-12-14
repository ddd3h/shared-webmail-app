import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { reviewableTrips } from '@/lib/trip-actions';

// GET /api/token/trips/reviews - pending trips waiting for the token owner's decision (empty when they approve nothing)
export async function GET(req: NextRequest) {
  const t = await tokenActor(req, 'trips');
  if (t instanceof NextResponse) return t;
  return NextResponse.json({ items: (await reviewableTrips(t.actor)) ?? [] });
}
