import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor } from '@/lib/work-auth';
import { logAudit } from '@/lib/audit';
import { serializeVendor } from '@/lib/payment-server';
import { nextPlanDueDate, recurringAutoKey, recurringCreateDate, recurringPeriodsOverlap } from '@/lib/recurring-payment';
import { recurringPaymentPlanSchema } from '@/lib/recurring-payment-input';
import { jstDateString } from '@/lib/work';

// GET /api/payments/recurring - your own monthly transfer-request plans
export async function GET() {
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  const plans = await prisma.recurring_payment_plans.findMany({
    where: { user_id: actor.id }, include: { vendor: true }, orderBy: [{ active: 'desc' }, { created_at: 'asc' }],
  });
  const today = jstDateString(new Date());
  return NextResponse.json({
    items: await Promise.all(plans.map(async p => {
      const next = p.active ? nextPlanDueDate(today, p) : null;
      // 次回の分がもう作ってあるか（作成済み・承認待ちなど）。取り下げた月は印が残るので、ここには出ない
      const made = next ? await prisma.payment_requests.findUnique({
        where: { auto_key: recurringAutoKey(p.id, next.slice(0, 7)) }, select: { status: true },
      }) : null;
      return {
        id: p.id, vendor: await serializeVendor(p.vendor, false), title: p.title, amount: p.amount,
        deduction_amount: p.deduction_amount, fee: p.fee, fee_bearer: p.fee_bearer, description: p.description,
        due_day: p.due_day, starts_month: p.starts_month, ends_month: p.ends_month, active: p.active,
        next_due_date: next, next_create_date: next ? recurringCreateDate(next) : null, next_status: made?.status ?? null,
      };
    })),
  });
}

// POST /api/payments/recurring - register a monthly transfer request (the signed-in person's own)
export async function POST(req: NextRequest) {
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  const parsed = recurringPaymentPlanSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  const d = parsed.data;
  const vendor = await prisma.payment_vendors.findUnique({ where: { id: d.vendor_id }, select: { is_active: true } });
  if (!vendor || !vendor.is_active) return NextResponse.json({ error: 'invalid_vendor' }, { status: 400 });
  // 同じ取引先・同じ件名で期間が重なる登録は、同じ月に二重に払うことになる
  const others = await prisma.recurring_payment_plans.findMany({ where: { user_id: actor.id, vendor_id: d.vendor_id, title: d.title, active: true } });
  if ((d.active ?? true) && others.some(o => recurringPeriodsOverlap(o, { starts_month: d.starts_month, ends_month: d.ends_month ?? null }))) {
    return NextResponse.json({ error: 'overlap' }, { status: 409 });
  }
  const plan = await prisma.recurring_payment_plans.create({
    data: {
      user_id: actor.id, vendor_id: d.vendor_id, title: d.title, amount: d.amount, deduction_amount: d.deduction_amount,
      fee: d.fee, fee_bearer: d.fee_bearer, description: d.description || null, due_day: d.due_day,
      starts_month: d.starts_month, ends_month: d.ends_month ?? null, active: d.active ?? true, created_by_id: actor.id,
    },
  });
  await logAudit({
    actorUserId: actor.id, actionType: 'recurring_payment_plan_create', targetType: 'recurring_payment_plan', targetId: plan.id,
    metadata: { vendor_id: d.vendor_id, title: d.title, amount: d.amount, due_day: d.due_day, starts_month: d.starts_month, ends_month: d.ends_month ?? null },
  });
  return NextResponse.json({ ok: true, id: plan.id }, { status: 201 });
}
