import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor } from '@/lib/work-auth';
import { forbidden } from '@/lib/finance-guard';
import { toDbDate } from '@/lib/work';
import { budgetInput, budgetScope, isDuplicatePeriod } from '@/lib/budget-server';

type Ctx = { params: Promise<{ id: string }> };

/** The budget and the person, or the answer to give when they may not change it. */
async function load({ params }: Ctx) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const [actor, row] = await Promise.all([getActor(session.userId), prisma.org_budgets.findUnique({ where: { id } })]);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  const scope = await budgetScope(actor);
  if (!row || !scope.visible.has(row.unit_id)) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  if (!scope.editable.has(row.unit_id)) return forbidden();
  return { actor, row };
}
const was = (r: { unit_id: string; start_date: Date; end_date: Date; amount: number; over_action: string; note: string | null }) =>
  ({ unit_id: r.unit_id, start_date: r.start_date.toISOString().slice(0, 10), end_date: r.end_date.toISOString().slice(0, 10), amount: r.amount, action: r.over_action, note: r.note });

// PUT /api/org/budgets/:id { start_date, end_date, amount, action, note? } - claims already sent keep what was decided for them
export async function PUT(req: NextRequest, ctx: Ctx) {
  const found = await load(ctx);
  if (found instanceof NextResponse) return found;
  const { actor, row } = found;
  const parsed = budgetInput.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  const d = parsed.data;
  try {
    await prisma.org_budgets.update({ where: { id: row.id }, data: { start_date: toDbDate(d.start_date), end_date: toDbDate(d.end_date), amount: d.amount, over_action: d.action, note: d.note || null } });
  } catch (e) {
    if (isDuplicatePeriod(e)) return NextResponse.json({ error: 'duplicate_period' }, { status: 409 });
    throw e;
  }
  await logAudit({ actorUserId: actor.id, actionType: 'org_budget_update', targetType: 'org_budgets', targetId: row.id, metadata: { from: was(row), to: d } });
  return NextResponse.json({ ok: true });
}

// DELETE /api/org/budgets/:id
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const found = await load(ctx);
  if (found instanceof NextResponse) return found;
  const { actor, row } = found;
  await prisma.org_budgets.deleteMany({ where: { id: row.id } });
  await logAudit({ actorUserId: actor.id, actionType: 'org_budget_delete', targetType: 'org_budgets', targetId: row.id, metadata: was(row) });
  return NextResponse.json({ ok: true });
}
