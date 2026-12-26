// The rules of expense claims, shared by the screen's routes (/api/expenses/...) and the API-token routes (/api/token/expenses/...).
// Each function takes the person acting and returns what to answer; the routes only turn that into a response.
import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { type Actor, isAdmin, isFinance } from '@/lib/work-auth';
import { saveUploadedFiles, deleteStoredFiles } from '@/lib/attachment-storage';
import { MAX_ATTACHMENT_BYTES } from '@/lib/attachment-limits';
import { isValidDateString, isValidMonth, jstDateString, monthRange, toDbDate, type WorkerType } from '@/lib/work';
import { notifyExpenseReviewed, notifyExpenseSubmitted } from '@/lib/work-notify';
import { checkTripLink } from '@/lib/trip-server';
import { EXPENSE_CATEGORIES, MAX_AMOUNT, MAX_RECEIPTS, MILEAGE_CATEGORY, canEditClaim, claimClosingDate, isEditable, isReceiptType } from '@/lib/expense';
import { homeAddressOf, isMileageError, resolveMileage } from '@/lib/mileage-server';
import { loadSchedules, planOf } from '@/lib/pay-schedule-server';
import { DEFAULT_SCHEDULES, type PaySchedule } from '@/lib/pay-schedule';
import { googleTransitLink, yahooTransitLink } from '@/lib/transit';
import { MAX_ADDRESS_LENGTH, mapsLink, metersToKm } from '@/lib/mileage';
import { approverIdsFor, canReviewRequest, loadReviewCtx, menuAccessOf, resolveUnit } from '@/lib/org-server';
import { checkBudget } from '@/lib/budget-server';
import { publicOver, readOver, type BudgetResult, type PreviousClaim, type PublicOver } from '@/lib/budget';
import type { TokenVia } from '@/lib/api-token';

export type ActionResult<T = unknown> = { ok: true; status: number; body: T } | { ok: false; status: number; error: string; detail?: Record<string, unknown> };
const done = <T>(body: T, status = 200): ActionResult<T> => ({ ok: true, status, body });
const fail = (status: number, error: string, detail?: Record<string, unknown>): ActionResult<never> => ({ ok: false, status, error, ...(detail ? { detail } : {}) });
export const toResponse = (r: ActionResult) => r.ok ? NextResponse.json(r.body, { status: r.status }) : NextResponse.json({ error: r.error, ...r.detail }, { status: r.status });
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export const claimInclude = {
  user: { select: { id: true, name: true, worker_type: true, home_address: true } },
  reviewer: { select: { name: true } },
  payslip: { select: { id: true, pay_month: true, title: true, status: true } },
  trip: { select: { id: true, destination: true, start_date: true, end_date: true } },
  unit: { select: { id: true, name: true } },
  receipts: { select: { id: true, filename: true, content_type: true, size: true }, orderBy: { created_at: 'asc' as const } },
};

const scheduleFor = (schedules: Record<string, PaySchedule>, workerType: string) => schedules[workerType] ?? DEFAULT_SCHEDULES[(workerType as WorkerType)] ?? DEFAULT_SCHEDULES.employee;

/** Whether the claimant may still change an approved claim, using the closing date of the period its expense date falls in. */
export async function claimCanBeEdited(
  claim: { status: string; payslip_id?: string | null; batch_id?: string | null; expense_date: Date; user: { worker_type: string } },
  now = new Date(),
): Promise<boolean> {
  if (claim.status === 'pending' || claim.status === 'rejected') return true;
  if (claim.status !== 'approved' || claim.payslip_id || claim.batch_id) return false;
  const { schedules } = await loadSchedules();
  return canEditClaim(
    { status: claim.status, payslip_id: claim.payslip_id, batch_id: claim.batch_id, expense_date: ymd(claim.expense_date) },
    scheduleFor(schedules, claim.user.worker_type),
    jstDateString(now),
  );
}

