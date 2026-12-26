// 部署ごとの経費予算 (pure functions, no I/O). The database side is src/lib/budget-server.ts; the rules in words: docs/19_expenses.md「部署の予算」.
import { ancestorsOf, approverUnitsFor, withDescendants, type Membership, type Unit } from '@/lib/org';

export type OverAction = 'reject' | 'escalate' | 'warn';
/** What happens to a claim that goes over the budget, the strongest first: when several budgets are exceeded, the strongest one decides. */
export const OVER_ACTIONS: Record<OverAction, { label: string; hint: string }> = {
  reject: { label: '拒否', hint: '予算を超える経費は申請できません' },
  escalate: { label: '上位承認', hint: '申請はできますが、承認できるのは、この部署の予算を決められる人と管理者だけになります' },
  warn: { label: '警告', hint: '超えることを知らせるだけで、申請も承認も今までどおりです' },
};
export const OVER_ACTION_KEYS = Object.keys(OVER_ACTIONS) as OverAction[];

export const MAX_BUDGET = 2_000_000_000;
/** The claims that use up a budget: everything except the rejected ones. Waiting claims count, so that two people cannot both spend what is left. */
export const COUNTED_STATUSES = ['pending', 'approved', 'paid'];

export type Budget = { id: string; unit_id: string; unit_name: string; start_date: string; end_date: string; amount: number; action: OverAction };
/** One budget a claim goes over, as it is kept on the claim (expense_claims.budget_over). */
export type BudgetOver = { budget_id: string; unit_id: string; unit_name: string; start_date: string; end_date: string; over_by: number; action: OverAction };
export type BudgetResult = { action: OverAction | null; over: BudgetOver[]; escalated_unit_id: string | null };
export const WITHIN_BUDGET: BudgetResult = { action: null, over: [], escalated_unit_id: null };

/** A claim as it was before a change: what it already took out of the budgets. */
export type PreviousClaim = { status: string; unit_id: string | null; expense_date: string; amount: number; over: BudgetOver[] };

const covers = (b: { start_date: string; end_date: string }, date: string) => b.start_date <= date && date <= b.end_date;

/**
 * Which budgets does a claim of `amount` go over? `budgets` are those that apply to it (its 部署 and the ones above, covering its date), each with
 * `used`: what the other claims take. `chain` is the claim's 部署 and the ones above it, nearest first.
 * A change that does not take more out of a budget than before is not held against the claim (a corrected title, a lower amount): what was noted stays,
 * nothing new is added.
 */
export function evaluateBudgets(units: Unit[], chain: string[], budgets: (Budget & { used: number })[], amount: number, previous: PreviousClaim | null = null): BudgetResult {
  const before = (b: Budget) => (previous && COUNTED_STATUSES.includes(previous.status) && previous.unit_id && covers(b, previous.expense_date)
    && ancestorsOf(units, previous.unit_id).includes(b.unit_id) ? previous.amount : 0);
  const over = budgets.flatMap((b): BudgetOver[] => {
    const over_by = b.used + amount - b.amount;
    if (over_by <= 0) return [];
    const had = before(b);
    if (amount <= had) {
      const noted = previous!.over.find(o => o.budget_id === b.id);
      return noted ? [{ ...noted, over_by }] : [];
    }
    return [{ budget_id: b.id, unit_id: b.unit_id, unit_name: b.unit_name, start_date: b.start_date, end_date: b.end_date, over_by, action: b.action }];
  });
  // a claim that takes no more than before is never refused, even where the budget says 拒否
  const refused = over.some(o => o.action === 'reject' && amount > before(budgets.find(b => b.id === o.budget_id)!));
  const action = refused ? 'reject' : over.some(o => o.action === 'escalate') ? 'escalate' : over.length > 0 ? 'warn' : null;
  // the highest 部署 that asks for it: whoever is above that one is above the others too
  const escalated = chain.filter(id => over.some(o => o.action === 'escalate' && o.unit_id === id)).at(-1) ?? null;
  return { action, over, escalated_unit_id: escalated };
}

