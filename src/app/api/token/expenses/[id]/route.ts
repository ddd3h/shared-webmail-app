import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { deleteClaim, getOwnClaim, toResponse, updateOwnClaim } from '@/lib/expense-actions';

type Ctx = { params: Promise<{ id: string }> };

// GET /api/token/expenses/:id - one of the token owner's claims (another's is 404)
export async function GET(req: NextRequest, { params }: Ctx) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  return toResponse(await getOwnClaim(t.actor, (await params).id));
}

// PATCH /api/token/expenses/:id - edit an own pending or rejected claim (JSON; editing a rejected one resubmits it)
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  return toResponse(await updateOwnClaim(t.actor.id, (await params).id, await req.json().catch(() => ({})), t.via));
}

// DELETE /api/token/expenses/:id - withdraw an own pending or rejected claim (never another's, whatever the owner's roles)
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  return toResponse(await deleteClaim(t.actor, (await params).id, { ownOnly: true, via: t.via }));
}
