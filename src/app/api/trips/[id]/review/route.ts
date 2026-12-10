import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { getSession, requireAuth } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { getActor } from '@/lib/work-auth';
import { canReviewRequest } from '@/lib/org-server';
import { notifyTripReviewed } from '@/lib/work-notify';

const schema = z.object({ action: z.enum(['approve', 'reject']), comment: z.string().trim().max(1000).optional() });

// POST /api/trips/:id/review - approve a pending request, or reject a pending / approved one (admins, or approvers of the 部署 the trip is for).
// Rejecting an approved request takes the approval back (承認を取り消して却下). With more than one admin, nobody approves their own request.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  const { action, comment } = parsed.data;
  if (action === 'reject' && !comment) return NextResponse.json({ error: 'comment_required' }, { status: 400 });

  const trip = await prisma.business_trips.findUnique({ where: { id } });
  if (!trip) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  // admins, or a unit head whose 役職 allows approving the applicant's requests
  if (!(await canReviewRequest(actor, trip))) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  // reject works for a pending request and for taking back an approval (approved -> rejected). approve only for pending.
  const fromApproved = action === 'reject' && trip.status === 'approved';
  if (trip.status !== 'pending' && !fromApproved) return NextResponse.json({ error: 'not_pending' }, { status: 409 });
  if (trip.user_id === actor.id && (await prisma.users.count({ where: { role: 'admin' } })) > 1) {
    return NextResponse.json({ error: 'self_approval' }, { status: 403 });
  }
  const res = await prisma.business_trips.updateMany({
    where: { id, status: action === 'reject' ? { in: ['pending', 'approved'] } : 'pending' },
    data: { status: action === 'approve' ? 'approved' : 'rejected', reviewed_by_id: actor.id, reviewed_at: new Date(), review_comment: comment || null },
  });
  if (res.count === 0) return NextResponse.json({ error: 'not_pending' }, { status: 409 });
  await logAudit({
    actorUserId: actor.id, actionType: fromApproved ? 'trip_reject_approved' : `trip_${action}`, targetType: 'business_trips', targetId: id,
    metadata: { user_id: trip.user_id, ...(fromApproved ? { previous_status: 'approved' } : {}) },
  });
  if (fromApproved) void notifyTripReviewed(id, action, { revoked: true });
  else void notifyTripReviewed(id, action);
  return NextResponse.json({ ok: true });
}
