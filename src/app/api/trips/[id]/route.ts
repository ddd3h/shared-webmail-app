import { NextRequest, NextResponse } from 'next/server';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor } from '@/lib/work-auth';
import { toResponse, updateTrip, withdrawTrip } from '@/lib/trip-actions';

// PATCH /api/trips/:id
//  - the applicant edits a pending or rejected request (a rejected one is resubmitted);
//  - an admin/finance adjusts only the allowances (日当・加算金) of a pending or approved request.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return toResponse(await updateTrip(actor, id, await req.json().catch(() => ({}))));
}

// DELETE /api/trips/:id - withdraw your own pending or rejected request
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return toResponse(await withdrawTrip(actor, id));
}
