// 承認待ちの催促を、承認の締切日の何日前に送るか。設定の画面（ブラウザ）と、送る側（plan.ts）が同じ計算を使う。
// 日付は日本時間の 'YYYY-MM-DD' の文字列。DB も送信も知らない純粋な関数だけを置く。
import { planFor, type PaySchedule } from '@/lib/pay-schedule';
import { transferSlotFor } from '@/lib/transfer-days';

export const APPROVAL_MAX_DAYS = 14;
/** 最大の日数（14日前）から当日まで毎日送る回数。 */
export const APPROVAL_MAX_TIMES = APPROVAL_MAX_DAYS + 1;

/** その日数で送れる回数の上限。1日に1回なので、3日前からなら 3日前・2日前・前日・当日の4回。 */
export const maxTimesFor = (daysBefore: number) => daysBefore + 1;

/**
 * 締切日の何日前に送るか（多い順）。最初は `daysBefore` 日前、最後は当日（0）で、間は等分する。
 * 1回だけのときは、当日では間に合わないので `daysBefore` 日前に送る。日数より多い回数は、毎日1回までに丸める。
 */
export function reminderDays(daysBefore: number, times: number): number[] {
  const n = Math.min(times, maxTimesFor(daysBefore));
  if (n <= 1) return [daysBefore];
  return Array.from({ length: n }, (_, k) => Math.round((daysBefore * (n - 1 - k)) / (n - 1)));
}

/** "7日前・4日前・当日" */
export const reminderDaysLabel = (days: number[]) => days.map(d => (d === 0 ? '当日' : `${d}日前`)).join('・');

// ── 承認の締切日 ─────────────────────────────────────────────────────────────
// `submitted` は申請した日。

/** 経費: その経費が入る期間の申請期限。 */
export const expenseApprovalDeadline = (expenseDate: string, submitted: string, s: PaySchedule) => planFor(expenseDate, submitted, s, 'expense').deadline;

/** 出張: 出発日。出発したあと（当日も）に出した事後申請は、その出張の経費の申請期限（承認されるまで経費を紐付けられないため）。 */
export const tripApprovalDeadline = (startDate: string, submitted: string, s: PaySchedule) => (submitted < startDate ? startDate : expenseApprovalDeadline(startDate, submitted, s));

/** 振込申請: 支払期日に間に合う振込日（15日か25日）。支払期日そのものでは、振込に間に合わない。 */
export const paymentApprovalDeadline = (dueDate: string, submitted: string) => transferSlotFor(dueDate, submitted).date;