/** What the claimant is told about the budget when a claim was sent: nothing within it, else what follows and which budgets it goes over. */
export type BudgetNote = { action: 'warn' | 'escalate'; over: PublicOver[] };
const budgetNote = (b: BudgetResult): { budget?: BudgetNote } => (b.action === 'warn' || b.action === 'escalate' ? { budget: { action: b.action, over: publicOver(b.over) } } : {});
const budgetRefused = (b: BudgetResult) => fail(409, 'budget_exceeded', { budget: { action: 'reject', over: publicOver(b.over) } });
/** What is kept on the claim. */
const budgetColumns = (b: BudgetResult) => ({ budget_over: b.over.length > 0 ? (b.over as unknown as Prisma.InputJsonValue) : Prisma.DbNull, escalated_unit_id: b.escalated_unit_id });
/** The budgets a sent claim went over, for the people who look at it; null when it was within all of them. */
const budgetOf = (c: { budget_over?: unknown; escalated_unit_id?: string | null }): BudgetNote | null => {
  const over = readOver(c.budget_over);
  return over.length > 0 ? { action: c.escalated_unit_id ? 'escalate' : 'warn', over: publicOver(over) } : null;
};
type ClaimRow = { id: string; status: string; unit_id: string | null; expense_date: Date; amount: number; budget_over?: unknown };
const previousOf = (c: ClaimRow): PreviousClaim & { id: string } => ({ id: c.id, status: c.status, unit_id: c.unit_id, expense_date: ymd(c.expense_date), amount: c.amount, over: readOver(c.budget_over) });

const checkSchema = z.object({
  unit_id: z.string().min(1).optional(),
  expense_date: z.string().refine(isValidDateString),
  amount: z.number().int().min(1).max(MAX_AMOUNT),
  claim_id: z.string().min(1).optional(),   // the claim being changed
});
/** Would this claim go over a budget? Asked while the form is filled in; the answer that counts is given when the claim is sent. */
export async function previewBudget(actor: Actor, input: unknown): Promise<ActionResult<{ action: BudgetResult['action']; over: PublicOver[] }>> {
  const parsed = checkSchema.safeParse(input);
  if (!parsed.success) return fail(400, 'invalid_body');
  const d = parsed.data;
  const claim = d.claim_id ? await prisma.expense_claims.findFirst({ where: { id: d.claim_id, user_id: actor.id } }) : null;
  if (d.claim_id && !claim) return fail(404, 'not_found');
  const unit = await resolveUnit(actor.id, d.unit_id ?? claim?.unit_id);
  if (!unit.ok) return fail(400, unit.error);
  const r = await checkBudget(prisma, { unit_id: unit.unit_id, expense_date: d.expense_date, amount: d.amount, executive: actor.worker_type === 'executive' }, claim ? { previous: previousOf(claim) } : {});
  return done({ action: r.action, over: publicOver(r.over) });
}

export function serializeClaim(c: any, schedules: Awaited<ReturnType<typeof loadSchedules>>['schedules']) {
  const today = jstDateString(new Date());
  const schedule = scheduleFor(schedules, c.user.worker_type);
  const expenseDate = ymd(c.expense_date);
  const canEdit = canEditClaim(
    { status: c.status, payslip_id: c.payslip_id, batch_id: c.batch_id, expense_date: expenseDate },
    schedule, today,
  );
  // when a claim still waiting or approved (and not yet in a pay statement) will be paid back, by the 締め日・振込日 of the claimant's kind of worker
  const open = c.payment_method === 'personal' && !c.payslip_id && (c.status === 'pending' || c.status === 'approved');
  return {
    id: c.id,
    user: { id: c.user.id, name: c.user.name },
    in_batch: !!c.batch_id,
    pay_plan: open ? planOf(schedules, c.user.worker_type, c.expense_date, c.created_at, 'expense') : null,
    expense_date: c.expense_date.toISOString().slice(0, 10),
    category: c.category,
    title: c.title,
    amount: c.amount,
    payment_method: c.payment_method,
    description: c.description,
    status: c.status,
    can_edit: canEdit,
    edit_until: canEdit && c.status === 'approved' ? claimClosingDate(expenseDate, schedule) : null,
    reviewer: c.reviewer?.name ?? null,
    reviewed_at: c.reviewed_at,
    review_comment: c.review_comment,
    reimbursed_at: c.reimbursed_at ? c.reimbursed_at.toISOString().slice(0, 10) : null,
    reimburse_note: c.reimburse_note,
    payslip: c.payslip ?? null,
    trip: c.trip ? { id: c.trip.id, destination: c.trip.destination, start_date: c.trip.start_date.toISOString().slice(0, 10), end_date: c.trip.end_date.toISOString().slice(0, 10) } : null,
    mileage: c.mileage_distance_m != null && c.mileage_origin && c.mileage_destination ? {
      origin: c.mileage_origin, from_home: !!c.user.home_address && c.user.home_address.trim() === c.mileage_origin, destination: c.mileage_destination, round_trip_km: metersToKm(c.mileage_distance_m), rate_per_km: c.mileage_rate,
      source: c.mileage_source, map_url: mapsLink(c.mileage_origin, c.mileage_destination),
    } : null,
    transit: c.transit_from || c.transit_to ? {
      from: c.transit_from, to: c.transit_to, summary: c.transit_summary,
      yahoo_url: c.transit_from && c.transit_to ? yahooTransitLink({ from: c.transit_from, to: c.transit_to, date: c.expense_date.toISOString().slice(0, 10) }) : null,
      google_url: c.transit_from && c.transit_to ? googleTransitLink({ from: c.transit_from, to: c.transit_to, date: c.expense_date.toISOString().slice(0, 10) }) : null,
    } : null,
    unit: c.unit ?? null,   // the 部署 claimed for (its approvers decide)
    budget: budgetOf(c),   // set when the claim went over a budget; 'escalate' = the 上位の部署 decides instead
    receipts: c.receipts,
    created_at: c.created_at,
  };
}

