import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/db', () => ({
  prisma: {
    expense_claims: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(async () => ({ id: 'new', amount: 480 })), update: vi.fn(), updateMany: vi.fn() },
    users: { count: vi.fn() },
    $transaction: vi.fn(async (run: any) => run((await import('@/lib/db')).prisma)),
  },
}));
// the budget check itself: tests/unit/budget.test.ts and e2e/unit-budgets.spec.ts. Here: what sending a claim does with its answer
vi.mock('@/lib/budget-server', () => ({ checkBudget: vi.fn(async () => ({ action: null, over: [], escalated_unit_id: null })) }));
vi.mock('@/lib/auth', () => ({ getSession: vi.fn(async () => ({ userId: 'u1' })), requireAuth: vi.fn() }));
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn() }));
vi.mock('@/lib/work-notify', () => ({
  notifyExpenseSubmitted: vi.fn(), notifyExpenseReviewed: vi.fn(), notifyExpenseReimbursed: vi.fn(),
  notifyWorkReportSubmitted: vi.fn(), notifyPayslip: vi.fn(), notifyAttendanceEdited: vi.fn(), notifyExpenseAddedToPayslip: vi.fn(),
}));
vi.mock('@/lib/attachment-storage', () => ({ saveUploadedFiles: vi.fn(async () => []), deleteStoredFiles: vi.fn() }));
vi.mock('@/lib/trip-server', () => ({ checkTripLink: vi.fn() }));
vi.mock('@/lib/pay-schedule-server', () => ({ loadSchedules: vi.fn(async () => ({ schedules: {}, custom: new Set() })), planOf: vi.fn(() => ({ period: '2026-10', closing_date: '2026-10-31', deadline: '2026-11-05', pay_date: '2026-11-25', late: false })) }));
vi.mock('@/lib/work-auth', () => ({ getActor: vi.fn(), isAdmin: (a: any) => a.role === 'admin', isFinance: (a: any) => a.role === 'admin' || !!a.is_accounting }));
vi.mock('@/lib/org-server', () => ({
  canReviewRequest: vi.fn(async (a: any) => a.role === 'admin'),
  // the 部署 of a claim: the one named, else none (these tests are not about 部署)
  resolveUnit: vi.fn(async (_userId: string, requested?: string | null) => ({ ok: true, unit_id: requested ?? null })),
}));

import { prisma } from '@/lib/db';
import { getActor } from '@/lib/work-auth';
import { canReviewRequest } from '@/lib/org-server';
import { checkTripLink } from '@/lib/trip-server';
import { checkBudget } from '@/lib/budget-server';
import { deleteStoredFiles, saveUploadedFiles } from '@/lib/attachment-storage';
import { GET as list, POST as send } from '@/app/api/expenses/route';
import { PATCH as edit } from '@/app/api/expenses/[id]/route';
import { POST as review } from '@/app/api/expenses/[id]/review/route';
import { POST as reimburse } from '@/app/api/expenses/reimburse/route';
import { notifyExpenseReviewed, notifyExpenseReimbursed, notifyExpenseSubmitted } from '@/lib/work-notify';

const actor = (role = 'user') => ({ id: 'u1', name: '田中', role, worker_type: 'employee' });
const json = (body: object) => new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as any;
const ctx = { params: Promise.resolve({ id: 'c1' }) };
const claim = (o: object = {}) => ({ id: 'c1', user_id: 'u2', status: 'pending', payment_method: 'personal', amount: 1200, expense_date: new Date(), created_at: new Date(), payslip_id: null, batch_id: null, user: { worker_type: 'employee' }, ...o });
const oldDate = new Date('2020-05-10T00:00:00Z');

beforeEach(() => vi.resetAllMocks());

describe('一覧', () => {
  it('一般ユーザーは全員分(scope=all)を見られない', async () => {
    (getActor as any).mockResolvedValue(actor());
    expect((await list(new Request('http://x/api/expenses?scope=all') as any)).status).toBe(403);
  });
  it('一般ユーザーの一覧は自分の申請に限定される', async () => {
    (getActor as any).mockResolvedValue(actor());
    (prisma.expense_claims.findMany as any).mockResolvedValue([]);
    await list(new Request('http://x/api/expenses?userId=u9') as any);
    for (const c of (prisma.expense_claims.findMany as any).mock.calls) expect(c[0].where.user_id).toBe('u1');
  });
});