/** The 部署 whose budgets a person may set (below a 部署 in which their 役職 allows it), and those they may look at (that 部署 itself too). */
export function budgetUnits(units: Unit[], memberships: Membership[], userId: string): { editable: Set<string>; visible: Set<string> } {
  const own = memberships.filter(m => m.user_id === userId && m.caps.includes('set_budget')).map(m => m.unit_id);
  const editable = new Set<string>();
  for (const root of own) for (const id of withDescendants(units, [root])) if (id !== root) editable.add(id);
  return { editable, visible: withDescendants(units, own) };
}

/** The 部署 whose 予算を決める人 decide a claim that went over the budget of `unitId`: strictly above it, and above the applicant when they set budgets themselves. */
export function escalationUnitsFor(units: Unit[], memberships: Membership[], applicantId: string, unitId: string): Set<string> {
  const out = approverUnitsFor(units, memberships, applicantId, unitId, 'set_budget');
  out.delete(unitId);
  return out;
}

// ---- periods ('YYYY-MM-DD', both ends included) ----
const at = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => { const d = at(s); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
const addMonths = (s: string, n: number) => { const d = at(s); d.setUTCMonth(d.getUTCMonth() + n); return ymd(d); };

/** The period that follows: the same number of months when the period is made of whole months (12/1〜12/31, 12/21〜1/20), else the same number of days. */
export function nextPeriod(start: string, end: string): { start_date: string; end_date: string } {
  const start_date = addDays(end, 1);
  const months = (at(start_date).getUTCFullYear() - at(start).getUTCFullYear()) * 12 + at(start_date).getUTCMonth() - at(start).getUTCMonth();
  const whole = months > 0 && at(start_date).getUTCDate() === at(start).getUTCDate() && at(start).getUTCDate() <= 28;
  const end_date = whole ? addDays(addMonths(start_date, months), -1) : addDays(start_date, Math.round((at(end).getTime() - at(start).getTime()) / 86400_000));
  return { start_date, end_date };
}

/** The dates behind the shortcuts of the form, counted from `today`. A 年度 runs from April to March. */
export function presetPeriods(today: string): { label: string; start_date: string; end_date: string }[] {
  const month = `${today.slice(0, 7)}-01`;
  const next = addMonths(month, 1);
  const year = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 4 ? 1 : 0);
  return [
    { label: '今月', start_date: month, end_date: addDays(next, -1) },
    { label: '来月', start_date: next, end_date: addDays(addMonths(next, 1), -1) },
    { label: '今年度', start_date: `${year}-04-01`, end_date: `${year + 1}-03-31` },
  ];
}

const slash = (s: string) => `${Number(s.slice(0, 4))}/${Number(s.slice(5, 7))}/${Number(s.slice(8))}`;
/** 2026/12/1〜12/31 (the year is written again only when it changes). */
export const periodLabel = (start: string, end: string) => `${slash(start)}〜${start.slice(0, 4) === end.slice(0, 4) ? slash(end).slice(5) : slash(end)}`;

/** 「営業部の予算（2026/12/1〜12/31）を ¥12,000」: what was exceeded and by how much, ready for a verb. */
export const overLabel = (o: Pick<BudgetOver, 'unit_name' | 'start_date' | 'end_date' | 'over_by'>) =>
  `${o.unit_name}の予算（${periodLabel(o.start_date, o.end_date)}）を ¥${o.over_by.toLocaleString('ja-JP')}`;

/** What the claim kept (a Json column) as a list; anything unexpected counts as nothing. */
export function readOver(v: unknown): BudgetOver[] {
  return Array.isArray(v) ? (v as BudgetOver[]).filter(o => o && typeof o === 'object' && typeof o.budget_id === 'string' && typeof o.over_by === 'number') : [];
}
/** What the claimant and the approvers are told: which 部署 and period, by how much, and what follows. Never the size of the budget. */
export type PublicOver = Omit<BudgetOver, 'budget_id' | 'unit_id'>;
export const publicOver = (over: BudgetOver[]): PublicOver[] => over.map(({ budget_id: _b, unit_id: _u, ...o }) => o);