const createSchema = z.object({
  expense_date: z.string().refine(isValidDateString),
  category: z.enum(EXPENSE_CATEGORIES),
  title: z.string().trim().min(1).max(200),
  // not needed for an own-car claim: the server works it out from the distance
  amount: z.coerce.number().int().min(1).max(MAX_AMOUNT).optional(),
  payment_method: z.enum(['personal', 'company']),
  description: z.string().trim().max(2000).optional(),
  trip_id: z.string().min(1).optional(),
  unit_id: z.string().min(1).optional(),   // the 部署 claimed for: one of the person's own (a person in several has to choose)
  destination: z.string().trim().min(1).max(MAX_ADDRESS_LENGTH).optional(),
  origin: z.string().trim().max(MAX_ADDRESS_LENGTH).optional(), // where the trip started, when not from home
  transit_from: z.string().trim().max(MAX_ADDRESS_LENGTH).optional(),   // 交通費 by public transport: where from / to, and the route that was shown
  transit_to: z.string().trim().max(MAX_ADDRESS_LENGTH).optional(),
  transit_summary: z.string().trim().max(500).optional(),
  manual_one_way_km: z.coerce.number().positive().max(1000).optional(),
});
const CREATE_FIELDS = ['expense_date', 'category', 'title', 'amount', 'payment_method', 'description', 'trip_id', 'unit_id', 'destination', 'origin', 'manual_one_way_km', 'transit_from', 'transit_to', 'transit_summary'] as const;

/** A new claim from a multipart form (fields + `file` receipts). */
export async function createClaim(actor: Actor, fd: FormData, via?: TokenVia): Promise<ActionResult<{ id: string; budget?: BudgetNote }>> {
  const parsed = createSchema.safeParse(Object.fromEntries(CREATE_FIELDS.map(k => [k, fd.get(k) || undefined])));
  if (!parsed.success) return fail(400, 'invalid_body');
  const files = fd.getAll('file').filter(f => f instanceof File && (f as File).size > 0) as File[];
  if (files.length > MAX_RECEIPTS) return fail(400, 'too_many_files');
  if (files.some(f => f.size > MAX_ATTACHMENT_BYTES)) return fail(400, 'file_too_large');
  if (files.some(f => !isReceiptType(f.type))) return fail(400, 'invalid_file_type');

  const d = parsed.data;
  // an own-car claim: the amount comes from the route (start, home unless another is given -> destination, there and back) at the current rate, never from the form
  let mileage: Awaited<ReturnType<typeof resolveMileage>> | null = null;
  if (d.category === MILEAGE_CATEGORY) {
    if (!d.destination) return fail(400, 'invalid_body');
    mileage = await resolveMileage(actor.id, { destination: d.destination, origin: d.origin, manual_one_way_km: d.manual_one_way_km });
    if (isMileageError(mileage)) return fail(mileage.status, mileage.error);
  } else if (d.amount === undefined) {
    return fail(400, 'invalid_body');
  }
  if (d.trip_id && !(await checkTripLink(actor.id, d.trip_id))) return fail(400, 'invalid_trip');
  const unit = await resolveUnit(actor.id, d.unit_id);
  if (!unit.ok) return fail(400, unit.error);
  const amount = mileage ? mileage.amount : d.amount!;
  const saved = await saveUploadedFiles(files);
  try {
    // the budgets are held while the claim is written, so what is left of them cannot be taken twice
    const { row, budget } = await prisma.$transaction(async tx => {
      const budget = await checkBudget(tx, { unit_id: unit.unit_id, expense_date: d.expense_date, amount, executive: actor.worker_type === 'executive' }, { lock: true });
      if (budget.action === 'reject') return { row: null, budget };
      const row = await tx.expense_claims.create({ data: {
        user_id: actor.id, expense_date: toDbDate(d.expense_date), category: d.category, title: d.title, ...budgetColumns(budget),
        amount, payment_method: mileage ? 'personal' : d.payment_method, description: d.description || null, trip_id: d.trip_id ?? null, unit_id: unit.unit_id,
        ...(d.category === '交通費' && (d.transit_from || d.transit_to) ? { transit_from: d.transit_from || null, transit_to: d.transit_to || null, transit_summary: d.transit_summary || null } : {}),
        ...(mileage ? { mileage_origin: mileage.origin, mileage_destination: mileage.destination, mileage_distance_m: mileage.distance_m, mileage_rate: mileage.rate, mileage_source: mileage.source } : {}),
        receipts: { create: saved },
      } });
      return { row, budget };
    });
    if (!row) { await deleteStoredFiles(saved.map(s => s.storage_key)); return budgetRefused(budget); }
    if (via) await logAudit({ actorUserId: actor.id, actionType: 'expense_create', targetType: 'expense_claims', targetId: row.id, metadata: { amount: row.amount, ...via } });
    void notifyExpenseSubmitted(row.id);
    return done({ id: row.id, ...budgetNote(budget) }, 201);
  } catch (e) {
    await deleteStoredFiles(saved.map(s => s.storage_key));
    throw e;
  }
}

