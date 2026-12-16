// The rules of business trip requests, shared by the screen's routes (/api/trips/...) and the API-token routes (/api/token/trips/...).
// Each function takes the person acting and returns what to answer; the routes only turn that into a response.
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { type Actor, isAdmin, isFinance } from '@/lib/work-auth';
import { isValidDateString, jstDateString, toDbDate, type WorkerType } from '@/lib/work';
import { MAX_TRIP_DAYS, canEditTrip, tripClosingDate, tripDays } from '@/lib/trip';
import { loadSchedules } from '@/lib/pay-schedule-server';
import { DEFAULT_SCHEDULES, type PaySchedule } from '@/lib/pay-schedule';
import { findOverlap, linesData, loadSelection, serializeTrip, tripInclude } from '@/lib/trip-server';
import { notifyTripSubmitted, notifyTripReviewed } from '@/lib/work-notify';
import { approverIdsFor, canReviewRequest, loadReviewCtx, menuAccessOf, resolveUnit, unitsOf } from '@/lib/org-server';
import { selfDealing } from '@/lib/finance-guard';
import type { TokenVia } from '@/lib/api-token';

export type ActionResult<T = unknown> = { ok: true; status: number; body: T } | { ok: false; status: number; error: string; extra?: Record<string, unknown> };
const done = <T>(body: T, status = 200): ActionResult<T> => ({ ok: true, status, body });
const fail = (status: number, error: string, extra?: Record<string, unknown>): ActionResult<never> => ({ ok: false, status, error, extra });
export const toResponse = (r: ActionResult) => (r.ok ? NextResponse.json(r.body, { status: r.status }) : NextResponse.json({ error: r.error, ...(r.extra ?? {}) }, { status: r.status }));
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const scheduleFor = (schedules: Record<string, PaySchedule>, workerType: string) => schedules[workerType] ?? DEFAULT_SCHEDULES[(workerType as WorkerType)] ?? DEFAULT_SCHEDULES.employee;

/** May the applicant still change this trip? Approved trips are editable until the closing date of the period their start date falls in. */
export async function tripCanBeEdited(
  trip: { status: string; start_date: Date; user?: { worker_type: string } | null },
  now = new Date(),
): Promise<boolean> {
  if (trip.status === 'pending' || trip.status === 'rejected') return true;
  if (trip.status !== 'approved') return false;
  const { schedules } = await loadSchedules();
  const schedule = scheduleFor(schedules, trip.user?.worker_type ?? 'employee');
  return canEditTrip({ status: trip.status, start_date: ymd(trip.start_date) }, schedule, jstDateString(now));
}

async function serializeTripsWithEdit(rows: any[], now = new Date()) {
  const { schedules } = await loadSchedules();
  const today = jstDateString(now);
  return rows.map(t => {
    const start = ymd(t.start_date);
    const schedule = scheduleFor(schedules, t.user.worker_type);
    const canEdit = canEditTrip({ status: t.status, start_date: start }, schedule, today);
    return serializeTrip(t, {
      can_edit: canEdit,
      edit_until: canEdit && t.status === 'approved' ? tripClosingDate(start, schedule) : null,
    });
  });
}

const tripFields = {
  destination: z.string().trim().min(1).max(200),
  purpose: z.string().trim().min(1).max(2000),
  start_date: z.string().refine(isValidDateString),
  end_date: z.string().refine(isValidDateString),
  daily_type_id: z.string().nullable().optional(),
  addon_type_ids: z.array(z.string()).max(30).default([]),
  unit_id: z.string().min(1).nullable().optional(), // the 部署 applied for: one of the person's own (a person in several has to choose)
};
const createSchema = z.object(tripFields);
const allowanceFields = {
  daily_type_id: z.string().nullable().optional(),
  addon_type_ids: z.array(z.string()).max(30).default([]),
};
const updateSchema = z.object({
  ...tripFields,
});
const allowanceSchema = z.object(allowanceFields);
const reviewSchema = z.object({ action: z.enum(['approve', 'reject']), comment: z.string().trim().max(1000).optional() });

export type TripListQuery = { scopeAll?: boolean; status?: string | null; userId?: string | null };

