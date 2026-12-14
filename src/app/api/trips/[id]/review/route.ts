import { NextRequest, NextResponse } from 'next/server';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor } from '@/lib/work-auth';
import { reviewTrip, toResponse } from '@/lib/trip-actions';

// POST /api/trips/:id/review - approve a pending request, or reject a pending / approved one (admins, or approvers of the 部署 the trip is for).
// Rejecting an approved request takes the approval back (承認を取り消して却下). With more than one admin, nobody approves their own request.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  return toResponse(await reviewTrip(actor, id, await req.json().catch(() => ({}))));
}
