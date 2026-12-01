import { NextRequest, NextResponse } from 'next/server';
import { tokenActor } from '@/lib/api-token-server';
import { reviewClaim, toResponse } from '@/lib/expense-actions';

// POST /api/token/expenses/:id/review - { action: 'approve' | 'reject', comment? } (a comment is needed to reject). Same rules as the screen.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const t = await tokenActor(req, 'expenses');
  if (t instanceof NextResponse) return t;
  return toResponse(await reviewClaim(t.actor, (await params).id, await req.json().catch(() => ({})), t.via));
}