/** My trips (or, for finance staff, everybody's with `scopeAll`). */
export async function listTrips(actor: Actor, query: TripListQuery = {}): Promise<ActionResult<{ items: unknown[]; pending_count: number }>> {
  const all = !!query.scopeAll;
  if (all && !isFinance(actor)) return fail(403, 'forbidden');
  const status = query.status;
  if (status && !['pending', 'approved', 'rejected', 'cancelled'].includes(status)) return fail(400, 'invalid_query');
  const scope = all ? (query.userId ? { user_id: query.userId } : {}) : { user_id: actor.id };
  const [rows, pending] = await Promise.all([
    prisma.business_trips.findMany({
      where: { ...scope, ...(status ? { status } : {}) },
      include: tripInclude,
      orderBy: [{ start_date: 'desc' }, { created_at: 'desc' }],
      take: 300,
    }),
    prisma.business_trips.count({ where: { ...scope, status: 'pending' } }),
  ]);
  return done({ items: await serializeTripsWithEdit(rows), pending_count: pending });
}

/** One of my own trips (another's is 404). */
export async function getOwnTrip(actor: Actor, id: string): Promise<ActionResult<{ item: unknown }>> {
  const row = await prisma.business_trips.findFirst({ where: { id, user_id: actor.id }, include: tripInclude });
  if (!row) return fail(404, 'not_found');
  return done({ item: (await serializeTripsWithEdit([row]))[0] });
}

/** Submit a new business trip request. */
export async function createTrip(actor: Actor, input: unknown, via?: TokenVia): Promise<ActionResult<{ id: string }>> {
  const parsed = createSchema.safeParse(input ?? {});
  if (!parsed.success) return fail(400, 'invalid_body');
  const d = parsed.data;
  if (d.end_date < d.start_date || tripDays(d.start_date, d.end_date) > MAX_TRIP_DAYS) return fail(400, 'invalid_dates');
  const unit = await resolveUnit(actor.id, d.unit_id);
  if (!unit.ok) return fail(400, unit.error);
  const sel = await loadSelection(d.daily_type_id, d.addon_type_ids);
  if ('error' in sel) return fail(400, sel.error);
  const overlap = await findOverlap(actor.id, d.start_date, d.end_date);
  if (overlap) return fail(409, 'overlap', { destination: overlap.destination });

  const row = await prisma.business_trips.create({
    data: {
      user_id: actor.id, unit_id: unit.unit_id, destination: d.destination, purpose: d.purpose,
      start_date: toDbDate(d.start_date), end_date: toDbDate(d.end_date),
      allowances: { create: linesData(sel.types, d.start_date, d.end_date) },
    },
  });
  if (via) await logAudit({ actorUserId: actor.id, actionType: 'trip_create', targetType: 'business_trips', targetId: row.id, metadata: { ...via } });
  void notifyTripSubmitted(row.id);
  return done({ id: row.id }, 201);
}

/**
 * The applicant edits a pending or rejected request (a rejected one is resubmitted), or an approved one before the
 * closing date of the period its start date belongs to (it goes back to pending for re-approval).
 * Finance staff may also adjust only the allowances (日当・加算金) of a pending or approved request on the screen.
 * With `ownOnly` (API tokens), only the person's own request can be edited; another's is 404.
 */
