import { NextRequest, NextResponse } from 'next/server';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor } from '@/lib/work-auth';
import { cancelTrip, toResponse } from '@/lib/trip-actions';

// POST /api/trips/:id/cancel - call off an approved trip (the applicant or an admin/finance).
// Expenses already linked to it stay linked.
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return toResponse(await cancelTrip(actor, id));
}