const updateSchema = z.object({
  expense_date: z.string().refine(isValidDateString),
  category: z.enum(EXPENSE_CATEGORIES),
  title: z.string().trim().min(1).max(200),
  amount: z.number().int().min(1).max(MAX_AMOUNT).optional(), // not needed for an own-car claim
  payment_method: z.enum(['personal', 'company']),
  description: z.string().trim().max(2000).nullable().optional(),
  // undefined = leave as is, null = detach from the trip
  trip_id: z.string().min(1).nullable().optional(),
  unit_id: z.string().min(1).optional(),   // the 部署 claimed for; not sent = as it was
  destination: z.string().trim().min(1).max(MAX_ADDRESS_LENGTH).optional(),
  origin: z.string().trim().max(MAX_ADDRESS_LENGTH).optional(),
  transit_from: z.string().trim().max(MAX_ADDRESS_LENGTH).nullable().optional(),   // undefined = keep, null/'' = remove
  transit_to: z.string().trim().max(MAX_ADDRESS_LENGTH).nullable().optional(),
  transit_summary: z.string().trim().max(500).nullable().optional(),
  manual_one_way_km: z.number().positive().max(1000).optional(),
});

/** The claimant edits a pending/rejected claim (editing a rejected one resubmits it), or an approved one before its period's closing date (it goes back to pending for re-approval). */
export async function updateOwnClaim(userId: string, id: string, input: unknown, via?: TokenVia): Promise<ActionResult<{ ok: true; budget?: BudgetNote }>> {
  const claim = await prisma.expense_claims.findUnique({ where: { id }, include: { user: { select: { worker_type: true } } } });
  if (!claim) return fail(404, 'not_found');
  if (claim.user_id !== userId) return via ? fail(404, 'not_found') : fail(403, 'forbidden');
  if (!(await claimCanBeEdited(claim))) return fail(409, 'not_editable');
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return fail(400, 'invalid_body');
  const d = parsed.data;
  if (d.trip_id && d.trip_id !== claim.trip_id && !(await checkTripLink(userId, d.trip_id))) return fail(400, 'invalid_trip');
  // the 部署: the one sent, else the one it had; an older claim without one follows the same rule as a new claim
  const unit = await resolveUnit(userId, d.unit_id ?? claim.unit_id);
  if (!unit.ok) return fail(400, unit.error);
  // own-car claim: worked out again from the route, unless nothing about the trip changed (then the figures it was sent with stay, even if the rate has changed since)
  let mileage: Record<string, unknown> = { mileage_origin: null, mileage_destination: null, mileage_distance_m: null, mileage_rate: null, mileage_source: null };
  let amount = d.amount;
  let paymentMethod: string = d.payment_method;
  if (d.category === MILEAGE_CATEGORY) {
    if (!d.destination) return fail(400, 'invalid_body');
    paymentMethod = 'personal';
    const unchanged = claim.category === MILEAGE_CATEGORY && claim.mileage_destination === d.destination.trim() && d.manual_one_way_km === undefined
      && claim.mileage_origin === (d.origin?.trim() || (await homeAddressOf(userId)));
    if (unchanged) {
      amount = claim.amount;
      mileage = {};
    } else {
      const r = await resolveMileage(userId, { destination: d.destination, origin: d.origin, manual_one_way_km: d.manual_one_way_km });
      if (isMileageError(r)) return fail(r.status, r.error);
      amount = r.amount;
      mileage = { mileage_origin: r.origin, mileage_destination: r.destination, mileage_distance_m: r.distance_m, mileage_rate: r.rate, mileage_source: r.source };
    }
  } else if (amount === undefined) {
    return fail(400, 'invalid_body');
  }
  const total = amount;
  const budget = await prisma.$transaction(async tx => {
    const checked = await checkBudget(tx, { unit_id: unit.unit_id, expense_date: d.expense_date, amount: total, executive: claim.user.worker_type === 'executive' }, { previous: previousOf(claim), lock: true });
    if (checked.action === 'reject') return checked;
    await tx.expense_claims.update({ where: { id }, data: {
      expense_date: toDbDate(d.expense_date), category: d.category, title: d.title, amount: total, ...budgetColumns(checked),
      payment_method: paymentMethod, description: d.description || null, ...mileage,
      // the public-transport route belongs to 交通費 only; another category clears it
      ...(d.category !== '交通費' ? { transit_from: null, transit_to: null, transit_summary: null }
        : { ...(d.transit_from !== undefined ? { transit_from: d.transit_from || null } : {}), ...(d.transit_to !== undefined ? { transit_to: d.transit_to || null } : {}), ...(d.transit_summary !== undefined ? { transit_summary: d.transit_summary || null } : {}) }),
      ...(d.trip_id !== undefined ? { trip_id: d.trip_id } : {}),
      unit_id: unit.unit_id,
      status: 'pending', reviewed_by_id: null, reviewed_at: null, review_comment: null,
    } });
    return checked;
  });
  if (budget.action === 'reject') return budgetRefused(budget);
  if (via) await logAudit({ actorUserId: userId, actionType: 'expense_update', targetType: 'expense_claims', targetId: id, metadata: { amount, ...via } });
  if (claim.status === 'rejected' || claim.status === 'approved') void notifyExpenseSubmitted(id, true);
  return done({ ok: true as const, ...budgetNote(budget) });
}

