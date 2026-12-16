import { describe, it, expect } from 'vitest';
import { canEditClaim, claimClosingDate, isEditable, isReceiptType, isReimbursable, pickPayslip, summarize } from '@/lib/expense';
import { DEFAULT_SCHEDULE } from '@/lib/pay-schedule';

describe('isReimbursable', () => {
  it('承認済みの立替だけが返金対象', () => {
    expect(isReimbursable({ status: 'approved', payment_method: 'personal' })).toBe(true);
    expect(isReimbursable({ status: 'approved', payment_method: 'company' })).toBe(false);
    expect(isReimbursable({ status: 'pending', payment_method: 'personal' })).toBe(false);
    expect(isReimbursable({ status: 'paid', payment_method: 'personal' })).toBe(false);
  });
});

describe('isEditable', () => {
  it('取り下げできるのは承認待ちと却下だけ', () => {
    expect(['pending', 'rejected', 'approved', 'paid'].map(status => isEditable({ status }))).toEqual([true, true, false, false]);
  });
});

describe('canEditClaim / claimClosingDate', () => {
  const s = DEFAULT_SCHEDULE; // 末日締め
  it('承認待ち・却下は締め日に関係なく編集できる', () => {
    expect(canEditClaim({ status: 'pending', expense_date: '2020-01-01' }, s, '2026-12-16')).toBe(true);
    expect(canEditClaim({ status: 'rejected', expense_date: '2020-01-01' }, s, '2026-12-16')).toBe(true);
  });
  it('承認済みは経費の期間の締め日まで編集できる。締め日当日は可、翌日は不可', () => {
    expect(claimClosingDate('2026-12-01', s)).toBe('2026-12-31');
    expect(canEditClaim({ status: 'approved', expense_date: '2026-12-01' }, s, '2026-12-31')).toBe(true);
    expect(canEditClaim({ status: 'approved', expense_date: '2026-12-01' }, s, '2027-01-01')).toBe(false);
  });
  it('15日締め: 15日まではその月、16日以降は翌月分。締め日を過ぎた分は編集できない', () => {
    const mid = { ...s, closing_day: 15 };
    expect(claimClosingDate('2026-12-15', mid)).toBe('2026-12-15');
    expect(claimClosingDate('2026-12-16', mid)).toBe('2027-01-15');
    expect(canEditClaim({ status: 'approved', expense_date: '2026-12-15' }, mid, '2026-12-15')).toBe(true);
    expect(canEditClaim({ status: 'approved', expense_date: '2026-12-15' }, mid, '2026-12-16')).toBe(false);
    expect(canEditClaim({ status: 'approved', expense_date: '2026-12-16' }, mid, '2026-12-16')).toBe(true);
  });
  it('給与明細に合算済み・全銀データ入り・返金済みは編集できない', () => {
    const today = '2026-12-16';
    expect(canEditClaim({ status: 'approved', expense_date: '2026-12-01', payslip_id: 'p1' }, s, today)).toBe(false);
    expect(canEditClaim({ status: 'approved', expense_date: '2026-12-01', batch_id: 'b1' }, s, today)).toBe(false);
    expect(canEditClaim({ status: 'paid', expense_date: '2026-12-01' }, s, today)).toBe(false);
  });
});

describe('isReceiptType', () => {
  it('画像とPDFのみ許可する', () => {
    expect(isReceiptType('image/png')).toBe(true);
    expect(isReceiptType('application/pdf')).toBe(true);
    expect(isReceiptType('text/html')).toBe(false);
    expect(isReceiptType('image/svg+xml')).toBe(false);
  });
});

describe('summarize', () => {
  it('承認待ち・返金待ち・返金済を集計する', () => {
    const s = summarize([
      { status: 'pending', payment_method: 'personal', amount: 1000 },
      { status: 'approved', payment_method: 'personal', amount: 2500 },
      { status: 'approved', payment_method: 'personal', amount: 500 },
      { status: 'approved', payment_method: 'company', amount: 9999 },
      { status: 'paid', payment_method: 'personal', amount: 700 },
      { status: 'rejected', payment_method: 'personal', amount: 300 },
    ]);
    expect(s).toEqual({
      pending: { count: 1, amount: 1000 },
      to_reimburse: { count: 2, amount: 3000 },
      in_payslip: { count: 0, amount: 0 },
      paid: { count: 1, amount: 700 },
    });
  });
  it('給与明細に合算済みの分は返金待ちと分けて数える', () => {
    const s = summarize([
      { status: 'approved', payment_method: 'personal', amount: 2000, payslip_id: null },
      { status: 'approved', payment_method: 'personal', amount: 3000, payslip_id: 'p1' },
    ]);
    expect(s.to_reimburse).toEqual({ count: 1, amount: 2000 });
    expect(s.in_payslip).toEqual({ count: 1, amount: 3000 });
  });
});

describe('pickPayslip', () => {
  it('支払予定の「給与」を優先し、なければ賞与でない最初の支払予定', () => {
    const bonus = { title: '賞与', status: 'planned' }, pay = { title: '給与', status: 'planned' }, fee = { title: '役員報酬', status: 'planned' };
    expect(pickPayslip([bonus, pay])).toBe(pay);
    expect(pickPayslip([bonus, fee])).toBe(fee);
  });
  it('賞与の明細には、立替金を合算しない（賞与として払われてしまう）', () => {
    expect(pickPayslip([{ title: '賞与', status: 'planned' }])).toBeUndefined();
    expect(pickPayslip([{ title: '賞与（夏季）', status: 'planned' }])).toBeUndefined();
  });
  it('支払済の明細は選ばない', () => {
    expect(pickPayslip([{ title: '給与', status: 'paid' }])).toBeUndefined();
    expect(pickPayslip([])).toBeUndefined();
  });
});