describe('編集', () => {
  const body = { expense_date: '2026-10-20', category: '交通費', title: '電車代', amount: 480, payment_method: 'personal' };
  const patch = () => edit(new Request('http://x', { method: 'PATCH', body: JSON.stringify(body) }) as any, ctx);
  it('他人の申請は編集できない', async () => {
    (prisma.expense_claims.findUnique as any).mockResolvedValue(claim({ user_id: 'u2' }));
    expect((await patch()).status).toBe(403);
  });
  it('締め日を過ぎた承認済みは編集できない', async () => {
    (prisma.expense_claims.findUnique as any).mockResolvedValue(claim({ user_id: 'u1', status: 'approved', expense_date: oldDate }));
    expect((await patch()).status).toBe(409);
    expect(prisma.expense_claims.update).not.toHaveBeenCalled();
  });
  it('承認済みでも締め日を過ぎていなければ編集でき、承認待ちに戻って再承認になる', async () => {
    (prisma.expense_claims.findUnique as any).mockResolvedValue(claim({
      user_id: 'u1', status: 'approved', reviewed_by_id: 'admin', reviewed_at: new Date(), review_comment: 'OK',
    }));
    expect((await patch()).status).toBe(200);
    expect((prisma.expense_claims.update as any).mock.calls[0][0].data).toMatchObject({
      status: 'pending', reviewed_by_id: null, reviewed_at: null, review_comment: null,
    });
    expect(notifyExpenseSubmitted).toHaveBeenCalledWith('c1', true);
  });
  it('給与明細に合算済み・全銀データ入りの承認済みは締め日前でも編集できない', async () => {
    for (const extra of [{ payslip_id: 'p1' }, { batch_id: 'b1' }]) {
      (prisma.expense_claims.findUnique as any).mockResolvedValue(claim({ user_id: 'u1', status: 'approved', ...extra }));
      expect((await patch()).status).toBe(409);
    }
    expect(prisma.expense_claims.update).not.toHaveBeenCalled();
  });
  it('却下された申請を編集すると承認待ちに戻る', async () => {
    (prisma.expense_claims.findUnique as any).mockResolvedValue(claim({ user_id: 'u1', status: 'rejected' }));
    expect((await patch()).status).toBe(200);
    expect((prisma.expense_claims.update as any).mock.calls[0][0].data).toMatchObject({ status: 'pending', reviewed_by_id: null, review_comment: null });
    expect(notifyExpenseSubmitted).toHaveBeenCalledWith('c1', true);
  });
  it('他人の出張や未承認の出張には紐付けられない', async () => {
    (prisma.expense_claims.findUnique as any).mockResolvedValue(claim({ user_id: 'u1' }));
    (checkTripLink as any).mockResolvedValue(false);
    const res = await edit(new Request('http://x', { method: 'PATCH', body: JSON.stringify({ ...body, trip_id: 't9' }) }) as any, ctx);
    expect(res.status).toBe(400);
    expect(prisma.expense_claims.update).not.toHaveBeenCalled();
  });
  it('承認済みの自分の出張には紐付けられる。nullで外せる', async () => {
    (prisma.expense_claims.findUnique as any).mockResolvedValue(claim({ user_id: 'u1' }));
    (checkTripLink as any).mockResolvedValue(true);
    await edit(new Request('http://x', { method: 'PATCH', body: JSON.stringify({ ...body, trip_id: 't1' }) }) as any, ctx);
    expect((prisma.expense_claims.update as any).mock.calls[0][0].data.trip_id).toBe('t1');
    await edit(new Request('http://x', { method: 'PATCH', body: JSON.stringify({ ...body, trip_id: null }) }) as any, ctx);
    expect((prisma.expense_claims.update as any).mock.calls[1][0].data.trip_id).toBeNull();
  });
  it('trip_idを送らなければ紐付けは変わらない', async () => {
    (prisma.expense_claims.findUnique as any).mockResolvedValue(claim({ user_id: 'u1' }));
    await edit(new Request('http://x', { method: 'PATCH', body: JSON.stringify(body) }) as any, ctx);
    expect((prisma.expense_claims.update as any).mock.calls[0][0].data).not.toHaveProperty('trip_id');
  });
  it('存在しない区分は400', async () => {
    (prisma.expense_claims.findUnique as any).mockResolvedValue(claim({ user_id: 'u1' }));
    const res = await edit(new Request('http://x', { method: 'PATCH', body: JSON.stringify({ ...body, category: '遊興費' }) }) as any, ctx);
    expect(res.status).toBe(400);
  });
});

