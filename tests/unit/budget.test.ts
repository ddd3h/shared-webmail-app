import { describe, it, expect } from 'vitest';
import { budgetUnits, escalationUnitsFor, evaluateBudgets, nextPeriod, periodLabel, presetPeriods, readOver, type Budget, type OverAction, type PreviousClaim } from '@/lib/budget';
import { ancestorsOf, type Membership, type Unit } from '@/lib/org';

//  root ── sales ── sales-a
//       └─ dev
const units: Unit[] = [
  { id: 'root', parent_id: null }, { id: 'sales', parent_id: 'root' }, { id: 'sales-a', parent_id: 'sales' }, { id: 'dev', parent_id: 'root' },
];
const chain = ancestorsOf(units, 'sales-a');
const budget = (unit_id: string, amount: number, used: number, action: OverAction = 'reject', o: Partial<Budget> = {}) =>
  ({ id: `b-${unit_id}`, unit_id, unit_name: unit_id, start_date: '2026-12-01', end_date: '2026-12-31', amount, used, action, ...o });
const check = (budgets: ReturnType<typeof budget>[], amount: number, previous: PreviousClaim | null = null) => evaluateBudgets(units, chain, budgets, amount, previous);

describe('予算を超えるか', () => {
  it('ちょうど上限までは使える。1円でも超えると、超えた額が出る', () => {
    expect(check([budget('sales-a', 10_000, 7_000)], 3_000)).toEqual({ action: null, over: [], escalated_unit_id: null });
    expect(check([budget('sales-a', 10_000, 7_000)], 3_001)).toMatchObject({ action: 'reject', over: [{ unit_id: 'sales-a', over_by: 1 }] });
  });
  it('0円の予算は、1円から超える', () => {
    expect(check([budget('sales-a', 0, 0, 'warn')], 1)).toMatchObject({ action: 'warn', over: [{ over_by: 1 }] });
  });
  it('予算がなければ、いくらでも超えない', () => {
    expect(check([], 100_000_000).action).toBeNull();
  });
  it('いくつも超えたら、拒否 > 上位承認 > 警告 の順に強いものになる。超えた予算は全部残る', () => {
    const w = budget('sales-a', 1, 0, 'warn'); const e = budget('sales', 1, 0, 'escalate'); const r = budget('root', 1, 0, 'reject');
    expect(check([w], 2).action).toBe('warn');
    expect(check([w, e], 2).action).toBe('escalate');
    expect(check([w, e, r], 2)).toMatchObject({ action: 'reject', over: [{ action: 'warn' }, { action: 'escalate' }, { action: 'reject' }] });
  });
  it('上位承認の基準は、超えた中で一番上の部署。警告だけの上の部署は基準にならない', () => {
    expect(check([budget('sales-a', 1, 0, 'escalate')], 2).escalated_unit_id).toBe('sales-a');
    expect(check([budget('sales', 1, 0, 'escalate'), budget('sales-a', 1, 0, 'escalate')], 2).escalated_unit_id).toBe('sales');
    expect(check([budget('root', 1, 0, 'warn'), budget('sales-a', 1, 0, 'escalate')], 2).escalated_unit_id).toBe('sales-a');
    expect(check([budget('sales-a', 1, 0, 'warn')], 2).escalated_unit_id).toBeNull();
  });
});

describe('申請の変更', () => {
  const was = (o: Partial<PreviousClaim> = {}): PreviousClaim => ({ status: 'pending', unit_id: 'sales-a', expense_date: '2026-12-10', amount: 5_000, over: [], ...o });
  // 予算が後から下がった、または他の人の申請で超えた状態
  const full = budget('sales-a', 1_000, 0);
  it('金額が増えなければ拒否しない（件名の直しや減額）。増やすと拒否', () => {
    expect(check([full], 5_000, was()).action).toBeNull();
    expect(check([full], 4_000, was()).action).toBeNull();
    expect(check([full], 5_001, was()).action).toBe('reject');
  });
  it('申請したときに超えていた記録は、減額しても超えている間は残る。収まれば消える', () => {
    const e = budget('sales-a', 1_000, 0, 'escalate');
    const noted = was({ over: [{ budget_id: e.id, unit_id: 'sales-a', unit_name: 'sales-a', start_date: '2026-12-01', end_date: '2026-12-31', over_by: 4_000, action: 'escalate' }] });
    expect(check([e], 3_000, noted)).toMatchObject({ action: 'escalate', over: [{ over_by: 2_000 }], escalated_unit_id: 'sales-a' });
    expect(check([e], 1_000, noted)).toEqual({ action: null, over: [], escalated_unit_id: null });
  });
  it('却下された申請は数えていなかったので、出し直しは新しい申請と同じ', () => {
    expect(check([full], 4_000, was({ status: 'rejected' })).action).toBe('reject');
  });
  it('日付や部門を変えて別の予算に入るときは、新しい申請と同じ', () => {
    expect(check([full], 4_000, was({ expense_date: '2026-11-30' })).action).toBe('reject');
    expect(check([full], 4_000, was({ unit_id: 'dev' })).action).toBe('reject');
    expect(check([full], 4_000, was({ unit_id: null })).action).toBe('reject');
  });
  it('期間の初日と最終日も、その予算に入っている', () => {
    for (const expense_date of ['2026-12-01', '2026-12-31']) expect(check([full], 5_000, was({ expense_date })).action).toBeNull();
    expect(check([full], 5_000, was({ expense_date: '2027-01-01' })).action).toBe('reject');
  });
  it('下の部署の申請は、上の部署の予算にも入っていた', () => {
    expect(check([budget('root', 1_000, 0)], 5_000, was()).action).toBeNull();
  });
});

