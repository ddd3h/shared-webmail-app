import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { createTrip, listTrips, toResponse } from '@/lib/trip-actions';

// API token (scope: trips) - docs/36_api_tokens.md
// GET /api/token/trips?status=pending|approved|rejected|cancelled - the token owner's own trips
export async function GET(req: NextRequest) {
  const t = await tokenActor(req, 'trips');
  if (t instanceof NextResponse) return t;
  return toResponse(await listTrips(t.actor, { status: new URL(req.url).searchParams.get('status') }));
}

// POST /api/token/trips - a new business trip request (JSON: the same fields as the screen)
export async function POST(req: NextRequest) {
  const t = await tokenActor(req, 'trips');
  if (t instanceof NextResponse) return t;
  return toResponse(await createTrip(t.actor, await req.json().catch(() => ({})), t.via));
}
