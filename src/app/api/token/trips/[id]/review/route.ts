import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { reviewTrip, toResponse } from '@/lib/trip-actions';

// POST /api/token/trips/:id/review - { action: 'approve' | 'reject', comment? } (a comment is needed to reject).
// Same rules as the screen, including taking back an approval by rejecting an approved trip.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const t = await tokenActor(req, 'trips');
  if (t instanceof NextResponse) return t;
  return toResponse(await reviewTrip(t.actor, (await params).id, await req.json().catch(() => ({})), t.via));
}