/** The claimant withdraws a pending/rejected claim; 経理 can delete any unpaid one from the screen. `ownOnly` (tokens): another's claim is 404. */
export async function deleteClaim(actor: Actor, id: string, opts: { ownOnly?: boolean; via?: TokenVia } = {}): Promise<ActionResult<{ ok: true }>> {
  const claim = await prisma.expense_claims.findUnique({ where: { id }, include: { receipts: true } });
  if (!claim) return fail(404, 'not_found');
  const own = claim.user_id === actor.id;
  if (!own && opts.ownOnly) return fail(404, 'not_found');
  if (!own && !isFinance(actor)) return fail(403, 'forbidden');
  // Paid claims are the record of a payment; approved ones only an admin may remove.
  if (claim.batch_id && claim.status !== 'paid') return fail(409, 'in_batch'); // already in a 全銀 file: cancel the file first
  if (claim.status === 'paid' || (own && !isEditable(claim))) return fail(409, 'not_deletable');
  await prisma.expense_claims.delete({ where: { id } });
  await deleteStoredFiles(claim.receipts.map(r => r.storage_key));
  if (opts.via) await logAudit({ actorUserId: actor.id, actionType: 'expense_withdraw', targetType: 'expense_claims', targetId: id, metadata: { amount: claim.amount, ...opts.via } });
  return done({ ok: true as const });
}

const reviewSchema = z.object({
  action: z.enum(['approve', 'reject']),
  comment: z.string().trim().max(1000).optional(),
});

