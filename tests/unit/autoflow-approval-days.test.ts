import { describe, it, expect } from 'vitest';
import { APPROVAL_MAX_DAYS, expenseApprovalDeadline, maxTimesFor, paymentApprovalDeadline, reminderDays, reminderDaysLabel, tripApprovalDeadline } from '@/lib/autoflow/approval-days';
import { DEFAULT_SCHEDULE } from '@/lib/pay-schedule';

describe('承認待ちの催促を送る日', () => {
  it('最初は設定した日数の前、最後は当日で、間を等分する', () => {
    expect(reminderDays(7, 2)).toEqual([7, 0]);
    expect(reminderDays(7, 3)).toEqual([7, 4, 0]);
    expect(reminderDays(14, 5)).toEqual([14, 11, 7, 4, 0]);
  });

  it('1回だけなら、当日ではなく設定した日数の前に送る', () => {
    expect(reminderDays(3, 1)).toEqual([3]);
  });

  it('日数より多い回数は、毎日1回までに丸める', () => {
    expect(reminderDays(3, 4)).toEqual([3, 2, 1, 0]);
    expect(reminderDays(3, 10)).toEqual([3, 2, 1, 0]);
    expect(maxTimesFor(3)).toBe(4);
  });

  it('どの日数と回数でも、選んだ回数だけ、重ならない日になる', () => {
    for (let d = 1; d <= APPROVAL_MAX_DAYS; d++) for (let t = 1; t <= maxTimesFor(d); t++) {
      const days = reminderDays(d, t);
      expect(new Set(days).size, `${d}日前から${t}回`).toBe(t);
      expect(days[0]).toBe(d);
      if (t > 1) expect(days[t - 1]).toBe(0);
    }
  });

  it('画面と文面で見せる言い方', () => {
    expect(reminderDaysLabel([7, 4, 0])).toBe('7日前・4日前・当日');
  });
});

describe('承認の締切日', () => {
  const s = DEFAULT_SCHEDULE; // 末日締め・申請期限は5日後

  it('経費は、その期間の申請期限。期限のあとに出したものは次の期間', () => {
    expect(expenseApprovalDeadline('2026-10-10', '2026-10-12', s)).toBe('2026-11-05');
    expect(expenseApprovalDeadline('2026-10-10', '2026-11-20', s)).toBe('2026-12-05');
  });

  it('出張は出発日。事後申請は、その出張の経費の申請期限', () => {
    expect(tripApprovalDeadline('2026-10-20', '2026-10-12', s)).toBe('2026-10-20');
    expect(tripApprovalDeadline('2026-10-20', '2026-10-20', s)).toBe('2026-11-05');
    expect(tripApprovalDeadline('2026-10-20', '2026-10-25', s)).toBe('2026-11-05');
  });

  it('振込申請は、支払期日に間に合う振込日。間に合わないときは次の振込日', () => {
    expect(paymentApprovalDeadline('2026-11-30', '2026-11-02')).toBe('2026-11-25');
    expect(paymentApprovalDeadline('2026-11-20', '2026-11-18')).toBe('2026-11-25');
  });
});
