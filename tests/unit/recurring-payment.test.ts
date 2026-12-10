import { describe, it, expect } from 'vitest';
import {
  RECURRING_LEAD_DAYS, dueDateOf, dueDayLabel, isRecurringPlanDue, nextDueDate, nextPlanDueDate,
  recurringAutoKey, recurringCreateDate, recurringDueDate, recurringPeriodsOverlap,
} from '@/lib/recurring-payment';
import { recurringPaymentPlanSchema } from '@/lib/recurring-payment-input';

describe('定期の振込申請の支払期日', () => {
  it('0 は末日、その月にない日は末日に寄せる', () => {
    expect(dueDateOf('2026-12', 0)).toBe('2026-12-31');
    expect(dueDateOf('2026-02', 0)).toBe('2026-02-28');
    expect(dueDateOf('2028-02', 0)).toBe('2028-02-29');
    expect(dueDateOf('2026-02', 30)).toBe('2026-02-28');
    expect(dueDateOf('2026-02', 31)).toBe('2026-02-28');
    expect(dueDateOf('2026-01', 25)).toBe('2026-01-25');
  });

  it('今日以降でいちばん近い支払期日（今日を含む）。過ぎていれば翌月', () => {
    expect(nextDueDate('2026-11-02', 25)).toBe('2026-11-25');
    expect(nextDueDate('2026-11-25', 25)).toBe('2026-11-25');
    expect(nextDueDate('2026-11-26', 25)).toBe('2026-12-25');
    expect(nextDueDate('2026-12-31', 0)).toBe('2026-12-31');
    expect(nextDueDate('2027-01-01', 0)).toBe('2027-01-31');
    expect(nextDueDate('2026-12-30', 31)).toBe('2026-12-31');
    expect(nextDueDate('2026-12-31', 31)).toBe('2026-12-31');
    expect(nextDueDate('2026-12-31', 30)).toBe('2027-01-30');
  });

  it('作成の期間（支払期日の25日前）に入ったら作り、まだなら作らない', () => {
    expect(RECURRING_LEAD_DAYS).toBe(25);
    expect(recurringDueDate('2026-11-29', 25)).toBeNull();
    expect(recurringDueDate('2026-11-30', 25)).toBe('2026-12-25');
    expect(recurringDueDate('2026-12-25', 25)).toBe('2026-12-25'); // 期日が今日でも作る（遅れた分を取り戻す）
    expect(recurringDueDate('2026-11-19', 14)).toBe('2026-12-14'); // 早期の期日も、前月の25日に間に合う
    expect(recurringDueDate('2026-11-18', 14)).toBeNull();
    expect(recurringCreateDate('2026-12-25')).toBe('2026-11-30');
  });

  it('開始月より前・終了月より後は作らない。次に作る期日も飛ばす', () => {
    const plan = { starts_month: '2026-12', ends_month: '2027-03', active: true, due_day: 25 };
    expect(isRecurringPlanDue(plan, '2026-11')).toBe(false);
    expect(isRecurringPlanDue(plan, '2026-12')).toBe(true);
    expect(isRecurringPlanDue(plan, '2027-03')).toBe(true);
    expect(isRecurringPlanDue(plan, '2027-04')).toBe(false);
    expect(isRecurringPlanDue({ ...plan, active: false }, '2026-12')).toBe(false);
    expect(isRecurringPlanDue({ ...plan, ends_month: null }, '2030-01')).toBe(true);
    expect(nextPlanDueDate('2026-12-20', plan)).toBe('2026-12-25');
    expect(nextPlanDueDate('2027-04-01', plan)).toBeNull();
    expect(nextPlanDueDate('2026-12-20', { ...plan, starts_month: '2027-01' })).toBe('2027-01-25');
  });

  it('期間が重なる登録を見つける', () => {
    expect(recurringPeriodsOverlap({ starts_month: '2026-01', ends_month: '2026-06' }, { starts_month: '2026-06', ends_month: null })).toBe(true);
    expect(recurringPeriodsOverlap({ starts_month: '2026-01', ends_month: '2026-05' }, { starts_month: '2026-06', ends_month: null })).toBe(false);
  });

  it('表示と、二重作成を止める鍵', () => {
    expect(dueDayLabel(0)).toBe('毎月末日');
    expect(dueDayLabel(25)).toBe('毎月25日');
    expect(recurringAutoKey('p1', '2026-12')).toBe('recurring:p1:2026-12');
  });
});

describe('定期登録の入力', () => {
  const body = {
    vendor_id: 'v1', title: '事務所家賃', amount: 200000, deduction_amount: 0, fee: 0, fee_bearer: 'us',
    due_day: 0, starts_month: '2026-12', ends_month: null, description: null,
  };
  it('正しい入力は通る（期日0は末日、終了月なし）', () => {
    expect(recurringPaymentPlanSchema.safeParse(body).success).toBe(true);
    expect(recurringPaymentPlanSchema.safeParse({ ...body, due_day: 31, ends_month: '2027-12' }).success).toBe(true);
  });
  it('期間の逆転・不正な月・範囲外の期日・金額の内訳は通さない', () => {
    expect(recurringPaymentPlanSchema.safeParse({ ...body, starts_month: '2027-01', ends_month: '2026-12' }).success).toBe(false);
    expect(recurringPaymentPlanSchema.safeParse({ ...body, starts_month: '2026-13' }).success).toBe(false);
    expect(recurringPaymentPlanSchema.safeParse({ ...body, due_day: 32 }).success).toBe(false);
    expect(recurringPaymentPlanSchema.safeParse({ ...body, due_day: -1 }).success).toBe(false);
    expect(recurringPaymentPlanSchema.safeParse({ ...body, amount: 1000, deduction_amount: 1001 }).success).toBe(false);
    expect(recurringPaymentPlanSchema.safeParse({ ...body, amount: 1000, deduction_amount: 800, fee: 300, fee_bearer: 'vendor' }).success).toBe(false);
    expect(recurringPaymentPlanSchema.safeParse({ ...body, title: ' ' }).success).toBe(false);
  });
});
