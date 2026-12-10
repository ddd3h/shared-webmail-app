// 定期の振込申請（毎月）の、DB を使わない計算。
// 支払期日の RECURRING_LEAD_DAYS 日前から、その月の分を1件だけ自動作成する（同じ月に二度は作らない）。
import { addDays, addMonths, dayLabel } from '@/lib/pay-schedule';
import { isValidMonth } from '@/lib/work';

/** 支払期日の何日前から、承認待ちの申請を作るか。15日・25日の振込日に間に合うよう、承認の時間をとる。 */
export const RECURRING_LEAD_DAYS = 25;

export const dueDayLabel = (day: number) => (day === 0 ? '毎月末日' : `毎月${day}日`);

/** その月の支払期日。31日など、その月にない日は末日に寄せる（0 は末日そのもの）。 */
export function dueDateOf(month: string, dueDay: number): string {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const day = dueDay === 0 ? last : Math.min(Math.max(dueDay, 1), last);
  return `${month}-${String(day).padStart(2, '0')}`;
}

/**
 * 今日以降で、いちばん近い支払期日。今日がその支払期日なら今日。
 * （今日より前に過ぎた分は作らない。翌月の同じ日を返す。）
 */
export function nextDueDate(today: string, dueDay: number): string {
  const thisMonth = dueDateOf(today.slice(0, 7), dueDay);
  return thisMonth >= today ? thisMonth : dueDateOf(addMonths(today.slice(0, 7), 1), dueDay);
}

/**
 * 今日つくる分の支払期日。まだ作成の期間（支払期日の25日前）に入っていなければ null。
 * 期間を過ぎていても支払期日がまだ先なら作る（実行が止まっていた日を取り戻す。期日に間に合わない印は一覧に出る）。
 */
export function recurringDueDate(today: string, dueDay: number, leadDays = RECURRING_LEAD_DAYS): string | null {
  const due = nextDueDate(today, dueDay);
  return today >= addDays(due, -leadDays) ? due : null;
}

export type RecurringPlanRange = { starts_month: string; ends_month: string | null; active: boolean };

/** その支払期日の月に、この定期登録は作るか。 */
export const isRecurringPlanDue = (p: RecurringPlanRange, month: string) =>
  p.active && isValidMonth(month) && month >= p.starts_month && (!p.ends_month || month <= p.ends_month);

/** 2つの登録の期間が重なるか（同じ人が、同じ月に同じ取引先へ二重に払わないための確認）。 */
export const recurringPeriodsOverlap = (a: Pick<RecurringPlanRange, 'starts_month' | 'ends_month'>, b: Pick<RecurringPlanRange, 'starts_month' | 'ends_month'>) =>
  a.starts_month <= (b.ends_month ?? '9999-12') && b.starts_month <= (a.ends_month ?? '9999-12');

/** 次に作る支払期日（開始月より前・終了月より後は飛ばす）。期間が終わっていれば null。 */
export function nextPlanDueDate(today: string, p: RecurringPlanRange & { due_day: number }): string | null {
  const base = today.slice(0, 7);
  for (let k = 0; k < 24; k++) {
    const month = addMonths(base, k);
    if (!isRecurringPlanDue(p, month)) continue;
    const due = dueDateOf(month, p.due_day);
    if (due >= today) return due;
  }
  return null;
}

/** その支払期日の分を、いつから作り始めるか。 */
export const recurringCreateDate = (due: string) => addDays(due, -RECURRING_LEAD_DAYS);

/** 自動作成した申請の二重作成を止める鍵。 */
export const recurringAutoKey = (planId: string, month: string) => `recurring:${planId}:${month}`;
/** 一度作った月は、申請を取り下げても作り直さない（固定報酬の下書きと同じ印）。 */
export const RECURRING_CLAIM = { rule: 'recurring_payment', stage: 'create' } as const;
