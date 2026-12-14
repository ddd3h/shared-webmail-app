import { NextRequest, NextResponse } from 'next/server';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor } from '@/lib/work-auth';
import { createTrip, listTrips, toResponse } from '@/lib/trip-actions';

// GET /api/trips?scope=mine|all&status=&userId=   (`all` is admin/finance only)
export async function GET(req: NextRequest) {
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const sp = new URL(req.url).searchParams;
  return toResponse(await listTrips(actor, {
    scopeAll: sp.get('scope') === 'all',
    status: sp.get('status'),
    userId: sp.get('userId'),
  }));
}

// POST /api/trips - submit a business trip request
export async function POST(req: NextRequest) {
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return toResponse(await createTrip(actor, await req.json().catch(() => ({}))));
}
