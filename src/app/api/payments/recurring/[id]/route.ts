import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor } from '@/lib/work-auth';
import { logAudit } from '@/lib/audit';
import { recurringPeriodsOverlap } from '@/lib/recurring-payment';
import { recurringPaymentPlanSchema } from '@/lib/recurring-payment-input';

// PUT /api/payments/recurring/:id - change your own plan. Requests already made keep their amount.
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  const before = await prisma.recurring_payment_plans.findUnique({ where: { id } });
  if (!before) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  if (before.user_id !== actor.id) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const parsed = recurringPaymentPlanSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  const d = parsed.data;
  const vendor = await prisma.payment_vendors.findUnique({ where: { id: d.vendor_id }, select: { is_active: true } });
  if (!vendor || !vendor.is_active) return NextResponse.json({ error: 'invalid_vendor' }, { status: 400 });
  const active = d.active ?? before.active;
  if (active) {
    const others = await prisma.recurring_payment_plans.findMany({
      where: { user_id: actor.id, vendor_id: d.vendor_id, title: d.title, active: true, NOT: { id } },
    });
    if (others.some(o => recurringPeriodsOverlap(o, { starts_month: d.starts_month, ends_month: d.ends_month ?? null }))) {
      return NextResponse.json({ error: 'overlap' }, { status: 409 });
    }
  }
  await prisma.recurring_payment_plans.update({
    where: { id },
    data: {
      vendor_id: d.vendor_id, title: d.title, amount: d.amount, deduction_amount: d.deduction_amount,
      fee: d.fee, fee_bearer: d.fee_bearer, description: d.description || null, due_day: d.due_day,
      starts_month: d.starts_month, ends_month: d.ends_month ?? null, active,
    },
  });
  await logAudit({
    actorUserId: actor.id, actionType: 'recurring_payment_plan_update', targetType: 'recurring_payment_plan', targetId: id,
    metadata: {
      before: { vendor_id: before.vendor_id, title: before.title, amount: before.amount, due_day: before.due_day, starts_month: before.starts_month, ends_month: before.ends_month, active: before.active },
      after: { vendor_id: d.vendor_id, title: d.title, amount: d.amount, due_day: d.due_day, starts_month: d.starts_month, ends_month: d.ends_month ?? null, active },
    },
  });
  return NextResponse.json({ ok: true });
}

// DELETE /api/payments/recurring/:id - stop and remove your own plan. Requests already made are left as they are.
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  const plan = await prisma.recurring_payment_plans.findUnique({ where: { id } });
  if (!plan) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  if (plan.user_id !== actor.id) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  await prisma.recurring_payment_plans.delete({ where: { id } });
  await logAudit({
    actorUserId: actor.id, actionType: 'recurring_payment_plan_delete', targetType: 'recurring_payment_plan', targetId: id,
    metadata: { vendor_id: plan.vendor_id, title: plan.title, amount: plan.amount, due_day: plan.due_day },
  });
  return NextResponse.json({ ok: true });
}