describe('予算', () => {
  const over = [{ budget_id: 'b1', unit_id: 'sales', unit_name: '営業部', start_date: '2026-10-01', end_date: '2026-10-31', over_by: 80, action: 'reject' }];
  const post = () => {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ expense_date: '2026-10-20', category: '交通費', title: '電車代', amount: '480', payment_method: 'personal', unit_id: 'sales' })) fd.append(k, v);
    fd.append('file', new File(['x'], 'r.pdf', { type: 'application/pdf' }));
    return send({ formData: async () => fd } as any);
  };
  beforeEach(() => { (getActor as any).mockResolvedValue(actor()); (saveUploadedFiles as any).mockResolvedValue([{ storage_key: 'k1', filename: 'r.pdf', content_type: 'application/pdf', size: 1 }]); });

  it('拒否のときは申請を作らず、保存した領収書を消し、超える額を返す（予算の番号や総額は返さない）', async () => {
    (checkBudget as any).mockResolvedValue({ action: 'reject', over, escalated_unit_id: null });
    const res = await post();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'budget_exceeded', budget: { action: 'reject', over: [{ unit_name: '営業部', start_date: '2026-10-01', end_date: '2026-10-31', over_by: 80, action: 'reject' }] } });
    expect(prisma.expense_claims.create).not.toHaveBeenCalled();
    expect(deleteStoredFiles).toHaveBeenCalledWith(['k1']);
    expect(notifyExpenseSubmitted).not.toHaveBeenCalled();
  });
  it('上位承認のときは申請でき、控えと、どの部署の上が承認するかを申請に残す', async () => {
    (checkBudget as any).mockResolvedValue({ action: 'escalate', over: [{ ...over[0], action: 'escalate' }], escalated_unit_id: 'sales' });
    const res = await post();
    expect(res.status).toBe(201);
    expect((await res.json()).budget).toMatchObject({ action: 'escalate', over: [{ over_by: 80 }] });
    expect((prisma.expense_claims.create as any).mock.calls[0][0].data).toMatchObject({ escalated_unit_id: 'sales', budget_over: [{ budget_id: 'b1', over_by: 80 }] });
    expect(checkBudget).toHaveBeenCalledWith(expect.anything(), { unit_id: 'sales', expense_date: '2026-10-20', amount: 480, executive: false }, { lock: true });
  });
  it('超えないときは、予算のことは何も返さない', async () => {
    const res = await post();
    expect(await res.json()).toEqual({ id: 'new' });
  });
  it('変更が拒否されたら、申請は元のまま', async () => {
    (prisma.expense_claims.findUnique as any).mockResolvedValue({ ...claim({ user_id: 'u1' }), user: { worker_type: 'employee' } });
    (checkBudget as any).mockResolvedValue({ action: 'reject', over, escalated_unit_id: null });
    const body = { expense_date: '2026-10-20', category: '交通費', title: '電車代', amount: 9000, payment_method: 'personal' };
    const res = await edit(new Request('http://x', { method: 'PATCH', body: JSON.stringify(body) }) as any, ctx);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('budget_exceeded');
    expect(prisma.expense_claims.update).not.toHaveBeenCalled();
  });
});

