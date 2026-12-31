import { describe, it, expect, vi, beforeEach } from 'vitest';

// 承認待ちの催促: DB から読んだ申請が、承認できる人にだけ、締切日までに選んだ回数だけ届く。
const store = new Map<string, string>();
vi.mock('@/lib/db', () => ({
  prisma: {
    users: { findMany: vi.fn() },
    expense_claims: { findMany: vi.fn() },
    business_trips: { findMany: vi.fn() },
    payment_requests: { findMany: vi.fn() },
    org_units: { findMany: vi.fn() },
    org_memberships: { findMany: vi.fn() },
    org_unit_designations: { findMany: vi.fn() },
    autoflow_notices: { findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    autoflow_runs: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    recurring_payment_plans: { findMany: vi.fn(), count: vi.fn() },
  },
}));
vi.mock('@/lib/settings', () => ({ getSetting: vi.fn(async (k: string) => store.get(k) ?? null), setSetting: vi.fn() }));
vi.mock('@/lib/pay-schedule-server', async () => {
  const { DEFAULT_SCHEDULES } = await import('@/lib/pay-schedule');
  return { loadSchedules: vi.fn(async () => ({ schedules: DEFAULT_SCHEDULES, custom: new Set() })) };
});
vi.mock('@/lib/transfer-monthly', () => ({ loadMonthlyItems: vi.fn(async () => []) }));
vi.mock('@/lib/mattermost-dm', async () => ({ ...(await vi.importActual<object>('@/lib/mattermost-dm')), sendDirectMessage: vi.fn(async () => true) }));

import { loadPendingApprovals } from '@/lib/autoflow/approval-server';
import { runAutoflow, runDaily } from '@/lib/autoflow/run';
import { DEFAULT_SCHEDULES } from '@/lib/pay-schedule';
import { sendDirectMessage } from '@/lib/mattermost-dm';
import { prisma } from '@/lib/db';

const db = prisma as any;
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const at = (d: string) => new Date(`${d}T01:00:00Z`); // 10:00 JST
const person = (id: string, over = {}) => ({ id, email: `${id}@example.com`, name: id, role: 'user', worker_type: 'employee', locked_at: null, ...over });
const member = (user_id: string, unit_id: string, permissions: string[] = [], level = 0) => ({ user_id, unit_id, position: { level, permissions } });
const by = (name: string) => ({ name, worker_type: 'employee' });
const claim = (over = {}) => ({ user_id: 'sato', unit_id: 'sales', escalated_unit_id: null, title: 'タクシー代', amount: 1200, expense_date: day('2026-10-10'), created_at: at('2026-10-12'), user: by('佐藤'), ...over });
const ids = (rs: { id: string }[]) => rs.map(r => r.id).sort();

let people: ReturnType<typeof person>[];
beforeEach(() => {
  vi.clearAllMocks();
  store.clear();
  people = [person('adm', { role: 'admin' }), person('boss'), person('other'), person('sato')];
  db.users.findMany.mockImplementation(async (a: any) => people.filter(p =>
    (a?.where?.locked_at === undefined || p.locked_at === null) && (!a?.where?.worker_type || p.worker_type === a.where.worker_type) && (!a?.where?.role || p.role === a.where.role) && (!a?.where?.id?.in || a.where.id.in.includes(p.id))));
  db.org_units.findMany.mockResolvedValue([{ id: 'hq', parent_id: null }, { id: 'sales', parent_id: 'hq' }, { id: 'dev', parent_id: null }]);
  db.org_memberships.findMany.mockResolvedValue([member('sato', 'sales'), member('sato', 'dev'), member('boss', 'sales', ['approve_requests'], 5), member('other', 'dev', ['approve_requests'], 5)]);
  db.org_unit_designations.findMany.mockResolvedValue([]);
  db.expense_claims.findMany.mockResolvedValue([claim()]);
  db.business_trips.findMany.mockResolvedValue([]);
  db.payment_requests.findMany.mockResolvedValue([]);
  db.autoflow_notices.findMany.mockResolvedValue([]);
  db.autoflow_notices.create.mockResolvedValue({ id: 'n1' });
  db.autoflow_notices.update.mockResolvedValue({});
  db.autoflow_runs.create.mockResolvedValue({});
  db.autoflow_runs.update.mockResolvedValue({});
  db.recurring_payment_plans.findMany.mockResolvedValue([]);
  db.recurring_payment_plans.count.mockResolvedValue(0);
});

describe('承認待ちの申請と、承認できる人', () => {
  it('経費は、管理者と、選んだ部門の承認者。ほかの部門の承認者と本人は入らない', async () => {
    const [a] = await loadPendingApprovals(DEFAULT_SCHEDULES);
    expect(a).toMatchObject({ kind: 'expense', who: '佐藤', title: 'タクシー代', amount: 1200, deadline: '2026-11-05' });
    expect(ids(a.approvers)).toEqual(['adm', 'boss']);
  });

  it('承認待ちの申請だけを読む', async () => {
    await loadPendingApprovals(DEFAULT_SCHEDULES);
    for (const m of ['expense_claims', 'business_trips', 'payment_requests']) expect(db[m].findMany.mock.calls[0][0].where, m).toEqual({ status: 'pending' });
  });

  it('予算を超えて上位承認になった経費は、その予算を決められる人と管理者だけ', async () => {
    db.org_memberships.findMany.mockResolvedValue([member('sato', 'sales'), member('boss', 'sales', ['approve_requests'], 5), member('other', 'hq', ['set_budget'], 9)]);
    db.expense_claims.findMany.mockResolvedValue([claim({ escalated_unit_id: 'sales' })]);
    expect(ids((await loadPendingApprovals(DEFAULT_SCHEDULES))[0].approvers)).toEqual(['adm', 'other']);
  });

  it('出張は出発日が締切。振込申請は振込予定日が締切で、管理者だけ', async () => {
    db.expense_claims.findMany.mockResolvedValue([]);
    db.business_trips.findMany.mockResolvedValue([{ user_id: 'sato', unit_id: 'dev', destination: '大阪', start_date: day('2026-11-20'), created_at: at('2026-11-01'), user: by('佐藤') }]);
    db.payment_requests.findMany.mockResolvedValue([{ user_id: 'sato', title: '印刷代', amount: 50000, due_date: day('2026-11-30'), created_at: at('2026-11-02'), user: by('佐藤') }]);
    const [trip, payment] = await loadPendingApprovals(DEFAULT_SCHEDULES);
    expect(trip).toMatchObject({ kind: 'trip', title: '大阪', amount: null, deadline: '2026-11-20' });
    expect(ids(trip.approvers)).toEqual(['adm', 'other']);
    expect(payment).toMatchObject({ kind: 'payment', title: '印刷代', amount: 50000, deadline: '2026-11-25' });
    expect(ids(payment.approvers)).toEqual(['adm']);
  });

  it('ロックされた人には送らない', async () => {
    people = people.map(p => (p.id === 'boss' ? { ...p, locked_at: new Date() as any } : p));
    expect(ids((await loadPendingApprovals(DEFAULT_SCHEDULES))[0].approvers)).toEqual(['adm']);
  });

  it('管理者の申請は、ほかに承認できる人がいればその人だけ。ただ1人の管理者で誰もいなければ本人', async () => {
    db.expense_claims.findMany.mockResolvedValue([]);
    db.payment_requests.findMany.mockResolvedValue([{ user_id: 'adm', title: '家賃', amount: 100000, due_date: day('2026-11-30'), created_at: at('2026-11-02'), user: by('管理者') }]);
    expect(ids((await loadPendingApprovals(DEFAULT_SCHEDULES))[0].approvers)).toEqual(['adm']);
    people.push(person('adm2', { role: 'admin' }));
    expect(ids((await loadPendingApprovals(DEFAULT_SCHEDULES))[0].approvers)).toEqual(['adm2']);
  });
});

describe('承認待ちの催促の実行', () => {
  const save = (times: number) => store.set('AUTOFLOW_CONFIG', JSON.stringify({ approval: { enabled: true, days_before: 7, times } }));
  const sentOn = async (d: string) => { (sendDirectMessage as any).mockClear(); await runAutoflow({ now: at(d) }); return (sendDirectMessage as any).mock.calls.map((c: any[]) => c[0]).sort(); };

  it('保存した回数のとおりに送る（7日前から3回 = 7日前・4日前・当日）', async () => {
    save(3);
    for (const d of ['2026-10-29', '2026-11-01', '2026-11-05']) expect(await sentOn(d), d).toEqual(['adm', 'boss']);
    for (const d of ['2026-10-28', '2026-10-30', '2026-11-04', '2026-11-06']) expect(await sentOn(d), d).toEqual([]);
  });

  it('1人1日1通の記録を先に作ってから送る', async () => {
    save(1);
    await runAutoflow({ now: at('2026-10-29') });
    expect(db.autoflow_notices.create.mock.calls.map((c: any[]) => c[0].data)).toEqual(expect.arrayContaining([
      expect.objectContaining({ rule: 'approval', stage: 'remind', subject_key: 'approval:2026-10-29', user_id: 'boss' }),
    ]));
    expect(sendDirectMessage).toHaveBeenCalledWith('boss', 'boss@example.com', expect.stringContaining('承認待ちの申請が1件あります'), 'approval_reminder');
  });

  it('この流れだけ ON でも、毎日の実行が動く', async () => {
    save(1);
    expect(await runDaily(at('2026-10-29'))).toMatchObject({ planned: 2, sent: 2 });
  });

  it('OFF なら、出張も振込申請も読まない', async () => {
    store.set('AUTOFLOW_CONFIG', JSON.stringify({ approval: { enabled: false }, expense: { enabled: true, days_before: 3 } }));
    await runAutoflow({ now: at('2026-10-29') });
    expect(db.business_trips.findMany).not.toHaveBeenCalled();
  });
});
