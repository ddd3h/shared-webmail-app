// 承認待ちの経費・出張・振込申請を、承認の締切日と「承認できる人」つきで読む（オートフローの「承認待ちの催促」用）。
// 送る相手は、申請が届いたときの DM と同じ: 管理者と、部門の承認者（予算を超えて上位承認になった経費は、その予算を決められる人）。
// 振込申請は管理者だけ。申請した本人には送らない（承認できる人がほかにいない、ただ1人の管理者を除く）。
import { prisma } from '@/lib/db';
import { approverIdsFor, loadReviewCtx } from '@/lib/org-server';
import type { PaySchedule } from '@/lib/pay-schedule';
import { jstDateString, type WorkerType } from '@/lib/work';
import { expenseApprovalDeadline, paymentApprovalDeadline, tripApprovalDeadline } from './approval-days';
import type { PendingApproval, Recipient } from './plan';

const dayOf = (d: Date) => d.toISOString().slice(0, 10); // a @db.Date is stored as UTC midnight
const applicant = { select: { name: true, worker_type: true } } as const;

export async function loadPendingApprovals(schedules: Record<WorkerType, PaySchedule>): Promise<PendingApproval[]> {
  const where = { status: 'pending' } as const;
  const orderBy = { created_at: 'asc' } as const;
  const [claims, trips, payments] = await Promise.all([
    prisma.expense_claims.findMany({ where, orderBy, select: { user_id: true, unit_id: true, escalated_unit_id: true, title: true, amount: true, expense_date: true, created_at: true, user: applicant } }),
    prisma.business_trips.findMany({ where, orderBy, select: { user_id: true, unit_id: true, destination: true, start_date: true, created_at: true, user: applicant } }),
    prisma.payment_requests.findMany({ where, orderBy, select: { user_id: true, title: true, amount: true, due_date: true, created_at: true, user: applicant } }),
  ]);
  if (claims.length + trips.length + payments.length === 0) return [];

  const [ctx, people] = await Promise.all([
    loadReviewCtx(),
    prisma.users.findMany({ where: { locked_at: null }, select: { id: true, email: true, role: true } }),
  ]);
  const admins = people.filter(p => p.role === 'admin');
  /** 管理者と `heads`。ほかに誰もいなければ、本人がただ1人の管理者のときだけ本人。 */
  const reviewers = (userId: string, heads: Set<string>): Recipient[] => {
    const others = people.filter(p => p.id !== userId && (p.role === 'admin' || heads.has(p.id)));
    return (others.length > 0 ? others : admins.filter(a => a.id === userId)).map(p => ({ id: p.id, email: p.email }));
  };
  const nobody = new Set<string>();

  return [
    ...claims.map((c): PendingApproval => ({
      kind: 'expense', who: c.user.name, title: c.title, amount: c.amount,
      deadline: expenseApprovalDeadline(dayOf(c.expense_date), jstDateString(c.created_at), schedules[c.user.worker_type]),
      approvers: reviewers(c.user_id, approverIdsFor(ctx, c.user_id, c.unit_id, c.escalated_unit_id)),
    })),
    ...trips.map((t): PendingApproval => ({
      kind: 'trip', who: t.user.name, title: t.destination, amount: null,
      deadline: tripApprovalDeadline(dayOf(t.start_date), jstDateString(t.created_at), schedules[t.user.worker_type]),
      approvers: reviewers(t.user_id, approverIdsFor(ctx, t.user_id, t.unit_id)),
    })),
    ...payments.map((p): PendingApproval => ({
      kind: 'payment', who: p.user.name, title: p.title, amount: p.amount,
      deadline: paymentApprovalDeadline(dayOf(p.due_date), jstDateString(p.created_at)),
      approvers: reviewers(p.user_id, nobody),
    })),
  ];
}