export async function updateTrip(actor: Actor, id: string, input: unknown, opts: { ownOnly?: boolean; via?: TokenVia } = {}): Promise<ActionResult<{ ok: true }>> {
  const trip = await prisma.business_trips.findUnique({ where: { id }, include: { user: { select: { worker_type: true } } } });
  if (!trip) return fail(404, 'not_found');
  if (opts.ownOnly && trip.user_id !== actor.id) return fail(404, 'not_found');

  const ownerEdit = trip.user_id === actor.id && (
    trip.status === 'pending' || trip.status === 'rejected' || (trip.status === 'approved' && await tripCanBeEdited(trip))
  );
  const adminAdjust = !opts.ownOnly && !ownerEdit && isFinance(actor) && (trip.status === 'pending' || trip.status === 'approved');
  if (!ownerEdit && !adminAdjust) {
    if (opts.ownOnly) return fail(409, 'not_editable');
    const involved = trip.user_id === actor.id || isFinance(actor);
    return fail(involved ? 409 : 403, involved ? 'not_editable' : 'forbidden');
  }
  if (adminAdjust && (await selfDealing(actor.id, trip.user_id))) {
    return fail(403, 'self_dealing', { message: 'ご自身についての金額は、ほかの経理担当・管理者が登録・変更してください' });
  }

  const start = ymd(trip.start_date);
  const end = ymd(trip.end_date);

  if (ownerEdit) {
    const parsed = updateSchema.safeParse(input ?? {});
    if (!parsed.success) return fail(400, 'invalid_body');
    const d = parsed.data;
    if (d.end_date < d.start_date || tripDays(d.start_date, d.end_date) > MAX_TRIP_DAYS) return fail(400, 'invalid_dates');
    // the 部署 can be changed until it is approved (the approvers change with it); left out, it stays as it was
    const unit = await resolveUnit(trip.user_id, d.unit_id ?? trip.unit_id);
    if (!unit.ok) return fail(400, unit.error);
    const sel = await loadSelection(d.daily_type_id, d.addon_type_ids);
    if ('error' in sel) return fail(400, sel.error);
    const overlap = await findOverlap(trip.user_id, d.start_date, d.end_date, id);
    if (overlap) return fail(409, 'overlap', { destination: overlap.destination });

    await prisma.$transaction([
      prisma.trip_allowance_lines.deleteMany({ where: { trip_id: id } }),
      prisma.business_trips.update({
        where: { id },
        data: {
          unit_id: unit.unit_id, destination: d.destination, purpose: d.purpose, start_date: toDbDate(d.start_date), end_date: toDbDate(d.end_date),
          status: 'pending', reviewed_by_id: null, reviewed_at: null, review_comment: null,
          allowances: { create: linesData(sel.types, d.start_date, d.end_date) },
        },
      }),
    ]);
    if (opts.via) await logAudit({ actorUserId: actor.id, actionType: 'trip_update', targetType: 'business_trips', targetId: id, metadata: { ...opts.via } });
    if (trip.status === 'rejected' || trip.status === 'approved') void notifyTripSubmitted(id, true);
    return done({ ok: true as const });
  }

  const parsed = allowanceSchema.safeParse(input ?? {});
  if (!parsed.success) return fail(400, 'invalid_body');
  const sel = await loadSelection(parsed.data.daily_type_id, parsed.data.addon_type_ids);
  if ('error' in sel) return fail(400, sel.error);
  await prisma.$transaction([
    prisma.trip_allowance_lines.deleteMany({ where: { trip_id: id } }),
    prisma.trip_allowance_lines.createMany({ data: linesData(sel.types, start, end).map(l => ({ ...l, trip_id: id })) }),
  ]);
  await logAudit({
    actorUserId: actor.id, actionType: 'trip_allowance_adjust', targetType: 'business_trips', targetId: id,
    metadata: { user_id: trip.user_id, types: sel.types.map(t => t.id), ...opts.via },
  });
  return done({ ok: true as const });
}

/** Withdraw my pending or rejected request. With `ownOnly` (API tokens), another's is 404 instead of 403. */
export async function withdrawTrip(actor: Actor, id: string, opts: { ownOnly?: boolean; via?: TokenVia } = {}): Promise<ActionResult<{ ok: true }>> {
  const trip = await prisma.business_trips.findUnique({ where: { id } });
  if (!trip) return fail(404, 'not_found');
  if (trip.user_id !== actor.id) return opts.ownOnly ? fail(404, 'not_found') : fail(403, 'forbidden');
  if (trip.status !== 'pending' && trip.status !== 'rejected') return fail(409, 'not_deletable');
  // A rejected trip may still have claims linked from when it was approved; keep the trip as cancelled so the link is not lost.
  if (trip.status === 'rejected' && (await prisma.expense_claims.count({ where: { trip_id: id } })) > 0) {
    const res = await prisma.business_trips.updateMany({ where: { id, status: { in: ['pending', 'rejected'] } }, data: { status: 'cancelled', cancelled_at: new Date() } });
    if (res.count === 0) return fail(409, 'not_deletable');
    if (opts.via) await logAudit({ actorUserId: actor.id, actionType: 'trip_withdraw', targetType: 'business_trips', targetId: id, metadata: { ...opts.via, kept_for_expenses: true } });
    return done({ ok: true as const });
  }
  await prisma.business_trips.delete({ where: { id } });
  if (opts.via) await logAudit({ actorUserId: actor.id, actionType: 'trip_withdraw', targetType: 'business_trips', targetId: id, metadata: { ...opts.via } });
  return done({ ok: true as const });
}

/** Call off an approved trip (the applicant or finance staff; with `ownOnly` for API tokens, only the applicant's own). */
export async function cancelTrip(actor: Actor, id: string, opts: { ownOnly?: boolean; via?: TokenVia } = {}): Promise<ActionResult<{ ok: true }>> {
  const trip = await prisma.business_trips.findUnique({ where: { id } });
  if (!trip) return fail(404, 'not_found');
  if (trip.user_id !== actor.id && (opts.ownOnly || !isFinance(actor))) return opts.ownOnly ? fail(404, 'not_found') : fail(403, 'forbidden');
  const res = await prisma.business_trips.updateMany({ where: { id, status: 'approved' }, data: { status: 'cancelled', cancelled_at: new Date() } });
  if (res.count === 0) return fail(409, 'not_approved');
  await logAudit({ actorUserId: actor.id, actionType: 'trip_cancel', targetType: 'business_trips', targetId: id, metadata: { user_id: trip.user_id, ...opts.via } });
  return done({ ok: true as const });
}

