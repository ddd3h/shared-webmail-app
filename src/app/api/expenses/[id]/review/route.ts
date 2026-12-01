import { NextRequest, NextResponse } from 'next/server';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor } from '@/lib/work-auth';
import { reviewClaim, toResponse } from '@/lib/expense-actions';

// POST /api/expenses/:id/review - approve or reject a pending claim (admins, or approvers of the 部署 the claim is for).
// With more than one admin, nobody approves their own claim.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  return toResponse(await reviewClaim(actor, id, await req.json().catch(() => ({}))));
}
