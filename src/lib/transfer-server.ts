// Builds 全銀 transfer files from approved payment requests or pay statements and records them as batches.
//
// Flow of createBatch: check the company settings → turn every id into a line (or a problem) → refuse if any
// problem → (when asked) merge the lines that go to the same account into one transfer → build the file → save it
// and claim the items in ONE transaction. rebuildBatches does the same with the items of files not paid yet.
import { accountChangedSinceApproval, ACCOUNT_CHANGED_REASON } from '@/lib/payment-fp';
import { prisma } from '@/lib/db';
import { decrypt } from '@/lib/crypto';
import { transferAmount } from '@/lib/payment';
import { payslipTotals, jstDateString } from '@/lib/work';
import { CATEGORY_LABEL, buildZengin, validateHeader, validateRow, type CategoryCode, type ZenginRow } from '@/lib/zengin';
import { loadZenginSettings, toHeader } from '@/lib/zengin-settings';
import { groupTransfers, summarizeTransfers, type TransferSummary } from '@/lib/transfer-merge';

export type Problem = { id: string; label: string; reason: string };
// `ref` (monthly files): what the line stands for, so the right rows are claimed. One expense line covers all of one person's claims.
export type ItemRef = { type: 'payslip' | 'payment' | 'expense'; ids: string[] };
// who / what: the person or company paid, and what the line pays (shown in the breakdown of a merged transfer)
type Line = ZenginRow & { id: string; label: string; who: string; what: string; alone?: boolean; ref?: ItemRef };
type Kind = 'payment' | 'payroll' | 'monthly';
type Loaded = { lines: Line[]; problems: Problem[] };

// merge: lines to the same account become one transfer (one fee). Left out, every line is its own transfer, as before.
export type CreateInput = { kind: Kind; ids: string[]; items?: ItemRef[]; category: CategoryCode; transferDate: string; force: boolean; merge?: boolean; actorId: string };
export type CreateResult =
  | { ok: true; id: string; count: number; sourceCount: number; total: number; fileName: string; kind: Kind; category: CategoryCode }
  | { ok: false; status: number; error: string; message?: string; problems?: Problem[] };
export type Preview = { count: number; sourceCount: number; total: number; transfers: TransferSummary[]; problems: Problem[]; category?: CategoryCode };

const ALREADY_BATCHED = '作成済みの全銀データに含まれています（二重振込の防止）。作り直す場合は「作成済みも含める」を選んでください';
const DAY_MS = 86400_000;
const MAX_DAYS_AHEAD = 60;

/** A bank can't execute a transfer dated in the past, and a date months away is almost surely a typo. */
export function isValidTransferDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) !== s) return false;
  return s >= jstDateString(new Date()) && s <= jstDateString(new Date(Date.now() + MAX_DAYS_AHEAD * DAY_MS));
}

const readAccountNumber = (enc: string) => decrypt(enc).catch(() => '');
const batchedReason = (batchId: string | null, force: boolean) => (batchId && !force ? ALREADY_BATCHED : null);

/** Runs the file-format check on a ready line; returns the line, or the problem that keeps it out. */
function checkLine(line: Line, problem: string | null): { line: Line } | { problem: Problem } {
  const reason = problem ?? validateRow(line);
  return reason ? { problem: { id: line.id, label: line.label, reason } } : { line };
}

/** Collects the outcome for each id so one pass reports every problem, not just the first. */
async function collect(ids: string[], inspect: (id: string) => Promise<{ line: Line } | { problem: Problem }>): Promise<Loaded> {
  const out: Loaded = { lines: [], problems: [] };
  for (const id of ids) {
    const r = await inspect(id);
    if ('line' in r) out.lines.push(r.line); else out.problems.push(r.problem);
  }
  return out;
}

async function loadPaymentLines(ids: string[], force: boolean): Promise<Loaded> {
  const found = new Map((await prisma.payment_requests.findMany({ where: { id: { in: ids } }, include: { vendor: true } })).map(r => [r.id, r]));
  return collect(ids, async id => {
    const r = found.get(id);
    if (!r) return { problem: { id, label: id, reason: '申請が見つかりません' } };
    const v = r.vendor;
    const problem =
      r.status !== 'approved' ? '承認済み（振込待ち）ではありません' :
      !v.verified_at ? '振込先の口座が未確認です' :
      accountChangedSinceApproval(r, v) ? ACCOUNT_CHANGED_REASON :
      batchedReason(r.batch_id, force);
    return checkLine({
      // a fee the vendor bears is taken off this request's amount, so it must stay its own transfer (lib/transfer-merge.ts)
      id, label: `${v.name} 宛「${r.title}」`, who: v.name, what: `振込申請「${r.title}」`, alone: r.fee_bearer === 'vendor' && r.fee > 0, bankCode: v.bank_code ?? '', bankName: v.bank_name, branchCode: v.branch_code ?? '', branchName: v.branch_name,
      accountType: v.account_type as ZenginRow['accountType'], accountNumber: await readAccountNumber(v.account_number_enc),
      holder: v.account_holder, amount: transferAmount(r),
    }, problem);
  });
}