/** Approve or reject a pending request (or take back an approval: reject an approved request). Admins or approvers of the 部署. */
export async function reviewTrip(actor: Actor, id: string, input: unknown, via?: TokenVia): Promise<ActionResult<{ ok: true }>> {
  const parsed = reviewSchema.safeParse(input ?? {});
  if (!parsed.success) return fail(400, 'invalid_body');
  const { action, comment } = parsed.data;
  if (action === 'reject' && !comment) return fail(400, 'comment_required');

  const trip = await prisma.business_trips.findUnique({ where: { id } });
  if (!trip) return fail(404, 'not_found');
  // admins, or a unit head whose 役職 allows approving the applicant's requests
  if (!(await canReviewRequest(actor, trip))) return fail(403, 'forbidden');
  // reject works for a pending request and for taking back an approval (approved -> rejected). approve only for pending.
  const fromApproved = action === 'reject' && trip.status === 'approved';
  if (trip.status !== 'pending' && !fromApproved) return fail(409, 'not_pending');
  if (trip.user_id === actor.id && (await prisma.users.count({ where: { role: 'admin' } })) > 1) return fail(403, 'self_approval');
  const res = await prisma.business_trips.updateMany({
    where: { id, status: action === 'reject' ? { in: ['pending', 'approved'] } : 'pending' },
    data: { status: action === 'approve' ? 'approved' : 'rejected', reviewed_by_id: actor.id, reviewed_at: new Date(), review_comment: comment || null },
  });
  if (res.count === 0) return fail(409, 'not_pending');
  await logAudit({
    actorUserId: actor.id, actionType: fromApproved ? 'trip_reject_approved' : `trip_${action}`, targetType: 'business_trips', targetId: id,
    metadata: { user_id: trip.user_id, ...(fromApproved ? { previous_status: 'approved' } : {}), ...via },
  });
  if (fromApproved) void notifyTripReviewed(id, action, { revoked: true });
  else void notifyTripReviewed(id, action);
  return done({ ok: true as const });
}

export type ReviewableTrip = {
  id: string; user: { id: string; name: string }; unit: { id: string; name: string } | null;
  destination: string; purpose: string; start_date: string; end_date: string;
};

/** Pending trips waiting for this person's decision; null when they approve nothing (see /api/approvals). */
export async function reviewableTrips(actor: Actor): Promise<ReviewableTrip[] | null> {
  const admin = isAdmin(actor);
  if (!admin && !(await menuAccessOf(actor)).can_approve) return null;
  const ctx = admin ? null : await loadReviewCtx();
  const rows = await prisma.business_trips.findMany({
    where: { status: 'pending', ...(admin ? {} : { user_id: { not: actor.id } }) },
    orderBy: { created_at: 'asc' }, take: 500,
    include: { user: { select: { id: true, name: true } }, unit: { select: { id: true, name: true } } },
  });
  return rows.filter(t => !ctx || approverIdsFor(ctx, t.user_id, t.unit_id).has(actor.id)).slice(0, 200)
    .map(t => ({ id: t.id, user: t.user, unit: t.unit, destination: t.destination, purpose: t.purpose, start_date: ymd(t.start_date), end_date: ymd(t.end_date) }));
}

/** The 日当・加算金 rates that can be picked and the 部署 the owner can apply for. */
export async function tripOptions(actor: Actor): Promise<ActionResult<{ allowance_types: unknown[]; units: unknown[] }>> {
  const [items, units] = await Promise.all([
    prisma.trip_allowance_types.findMany({
      where: { is_active: true }, orderBy: [{ sort: 'asc' }, { created_at: 'asc' }],
      select: { id: true, name: true, kind: true, unit: true, amount: true, description: true },
    }),
    unitsOf(actor.id),
  ]);
  return done({ allowance_types: items, units });
}

/** My approved trips, for linking an expense claim to one (the same list the expense screen shows). */
export async function linkableTrips(userId: string): Promise<{ id: string; destination: string; start_date: string; end_date: string }[]> {
  const rows = await prisma.business_trips.findMany({
    where: { user_id: userId, status: 'approved' },
    orderBy: [{ start_date: 'desc' }, { created_at: 'desc' }],
    take: 300,
    select: { id: true, destination: true, start_date: true, end_date: true },
  });
  return rows.map(t => ({ id: t.id, destination: t.destination, start_date: ymd(t.start_date), end_date: ymd(t.end_date) }));
}