describe('決める人', () => {
  const m = (user_id: string, unit_id: string, caps: Membership['caps'] = ['set_budget']): Membership => ({ user_id, unit_id, level: 10, caps });
  const memberships = [m('ceo', 'root'), m('head', 'sales'), m('lead', 'sales-a', ['approve_requests']), m('head', 'dev', [])];
  it('権限のある部署より下だけを決められる。自分の部署は見るだけ', () => {
    const r = budgetUnits(units, memberships, 'head');
    expect([...r.editable]).toEqual(['sales-a']);
    expect([...r.visible].sort()).toEqual(['sales', 'sales-a']);
    expect([...budgetUnits(units, memberships, 'ceo').editable].sort()).toEqual(['dev', 'sales', 'sales-a']);
    expect(budgetUnits(units, memberships, 'lead')).toEqual({ editable: new Set(), visible: new Set() });
  });
  it('上の部署でも権限があれば、下の自分の部署も決められる', () => {
    expect([...budgetUnits(units, [m('x', 'root'), m('x', 'sales')], 'x').editable].sort()).toEqual(['dev', 'sales', 'sales-a']);
  });
  it('上位承認は、超えた部署より上の部署。本人が予算を決める人なら、さらに上', () => {
    expect([...escalationUnitsFor(units, memberships, 'member', 'sales-a')]).toEqual(['sales', 'root']);
    expect([...escalationUnitsFor(units, memberships, 'member', 'sales')]).toEqual(['root']);
    expect([...escalationUnitsFor(units, memberships, 'head', 'sales-a')]).toEqual(['root']);
    expect([...escalationUnitsFor(units, memberships, 'head', 'sales')]).toEqual(['root']);
    expect(escalationUnitsFor(units, memberships, 'ceo', 'sales-a').size).toBe(0);
    expect(escalationUnitsFor(units, memberships, 'member', 'root').size).toBe(0);
  });
});

describe('期間', () => {
  it('次の期間: 暦の月なら同じ月数', () => {
    expect(nextPeriod('2026-12-01', '2026-12-31')).toEqual({ start_date: '2027-01-01', end_date: '2027-01-31' });
    expect(nextPeriod('2027-01-01', '2027-01-31')).toEqual({ start_date: '2027-02-01', end_date: '2027-02-28' });
    expect(nextPeriod('2028-01-01', '2028-01-31')).toEqual({ start_date: '2028-02-01', end_date: '2028-02-29' }); // うるう年
    expect(nextPeriod('2026-04-01', '2027-03-31')).toEqual({ start_date: '2027-04-01', end_date: '2028-03-31' });
    expect(nextPeriod('2026-10-01', '2026-12-31')).toEqual({ start_date: '2027-01-01', end_date: '2027-03-31' });
  });
  it('次の期間: 20日締めのような月の途中からでも、同じ月数', () => {
    expect(nextPeriod('2027-01-21', '2027-02-20')).toEqual({ start_date: '2027-02-21', end_date: '2027-03-20' });
  });
  it('次の期間: それ以外は同じ日数', () => {
    expect(nextPeriod('2026-12-10', '2026-12-16')).toEqual({ start_date: '2026-12-17', end_date: '2026-12-23' });
    expect(nextPeriod('2026-12-10', '2026-12-10')).toEqual({ start_date: '2026-12-11', end_date: '2026-12-11' });
  });
  it('よく使う期間。年度は4月から', () => {
    expect(presetPeriods('2026-12-26')).toEqual([
      { label: '今月', start_date: '2026-12-01', end_date: '2026-12-31' }, { label: '来月', start_date: '2027-01-01', end_date: '2027-01-31' }, { label: '今年度', start_date: '2026-04-01', end_date: '2027-03-31' },
    ]);
    expect(presetPeriods('2027-03-31')[2]).toMatchObject({ start_date: '2026-04-01', end_date: '2027-03-31' });
    expect(presetPeriods('2027-04-01')[2]).toMatchObject({ start_date: '2027-04-01', end_date: '2028-03-31' });
  });
  it('年が変わるときだけ、終わりにも年を書く', () => {
    expect(periodLabel('2026-12-01', '2026-12-31')).toBe('2026/12/1〜12/31');
    expect(periodLabel('2026-04-01', '2027-03-31')).toBe('2026/4/1〜2027/3/31');
  });
});

it('申請に残した控えが読めないときは、超過なしとして扱う', () => {
  expect(readOver(null)).toEqual([]);
  expect(readOver('x')).toEqual([]);
  expect(readOver([{ a: 1 }, null])).toEqual([]);
});