async function loadPayrollLines(ids: string[], force: boolean): Promise<Loaded> {
  const found = new Map((await prisma.payslips.findMany({ where: { id: { in: ids } }, include: { items: true, user: { include: { bank_account: true } } } })).map(p => [p.id, p]));
  return collect(ids, async id => {
    const p = found.get(id);
    if (!p) return { problem: { id, label: id, reason: '明細が見つかりません' } };
    const a = p.user.bank_account;
    const problem =
      p.status !== 'planned' ? '支払予定の明細ではありません（支払済み）' :
      !a ? '受取口座が登録されていません' :
      !a.verified_at ? '受取口座が未確認です' :
      batchedReason(p.batch_id, force);
    return checkLine({
      id, label: `${p.user.name} ${p.pay_month} ${p.title}`, who: p.user.name, what: `${p.pay_month} ${p.title}`, bankCode: a?.bank_code ?? '', bankName: a?.bank_name ?? '', branchCode: a?.branch_code ?? '', branchName: a?.branch_name ?? '',
      accountType: (a?.account_type ?? 'ordinary') as ZenginRow['accountType'], accountNumber: a ? await readAccountNumber(a.account_number_enc) : '',
      holder: a?.account_holder ?? '', amount: payslipTotals(p.items).net,
    }, problem);
  });
}

/** One line per person for approved out-of-pocket claims that are not in a pay statement: they are paid back to the person's own account. */
async function loadExpenseLines(claimIds: string[], force: boolean): Promise<Loaded> {
  const rows = await prisma.expense_claims.findMany({ where: { id: { in: claimIds } }, include: { user: { include: { bank_account: true } } } });
  const found = new Map(rows.map(c => [c.id, c]));
  const out: Loaded = { lines: [], problems: [] };
  const byUser = new Map<string, typeof rows>();
  for (const id of claimIds) {
    const c = found.get(id);
    if (!c) { out.problems.push({ id, label: id, reason: '経費の申請が見つかりません' }); continue; }
    byUser.set(c.user_id, [...(byUser.get(c.user_id) ?? []), c]);
  }
  for (const [userId, claims] of byUser) {
    const u = claims[0].user;
    const a = u.bank_account;
    const key = `expense:${userId}`;
    const bad = claims.find(c => c.status !== 'approved' || c.payment_method !== 'personal') ? '承認済みの立替ではない経費が含まれています'
      : claims.find(c => c.payslip_id) ? '給与明細に合算済みの経費が含まれています（明細と一緒に振り込まれます）'
      : null;
    const problem = bad ?? (!a ? '受取口座が登録されていません' : !a.verified_at ? '受取口座が未確認です' : claims.some(c => batchedReason(c.batch_id, force)) ? ALREADY_BATCHED : null);
    const r = checkLine({
      id: key, label: `${u.name} 経費の立替金（${claims.length}件）`, who: u.name, what: `経費の立替金（${claims.length}件）`, ref: { type: 'expense', ids: claims.map(c => c.id) },
      bankCode: a?.bank_code ?? '', bankName: a?.bank_name ?? '', branchCode: a?.branch_code ?? '', branchName: a?.branch_name ?? '',
      accountType: (a?.account_type ?? 'ordinary') as ZenginRow['accountType'], accountNumber: a ? await readAccountNumber(a.account_number_enc) : '',
      holder: a?.account_holder ?? '', amount: claims.reduce((s, c) => s + c.amount, 0),
    }, problem);
    if ('line' in r) out.lines.push(r.line); else out.problems.push(r.problem);
  }
  return out;
}

