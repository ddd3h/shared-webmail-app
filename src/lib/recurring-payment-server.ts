// 定期の振込申請から、毎月の「承認待ち」の振込申請を1件だけ作る。
// 同じ月の二度作成は payment_requests.auto_key (unique) と autoflow_notices の印の両方で止める。
// 作ったあとに申請者が取り下げても、その月は作り直さない（印は残す）。
import { prisma } from '@/lib/db';
import { toDbDate } from '@/lib/work';
import { RECURRING_CLAIM, isRecurringPlanDue, recurringAutoKey, recurringDueDate } from '@/lib/recurring-payment';
import { notifyPaymentSubmitted } from '@/lib/work-notify';

export type RecurringResult = {
  plan_id: string; user_id: string; user_name: string; vendor_name: string;
  title: string; amount: number; due_date: string; month: string;
  // new: 作る／exists: 作成済み／conflict: 同じ内容の申請がすでにある／skipped: 作ったあとに取り下げられた
  status: 'new' | 'exists' | 'conflict' | 'skipped';
};

const isUnique = (e: unknown) => (e as { code?: string })?.code === 'P2002';

/** 毎日の実行を動かす必要があるか（オートフローの設定がすべて OFF でも、定期登録があれば動かす）。 */
export async function hasActiveRecurringPaymentPlans(): Promise<boolean> {
  const n = await prisma.recurring_payment_plans.count({ where: { active: true, user: { locked_at: null }, vendor: { is_active: true } } });
  return n > 0;
}

/**
 * 今日つくる分の定期の振込申請を作る。`dry` なら作らずに、作るはずのものだけ返す。
 * 支払期日がまだ先でも、作成の期間（25日前）を過ぎていれば作る（遅れた分を取り戻す）。
 */
export async function generateRecurringPaymentRequests(opts: { today: string; dry?: boolean }): Promise<RecurringResult[]> {
  const plans = await prisma.recurring_payment_plans.findMany({
    where: { active: true, user: { locked_at: null }, vendor: { is_active: true } },
    include: { user: { select: { id: true, name: true } }, vendor: { select: { id: true, name: true } } },
    orderBy: { created_at: 'asc' },
  });
  const out: RecurringResult[] = [];
  for (const plan of plans) {
    const due = recurringDueDate(opts.today, plan.due_day);
    if (!due) continue;
    const month = due.slice(0, 7);
    if (!isRecurringPlanDue(plan, month)) continue;
    const key = recurringAutoKey(plan.id, month);
    const row = {
      plan_id: plan.id, user_id: plan.user_id, user_name: plan.user.name, vendor_name: plan.vendor.name,
      title: plan.title, amount: plan.amount, due_date: due, month,
    };

    const existing = await prisma.payment_requests.findUnique({ where: { auto_key: key }, select: { id: true } });
    if (existing) { out.push({ ...row, status: 'exists' }); continue; }

    // 同じ月・同じ取引先・同じ件名で、本人が手で申請している（二重に作らない）
    const manual = await prisma.payment_requests.findFirst({
      where: {
        user_id: plan.user_id, vendor_id: plan.vendor_id, title: plan.title, due_date: toDbDate(due),
        recurring_plan_id: null, status: { not: 'rejected' },
      },
      select: { id: true },
    });
    if (manual) { out.push({ ...row, status: 'conflict' }); continue; }

    if (opts.dry) { out.push({ ...row, status: 'new' }); continue; }

    // 先に印を取る（同時に2つの実行が来ても、作るのは1つ）。作れなかったら印を戻す。
    let claimId: string | null = null;
    const claimed = await prisma.autoflow_notices.findFirst({ where: { ...RECURRING_CLAIM, subject_key: key, user_id: plan.user_id }, select: { id: true } });
    if (claimed) {
      out.push({ ...row, status: 'skipped' });
      continue;
    }
    try {
      claimId = (await prisma.autoflow_notices.create({
        data: { ...RECURRING_CLAIM, subject_key: key, user_id: plan.user_id, title: `${plan.title} ${month}分の定期申請`, delivered: true },
      })).id;
    } catch (e) {
      if (!isUnique(e)) throw e;
      out.push({ ...row, status: 'exists' }); // 別の実行が先に作った
      continue;
    }
    try {
      const created = await prisma.payment_requests.create({
        data: {
          user_id: plan.user_id, vendor_id: plan.vendor_id, title: plan.title, amount: plan.amount,
          deduction_amount: plan.deduction_amount, fee: plan.fee, fee_bearer: plan.fee_bearer,
          description: plan.description, due_date: toDbDate(due), auto_key: key, recurring_plan_id: plan.id,
        },
      });
      out.push({ ...row, status: 'new' });
      void notifyPaymentSubmitted(created.id);
    } catch (e) {
      if (claimId) await prisma.autoflow_notices.delete({ where: { id: claimId } }).catch(() => {}); // 作れなかったので、印を戻す
      if (!isUnique(e)) throw e;
      out.push({ ...row, status: 'exists' }); // 別の実行が先に作った
    }
  }
  return out;
}
