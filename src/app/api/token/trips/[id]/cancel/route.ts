import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { cancelTrip, toResponse } from '@/lib/trip-actions';

// POST /api/token/trips/:id/cancel - call off one of the token owner's approved trips (linked expenses stay linked)
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const t = await tokenActor(req, 'trips');
  if (t instanceof NextResponse) return t;
  return toResponse(await cancelTrip(t.actor, (await params).id, { ownOnly: true, via: t.via }));
}