/** Everything that has to be transferred in a month, in one file: pay statements (給与・賞与・業務委託費・役員報酬), payment requests and expenses. */
async function loadMonthlyLines(items: ItemRef[], force: boolean): Promise<Loaded> {
  const ids = (type: ItemRef['type']) => [...new Set(items.filter(i => i.type === type).flatMap(i => i.ids))];
  const [slips, pays, claims] = await Promise.all([
    ids('payslip').length ? loadPayrollLines(ids('payslip'), force) : { lines: [], problems: [] },
    ids('payment').length ? loadPaymentLines(ids('payment'), force) : { lines: [], problems: [] },
    ids('expense').length ? loadExpenseLines(ids('expense'), force) : { lines: [], problems: [] },
  ]);
  const tag = (l: Line, type: ItemRef['type']): Line => ({ ...l, id: `${type}:${l.id}`, ref: { type, ids: [l.id] } });
  const tagP = (p: Problem, type: ItemRef['type']): Problem => ({ ...p, id: `${type}:${p.id}` });
  return {
    lines: [...slips.lines.map(l => tag(l, 'payslip')), ...pays.lines.map(l => tag(l, 'payment')), ...claims.lines],
    problems: [...slips.problems.map(p => tagP(p, 'payslip')), ...pays.problems.map(p => tagP(p, 'payment')), ...claims.problems],
  };
}

const fileNameFor = (kind: Kind, transferDate: string) =>
  `zengin-${kind}-${transferDate.replace(/-/g, '')}-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.txt`;

function loadLines(kind: Kind, ids: string[], items: ItemRef[], force: boolean): Promise<Loaded> {
  if (kind === 'monthly') return loadMonthlyLines(items, force);
  return kind === 'payment' ? loadPaymentLines(ids, force) : loadPayrollLines(ids, force);
}

/**
 * The transfers of the file: one per line, or (with `merge`) one per account. A merged amount is checked again, since
 * the sum can pass the 全銀 limit even when every line is under it.
 */
function planTransfers(lines: Line[], merge: boolean) {
  const groups = groupTransfers(lines, merge);
  const problems: Problem[] = [];
  groups.forEach((g, i) => {
    const reason = validateRow(g.row);
    if (reason) problems.push({ id: `transfer:${i}`, label: summarizeTransfers([g])[0].who, reason: `合算した振込: ${reason}` });
  });
  return { rows: groups.map(g => g.row), summary: summarizeTransfers(groups), problems };
}

type Saved = { file: ReturnType<typeof buildZengin>; sourceCount: number; summary: TransferSummary[] };
const batchData = (kind: Kind, category: CategoryCode, transferDate: string, s: Saved, fileName: string, actorId: string) => ({
  kind, category_code: category, transfer_date: new Date(`${transferDate}T00:00:00Z`), item_count: s.file.count, source_count: s.sourceCount,
  summary: s.summary, total_amount: s.file.total, file_name: fileName, content_b64: Buffer.from(s.file.bytes).toString('base64'), created_by_id: actorId,
});
const refsOf = (lines: Line[], type: ItemRef['type']) => lines.flatMap(l => (l.ref?.type === type ? l.ref.ids : []));

/**
 * Saves the file and marks the items as belonging to it, atomically.
 * The update only touches items that are still free (or any, with `force`), so two people pressing 作成 at the same
 * moment cannot both claim the same item: the loser's count is short and the whole thing rolls back.
 * Merged or not, every item is claimed on its own, so 振込済 and 取り消し work item by item as before.
 */
class ItemsChanged extends Error {}
async function saveBatch(input: CreateInput, lines: Line[], saved: Saved): Promise<{ id: string; fileName: string }> {
  const fileName = fileNameFor(input.kind, input.transferDate);
  const ids = lines.map(l => l.id);
  return prisma.$transaction(async tx => {
    const batch = await tx.transfer_batches.create({ data: batchData(input.kind, input.category, input.transferDate, saved, fileName, input.actorId) });
    const free = input.force ? {} : { batch_id: null };
    if (input.kind === 'monthly') {
      // each kind of item is claimed on its own; a short count in any of them rolls the whole file back
      const [payslips, payments, expenses] = [refsOf(lines, 'payslip'), refsOf(lines, 'payment'), refsOf(lines, 'expense')];
      const done = await Promise.all([
        payslips.length ? tx.payslips.updateMany({ where: { id: { in: payslips }, status: 'planned', ...free }, data: { batch_id: batch.id } }) : { count: 0 },
        payments.length ? tx.payment_requests.updateMany({ where: { id: { in: payments }, status: 'approved', ...free }, data: { batch_id: batch.id } }) : { count: 0 },
        expenses.length ? tx.expense_claims.updateMany({ where: { id: { in: expenses }, status: 'approved', payment_method: 'personal', payslip_id: null, ...free }, data: { batch_id: batch.id } }) : { count: 0 },
      ]);
      if (done[0].count !== payslips.length || done[1].count !== payments.length || done[2].count !== expenses.length) throw new ItemsChanged();
      return { id: batch.id, fileName };
    }
    const claimed = input.kind === 'payment'
      ? await tx.payment_requests.updateMany({ where: { id: { in: ids }, status: 'approved', ...free }, data: { batch_id: batch.id } })
      : await tx.payslips.updateMany({ where: { id: { in: ids }, status: 'planned', ...free }, data: { batch_id: batch.id } });
    if (claimed.count !== ids.length) throw new ItemsChanged();
    return { id: batch.id, fileName };
  });
}