describe('承認', () => {
  it('管理者でも、申請者の部署長でもない人は承認できない', async () => {
    (getActor as any).mockResolvedValue(actor());
    (prisma.expense_claims.findUnique as any).mockResolvedValue({ id: 'c1', user_id: 'u2', status: 'pending', amount: 1000 });
    (canReviewRequest as any).mockResolvedValue(false);
    expect((await review(json({ action: 'approve' }), ctx)).status).toBe(403);
    expect(prisma.expense_claims.updateMany).not.toHaveBeenCalled();
    expect(notifyExpenseReviewed).not.toHaveBeenCalled();
  });
  it('申請者の部署長（権限あり）は、管理者でなくても承認できる', async () => {
    (getActor as any).mockResolvedValue(actor());
    (prisma.expense_claims.findUnique as any).mockResolvedValue({ id: 'c1', user_id: 'u2', status: 'pending', amount: 1000 });
    (prisma.expense_claims.updateMany as any).mockResolvedValue({ count: 1 });
    (canReviewRequest as any).mockResolvedValue(true);
    expect((await review(json({ action: 'approve' }), ctx)).status).toBe(200);
    expect(canReviewRequest).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }), expect.objectContaining({ user_id: 'u2' }));
    expect(notifyExpenseReviewed).toHaveBeenCalledWith('c1', 'approve');
  });
  it('却下にはコメントが必要', async () => {
    (getActor as any).mockResolvedValue(actor('admin'));
    expect((await review(json({ action: 'reject' }), ctx)).status).toBe(400);
  });
  it('承認待ちでなければ409', async () => {
    (getActor as any).mockResolvedValue(actor('admin'));
    (prisma.expense_claims.findUnique as any).mockResolvedValue(claim({ status: 'approved' }));
    expect((await review(json({ action: 'approve' }), ctx)).status).toBe(409);
  });
  it('管理者が複数いるとき自分の申請は承認できない', async () => {
    (getActor as any).mockResolvedValue(actor('admin'));
    (prisma.expense_claims.findUnique as any).mockResolvedValue(claim({ user_id: 'u1' }));
    (prisma.users.count as any).mockResolvedValue(2);
    expect((await review(json({ action: 'approve' }), ctx)).status).toBe(403);
    expect(prisma.expense_claims.updateMany).not.toHaveBeenCalled();
  });
  it('管理者が1人だけなら自分の申請も承認できる', async () => {
    (getActor as any).mockResolvedValue(actor('admin'));
    (prisma.expense_claims.findUnique as any).mockResolvedValue(claim({ user_id: 'u1' }));
    (prisma.users.count as any).mockResolvedValue(1);
    (prisma.expense_claims.updateMany as any).mockResolvedValue({ count: 1 });
    expect((await review(json({ action: 'approve' }), ctx)).status).toBe(200);
  });
  it('他人の申請を承認できる', async () => {
    (getActor as any).mockResolvedValue(actor('admin'));
    (prisma.expense_claims.findUnique as any).mockResolvedValue(claim());
    (prisma.users.count as any).mockResolvedValue(2);
    (prisma.expense_claims.updateMany as any).mockResolvedValue({ count: 1 });
    expect((await review(json({ action: 'approve' }), ctx)).status).toBe(200);
    expect((prisma.expense_claims.updateMany as any).mock.calls[0][0].data.status).toBe('approved');
    expect(notifyExpenseReviewed).toHaveBeenCalledWith('c1', 'approve');
  });
});

describe('立替金の返金', () => {
  it('管理者以外は返金処理できない', async () => {
    (getActor as any).mockResolvedValue(actor());
    expect((await reimburse(json({ ids: ['c1'] }))).status).toBe(403);
  });
  it('承認済みの立替だけを返金済にし、それ以外はスキップとして返す', async () => {
    (getActor as any).mockResolvedValue(actor('admin'));
    (prisma.expense_claims.findMany as any).mockResolvedValue([{ id: 'c1', user_id: 'u2', amount: 1200 }]);
    (prisma.expense_claims.updateMany as any).mockResolvedValue({ count: 1 });
    const res = await reimburse(json({ ids: ['c1', 'c2'], paid_date: '2026-10-25' }));
    expect(await res.json()).toEqual({ reimbursed: 1, attached: 0, skipped: 1 });
    expect((prisma.expense_claims.findMany as any).mock.calls[0][0].where).toMatchObject({ status: 'approved', payment_method: 'personal', payslip_id: null });
    expect((prisma.expense_claims.updateMany as any).mock.calls[0][0].data).toMatchObject({ status: 'paid', reimbursed_by_id: 'u1' });
    expect(notifyExpenseReimbursed).toHaveBeenCalledWith(['c1'], '2026-10-25', undefined);
  });
  it('ids が空なら400', async () => {
    (getActor as any).mockResolvedValue(actor('admin'));
    expect((await reimburse(json({ ids: [] }))).status).toBe(400);
  });
});
