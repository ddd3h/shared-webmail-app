// DB side of the 部署 budgets: who may set them, how much is used, and the check a claim goes through when it is sent. The maths: src/lib/budget.ts.
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { ancestorsOf, withDescendants } from '@/lib/org';
import { budgetUnits, COUNTED_STATUSES, evaluateBudgets, MAX_BUDGET, OVER_ACTION_KEYS, WITHIN_BUDGET, type Budget, type BudgetResult, type OverAction, type PreviousClaim } from '@/lib/budget';
import { loadMemberships, loadUnits } from '@/lib/org-server';
import { isValidDateString, toDbDate } from '@/lib/work';
import { type Actor, isAdmin, isFinance } from '@/lib/work-auth';

type Db = Prisma.TransactionClient;
const day = (d: Date) => d.toISOString().slice(0, 10);

/** What is typed in for a budget (which 部署 it is for comes separately and never changes). */
export const budgetInput = z.object({
  start_date: z.string().refine(isValidDateString),
  end_date: z.string().refine(isValidDateString),
  amount: z.number().int().min(0).max(MAX_BUDGET),
  action: z.enum(OVER_ACTION_KEYS as [OverAction, ...OverAction[]]),
  note: z.string().trim().max(200).nullable().optional(),
}).refine(d => d.start_date <= d.end_date);
/** The 部署 already has a budget for exactly this period. */
export const isDuplicatePeriod = (e: unknown) => (e as { code?: string })?.code === 'P2002';

/** Which 部署's budgets may this person set, and which may they see? Admins set all of them; 経理 sees all; 役職 with the permission: see budgetUnits. */
export async function budgetScope(actor: Actor): Promise<{ editable: Set<string>; visible: Set<string> }> {
  const units = await loadUnits();
  const all = new Set(units.map(u => u.id));
  if (isAdmin(actor)) return { editable: all, visible: all };
  const scope = budgetUnits(units, await loadMemberships(actor.id), actor.id);
  return isFinance(actor) ? { editable: scope.editable, visible: all } : scope;
}

type Row = Prisma.org_budgetsGetPayload<{ include: { unit: { select: { name: true } } } }>;
const toBudget = (b: Row): Budget => ({ id: b.id, unit_id: b.unit_id, unit_name: b.unit.name, start_date: day(b.start_date), end_date: day(b.end_date), amount: b.amount, action: b.over_action as OverAction });

export type BudgetWithUse = Budget & { note: string | null; spent: number; pending: number };
/** The budgets of these 部署 that are running or still to come (or, with `ended`, that are over), each with what the claims of the 部署 and below took out of it. */
export async function listBudgets(unitIds: Set<string>, today: string, ended = false): Promise<BudgetWithUse[]> {
  const rows = await prisma.org_budgets.findMany({
    where: { unit_id: { in: [...unitIds] }, end_date: ended ? { lt: toDbDate(today) } : { gte: toDbDate(today) } },
    include: { unit: { select: { name: true } } },
    orderBy: ended ? [{ end_date: 'desc' }, { start_date: 'desc' }] : [{ start_date: 'asc' }, { end_date: 'asc' }],
    take: 500,
  });
  if (rows.length === 0) return [];
  const units = await loadUnits();
  const times = rows.flatMap(b => [b.start_date.getTime(), b.end_date.getTime()]);
  // one query for all of them: the sums per 部署, day and state, put together below
  const sums = await prisma.expense_claims.groupBy({
    by: ['unit_id', 'expense_date', 'status'], _sum: { amount: true },
    where: { unit_id: { not: null }, status: { in: COUNTED_STATUSES }, expense_date: { gte: new Date(Math.min(...times)), lte: new Date(Math.max(...times)) } },
  });
  return rows.map(b => {
    const below = withDescendants(units, [b.unit_id]);
    let spent = 0; let pending = 0;
    for (const s of sums) {
      if (!below.has(s.unit_id!) || s.expense_date < b.start_date || s.expense_date > b.end_date) continue;
      if (s.status === 'pending') pending += s._sum.amount ?? 0; else spent += s._sum.amount ?? 0;
    }
    return { ...toBudget(b), note: b.note, spent, pending };
  });
}

/**
 * Does a claim of `amount` for `unit_id` on `expense_date` go over a budget of that 部署 or of one above it?
 * With `lock` (inside the transaction that writes the claim) the budgets are held until it ends, so two claims sent at the same moment
 * cannot both take what is left. `previous` is the claim as it was, when an existing one is changed. The requests of a 役員 are decided by the
 * other 役員 whatever the 部署, so for them "上位承認" only tells.
 */
export async function checkBudget(db: Db, claim: { unit_id: string | null; expense_date: string; amount: number; executive: boolean }, opts: { previous?: PreviousClaim & { id: string }; lock?: boolean } = {}): Promise<BudgetResult> {
  if (!claim.unit_id) return WITHIN_BUDGET;
  const units = await db.org_units.findMany({ select: { id: true, parent_id: true } });
  const chain = ancestorsOf(units, claim.unit_id);
  if (chain.length === 0) return WITHIN_BUDGET;
  if (opts.lock) await db.$queryRaw`SELECT id FROM org_budgets WHERE unit_id IN (${Prisma.join(chain)}) AND start_date <= ${claim.expense_date}::date AND end_date >= ${claim.expense_date}::date ORDER BY id FOR UPDATE`;
  const date = toDbDate(claim.expense_date);
  const rows = await db.org_budgets.findMany({ where: { unit_id: { in: chain }, start_date: { lte: date }, end_date: { gte: date } }, include: { unit: { select: { name: true } } }, orderBy: { id: 'asc' } });
  if (rows.length === 0) return WITHIN_BUDGET;
  const budgets: (Budget & { used: number })[] = [];
  for (const b of rows) {
    const others = await db.expense_claims.aggregate({
      _sum: { amount: true },
      where: { unit_id: { in: [...withDescendants(units, [b.unit_id])] }, status: { in: COUNTED_STATUSES }, expense_date: { gte: b.start_date, lte: b.end_date }, ...(opts.previous ? { id: { not: opts.previous.id } } : {}) },
    });
    budgets.push({ ...toBudget(b), used: others._sum.amount ?? 0 });
  }
  // told and shown from the 部署 of the claim upwards
  budgets.sort((a, b) => chain.indexOf(a.unit_id) - chain.indexOf(b.unit_id) || a.start_date.localeCompare(b.start_date) || a.end_date.localeCompare(b.end_date));
  const result = evaluateBudgets(units, chain, budgets, claim.amount, opts.previous ?? null);
  return claim.executive && result.escalated_unit_id ? { ...result, action: result.action === 'escalate' ? 'warn' : result.action, escalated_unit_id: null } : result;
}