async function headerProblemFor(category: CategoryCode, transferDate: string) {
  const header = toHeader(await loadZenginSettings(), category, transferDate);
  const problem = validateHeader(header);
  return { header, problem: problem ? `全銀の設定（委託者情報）を確認してください: ${problem}` : null };
}

/** All or nothing: one unusable line means no file, so a half-filled file can never be uploaded to the bank by mistake. */
export async function createBatch(input: CreateInput): Promise<CreateResult> {
  const { header, problem } = await headerProblemFor(input.category, input.transferDate);
  if (problem) return { ok: false, status: 422, error: 'zengin_settings', message: problem };

  const { lines, problems } = await loadLines(input.kind, [...new Set(input.ids)], input.items ?? [], input.force);
  if (input.kind === 'monthly' && lines.length === 0 && problems.length === 0) return { ok: false, status: 400, error: 'nothing_selected' };
  if (problems.length > 0) return { ok: false, status: 422, error: 'invalid_items', problems };
  const plan = planTransfers(lines, !!input.merge);
  if (plan.problems.length > 0) return { ok: false, status: 422, error: 'invalid_items', problems: plan.problems };

  const file = buildZengin(header, plan.rows);
  try {
    const saved = await saveBatch(input, lines, { file, sourceCount: lines.length, summary: plan.summary });
    return { ok: true, id: saved.id, count: file.count, sourceCount: lines.length, total: file.total, fileName: saved.fileName, kind: input.kind, category: input.category };
  } catch (e) {
    if (e instanceof ItemsChanged) return { ok: false, status: 409, error: 'items_changed', message: '他の人が先に処理しました。画面を開き直してください' };
    throw e;
  }
}

// ---- files not paid yet, made again ---------------------------------------------------------------

type OldBatch = { id: string; kind: string; category_code: string; transfer_date: Date; paid_at: Date | null };

/** The items in the given files, as the refs of a monthly file. */
async function itemsOfBatches(batchIds: string[]): Promise<ItemRef[]> {
  const where = { batch_id: { in: batchIds } };
  const [slips, pays, claims] = await Promise.all([
    prisma.payslips.findMany({ where, select: { id: true } }),
    prisma.payment_requests.findMany({ where, select: { id: true } }),
    prisma.expense_claims.findMany({ where, select: { id: true } }),
  ]);
  const items: ItemRef[] = [];
  if (slips.length) items.push({ type: 'payslip', ids: slips.map(r => r.id) });
  if (pays.length) items.push({ type: 'payment', ids: pays.map(r => r.id) });
  if (claims.length) items.push({ type: 'expense', ids: claims.map(r => r.id) });
  return items;
}

/** Files of one kind and type stay so; a mix is a 月次まとめ, which is a 総合振込 (21). */
function kindOf(batches: OldBatch[]): { kind: Kind; category: CategoryCode } {
  const kind = new Set(batches.map(b => b.kind)).size === 1 ? (batches[0].kind as Kind) : 'monthly';
  if (kind === 'monthly' || kind === 'payment') return { kind, category: '21' };
  return { kind, category: new Set(batches.map(b => b.category_code)).size === 1 ? (batches[0].category_code as CategoryCode) : '21' };
}

type Rebuildable = { ok: true; batches: OldBatch[]; kind: Kind; category: CategoryCode; lines: Line[]; problems: Problem[] } | { ok: false; status: number; error: string; message?: string };
async function loadRebuild(batchIds: string[]): Promise<Rebuildable> {
  const ids = [...new Set(batchIds)];
  const batches = await prisma.transfer_batches.findMany({ where: { id: { in: ids } }, select: { id: true, kind: true, category_code: true, transfer_date: true, paid_at: true } });
  if (batches.length !== ids.length) return { ok: false, status: 404, error: 'not_found' };
  if (batches.some(b => b.paid_at)) return { ok: false, status: 409, error: 'already_paid', message: '振込済みのデータは作り直せません' };
  const items = await itemsOfBatches(ids);
  if (items.length === 0) return { ok: false, status: 400, error: 'nothing_selected', message: 'このデータには、振り込むものが残っていません' };
  // the items are in these very files, so "already in a file" is no reason to refuse them (force)
  const { lines, problems } = await loadMonthlyLines(items, true);
  return { ok: true, batches, ...kindOf(batches), lines, problems };
}

