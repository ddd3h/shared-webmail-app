import { NextRequest, NextResponse } from 'next/server';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor } from '@/lib/work-auth';
import { deleteClaim, toResponse, updateOwnClaim } from '@/lib/expense-actions';

// PATCH /api/expenses/:id - the claimant edits a pending or rejected claim. Editing a rejected claim resubmits it for approval.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  return toResponse(await updateOwnClaim(session.userId, id, await req.json().catch(() => ({}))));
}

// DELETE /api/expenses/:id - the claimant withdraws a pending/rejected claim; admins can delete any unpaid one.
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return toResponse(await deleteClaim(actor, id));
}
