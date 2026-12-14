import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { getOwnTrip, toResponse, updateTrip, withdrawTrip } from '@/lib/trip-actions';

type Ctx = { params: Promise<{ id: string }> };

// GET /api/token/trips/:id - one of the token owner's trips (another's is 404)
export async function GET(req: NextRequest, { params }: Ctx) {
  const t = await tokenActor(req, 'trips');
  if (t instanceof NextResponse) return t;
  return toResponse(await getOwnTrip(t.actor, (await params).id));
}

// PATCH /api/token/trips/:id - edit an own pending or rejected trip (JSON; editing a rejected one resubmits it)
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const t = await tokenActor(req, 'trips');
  if (t instanceof NextResponse) return t;
  return toResponse(await updateTrip(t.actor, (await params).id, await req.json().catch(() => ({})), { ownOnly: true, via: t.via }));
}

// DELETE /api/token/trips/:id - withdraw an own pending or rejected trip (never another's, whatever the owner's roles)
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const t = await tokenActor(req, 'trips');
  if (t instanceof NextResponse) return t;
  return toResponse(await withdrawTrip(t.actor, (await params).id, { ownOnly: true, via: t.via }));
}