export type RebuildInput = { batchIds: string[]; merge: boolean; transferDate: string; actorId: string };

/**
 * Makes one new file from the items of files that are not paid yet (merged by account when asked), moves the items
 * into it and deletes the old files, in ONE transaction. A file marked paid meanwhile makes the delete count short,
 * and everything rolls back.
 */
export async function rebuildBatches(input: RebuildInput): Promise<CreateResult> {
  const r = await loadRebuild(input.batchIds);
  if (!r.ok) return r;
  if (r.problems.length > 0) return { ok: false, status: 422, error: 'invalid_items', problems: r.problems };
  const { header, problem } = await headerProblemFor(r.category, input.transferDate);
  if (problem) return { ok: false, status: 422, error: 'zengin_settings', message: problem };
  const plan = planTransfers(r.lines, input.merge);
  if (plan.problems.length > 0) return { ok: false, status: 422, error: 'invalid_items', problems: plan.problems };

  const file = buildZengin(header, plan.rows);
  const oldIds = r.batches.map(b => b.id);
  const fileName = fileNameFor(r.kind, input.transferDate);
  try {
    const id = await prisma.$transaction(async tx => {
      const batch = await tx.transfer_batches.create({ data: batchData(r.kind, r.category, input.transferDate, { file, sourceCount: r.lines.length, summary: plan.summary }, fileName, input.actorId) });
      const inOld = { batch_id: { in: oldIds } };
      const move = { batch_id: batch.id };
      const [payslips, payments, expenses] = [refsOf(r.lines, 'payslip'), refsOf(r.lines, 'payment'), refsOf(r.lines, 'expense')];
      const done = await Promise.all([
        payslips.length ? tx.payslips.updateMany({ where: { id: { in: payslips }, ...inOld }, data: move }) : { count: 0 },
        payments.length ? tx.payment_requests.updateMany({ where: { id: { in: payments }, ...inOld }, data: move }) : { count: 0 },
        expenses.length ? tx.expense_claims.updateMany({ where: { id: { in: expenses }, ...inOld }, data: move }) : { count: 0 },
      ]);
      if (done[0].count !== payslips.length || done[1].count !== payments.length || done[2].count !== expenses.length) throw new ItemsChanged();
      const gone = await tx.transfer_batches.deleteMany({ where: { id: { in: oldIds }, paid_at: null } });
      if (gone.count !== oldIds.length) throw new ItemsChanged();
      return batch.id;
    });
    return { ok: true, id, count: file.count, sourceCount: r.lines.length, total: file.total, fileName, kind: r.kind, category: r.category };
  } catch (e) {
    if (e instanceof ItemsChanged) return { ok: false, status: 409, error: 'items_changed', message: '他の人が先に処理しました。画面を開き直してください' };
    throw e;
  }
}

// ---- what the file will pay, before it is made ------------------------------------------------------

export type PreviewInput =
  | { kind: Kind; ids: string[]; items?: ItemRef[]; force: boolean; merge: boolean }
  | { batchIds: string[]; merge: boolean };

/** The transfers a file would hold (no file is made, nothing is saved). Problems are returned, not refused. */
export async function previewTransfers(input: PreviewInput): Promise<{ ok: true; preview: Preview } | { ok: false; status: number; error: string; message?: string }> {
  let lines: Line[], problems: Problem[], category: CategoryCode | undefined;
  if ('batchIds' in input) {
    const r = await loadRebuild(input.batchIds);
    if (!r.ok) return r;
    ({ lines, problems, category } = r);
  } else {
    ({ lines, problems } = await loadLines(input.kind, [...new Set(input.ids)], input.items ?? [], input.force));
  }
  const plan = planTransfers(lines, input.merge);
  return {
    ok: true,
    preview: {
      count: plan.rows.length, sourceCount: lines.length, total: plan.rows.reduce((s, r) => s + r.amount, 0),
      transfers: plan.summary, problems: [...problems, ...plan.problems], ...(category ? { category } : {}),
    },
  };
}

export const categoryLabel = (code: string) => CATEGORY_LABEL[code as CategoryCode] ?? code;