/** Approve or reject a pending claim (admins, or approvers of the 部署 the claim is for; over a budget that asks for it: those who may set that budget). With more than one admin, nobody approves their own claim. */
export async function reviewClaim(actor: Actor, id: string, input: unknown, via?: TokenVia): Promise<ActionResult<{ ok: true }>> {
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) return fail(400, 'invalid_body');
  const { action, comment } = parsed.data;
  if (action === 'reject' && !comment) return fail(400, 'comment_required');

  const claim = await prisma.expense_claims.findUnique({ where: { id } });
  if (!claim) return fail(404, 'not_found');
  // admins, or somebody whose 役職 allows approving in the 部署 the claim was made for
  if (!(await canReviewRequest(actor, claim))) return fail(403, 'forbidden');
  if (claim.status !== 'pending') return fail(409, 'not_pending');
  if (claim.user_id === actor.id && (await prisma.users.count({ where: { role: 'admin' } })) > 1) return fail(403, 'self_approval');

  // Conditional update so two reviewers can't both act on the same claim.
  const res = await prisma.expense_claims.updateMany({
    where: { id, status: 'pending' },
    data: { status: action === 'approve' ? 'approved' : 'rejected', reviewed_by_id: actor.id, reviewed_at: new Date(), review_comment: comment || null },
  });
  if (res.count === 0) return fail(409, 'not_pending');
  await logAudit({
    actorUserId: actor.id, actionType: `expense_${action}`, targetType: 'expense_claims', targetId: id,
    metadata: { user_id: claim.user_id, amount: claim.amount, ...(readOver(claim.budget_over).length > 0 ? { over_budget: claim.budget_over } : {}), ...via },
  });
  void notifyExpenseReviewed(id, action);
  return done({ ok: true as const });
}

export type ReviewableExpense = {
  id: string; user: { id: string; name: string }; unit: { id: string; name: string } | null; receipts: { id: string; filename: string }[];
  title: string; category: string; amount: number; payment_method: string; expense_date: string;
  trip: { id: string; destination: string; start_date: string; end_date: string } | null;
  budget: BudgetNote | null;   // the budgets it goes over
};

/** Pending claims waiting for this person's decision; null when they approve nothing (see /api/approvals). */
export async function reviewableExpenses(actor: Actor): Promise<ReviewableExpense[] | null> {
  const admin = isAdmin(actor);
  if (!admin && !(await menuAccessOf(actor)).can_approve) return null;
  const ctx = admin ? null : await loadReviewCtx();
  const rows = await prisma.expense_claims.findMany({
    where: { status: 'pending', ...(admin ? {} : { user_id: { not: actor.id } }) },
    orderBy: { created_at: 'asc' }, take: 500,
    include: {
      user: { select: { id: true, name: true } }, unit: { select: { id: true, name: true } },
      receipts: { select: { id: true, filename: true }, orderBy: { created_at: 'asc' } },
      trip: { select: { id: true, destination: true, start_date: true, end_date: true } },
    },
  });
  return rows.filter(c => !ctx || approverIdsFor(ctx, c.user_id, c.unit_id, c.escalated_unit_id).has(actor.id)).slice(0, 200)
    .map(c => ({
      id: c.id, user: c.user, unit: c.unit, receipts: c.receipts, title: c.title, category: c.category, amount: c.amount,
      payment_method: c.payment_method, expense_date: ymd(c.expense_date), budget: budgetOf(c),
      trip: c.trip ? { id: c.trip.id, destination: c.trip.destination, start_date: ymd(c.trip.start_date), end_date: ymd(c.trip.end_date) } : null,
    }));
}

export async function listOwnClaims(actor: Actor, month: string | null): Promise<ActionResult<{ items: unknown[] }>> {
  if (month && !isValidMonth(month)) return fail(400, 'invalid_query');
  const where: Record<string, unknown> = { user_id: actor.id };
  if (month) { const { start, end } = monthRange(month); where.expense_date = { gte: start, lt: end }; }
  const [rows, { schedules }] = await Promise.all([
    prisma.expense_claims.findMany({ where, include: claimInclude, orderBy: [{ expense_date: 'desc' }, { created_at: 'desc' }], take: 500 }),
    loadSchedules(),
  ]);
  return done({ items: rows.map(c => serializeClaim(c, schedules)) });
}

export async function getOwnClaim(actor: Actor, id: string): Promise<ActionResult<{ item: unknown }>> {
  const [row, { schedules }] = await Promise.all([
    prisma.expense_claims.findFirst({ where: { id, user_id: actor.id }, include: claimInclude }),
    loadSchedules(),
  ]);
  if (!row) return fail(404, 'not_found');
  return done({ item: serializeClaim(row, schedules) });
}
