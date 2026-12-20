// Merging transfers to the same account into one line of the 全銀 file, so the company pays one transfer fee instead of
// several (for example a salary and an expense refund to the same person). Pure functions, no side effects.
import { toZenginKana, type ZenginRow } from '@/lib/zengin';

/**
 * One line of the list (a pay statement, a payment request, one person's expenses) with what it is for.
 * `alone`: never merged. A payment request whose transfer fee the vendor bears has that fee taken off its own amount;
 * merged with another, the bank would charge one fee while two were taken off, and the vendor would be paid short.
 */
export type MergeLine = ZenginRow & { who: string; what: string; alone?: boolean };

/** What one transfer of a file pays, shown before the file is made and kept with the file. No account number in it. */
export type TransferSummary = { who: string; bank: string; last4: string; amount: number; items: { what: string; amount: number }[] };

const rowOf = (l: ZenginRow): ZenginRow => ({
  bankCode: l.bankCode, bankName: l.bankName, branchCode: l.branchCode, branchName: l.branchName,
  accountType: l.accountType, accountNumber: l.accountNumber, holder: l.holder, amount: l.amount,
});

/** Two lines go to the same account when bank, branch, type, number (7 digits) and holder (in 全銀 characters) are the same. */
export function accountKey(r: ZenginRow): string {
  return [r.bankCode, r.branchCode, r.accountType, r.accountNumber.padStart(7, '0'), toZenginKana(r.holder) ?? r.holder].join('|');
}

/** One group per transfer. With `merge`, lines to the same account share a group and its amount is their sum; groups keep the order lines first appear. */
export function groupTransfers<L extends MergeLine>(lines: L[], merge: boolean): { row: ZenginRow; lines: L[] }[] {
  if (!merge) return lines.map(l => ({ row: rowOf(l), lines: [l] }));
  const groups = new Map<string, L[]>();
  for (const [i, l] of lines.entries()) {
    const k = l.alone ? `alone:${i}` : accountKey(l);
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  return [...groups.values()].map(ls => ({ row: { ...rowOf(ls[0]), amount: ls.reduce((s, l) => s + l.amount, 0) }, lines: ls }));
}

export function summarizeTransfers(groups: { row: ZenginRow; lines: MergeLine[] }[]): TransferSummary[] {
  return groups.map(g => ({
    who: [...new Set(g.lines.map(l => l.who))].join('／'),
    bank: `${g.row.bankName} ${g.row.branchName}`.trim(),
    last4: g.row.accountNumber.slice(-4),
    amount: g.row.amount,
    items: g.lines.map(l => ({ what: l.what, amount: l.amount })),
  }));
}
