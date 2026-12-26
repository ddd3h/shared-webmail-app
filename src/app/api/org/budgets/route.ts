import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { getSession, requireAuth } from '@/lib/auth';
import { getActor } from '@/lib/work-auth';
import { forbidden } from '@/lib/finance-guard';
import { jstDateString, toDbDate } from '@/lib/work';
import { budgetInput, budgetScope, isDuplicatePeriod, listBudgets } from '@/lib/budget-server';

// GET /api/org/budgets[?ended=1] - the budgets the caller may see, with what is used of them. Running and coming ones, or with ended=1 those that are over.
// `editable`: the 部署 whose budgets they may set (all for admins; below their own for the 役職 with the permission; none for 経理).
export async function GET(req: NextRequest) {
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  const scope = await budgetScope(actor);
  if (scope.visible.size === 0) return forbidden();
  const ended = new URL(req.url).searchParams.get('ended') === '1';
  return NextResponse.json({ items: await listBudgets(scope.visible, jstDateString(new Date()), ended), editable: [...scope.editable], visible: [...scope.visible] });
}

// POST /api/org/budgets { unit_id, start_date, end_date, amount, action, note? } - set a budget for a 部署 below the caller's (any for admins)
export async function POST(req: NextRequest) {
  const session = await getSession();
  requireAuth(session);
  const actor = await getActor(session.userId);
  if (!actor) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  const parsed = budgetInput.safeParse(body);
  const unitId = typeof body?.unit_id === 'string' ? body.unit_id : '';
  if (!parsed.success || !unitId) return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  if (!(await budgetScope(actor)).editable.has(unitId)) return forbidden(); // an unknown 部署 is in nobody's reach either
  const d = parsed.data;
  try {
    const row = await prisma.org_budgets.create({
      data: { unit_id: unitId, start_date: toDbDate(d.start_date), end_date: toDbDate(d.end_date), amount: d.amount, over_action: d.action, note: d.note || null, created_by_id: actor.id },
    });
    await logAudit({ actorUserId: actor.id, actionType: 'org_budget_create', targetType: 'org_budgets', targetId: row.id, metadata: { unit_id: unitId, ...d } });
    return NextResponse.json({ id: row.id }, { status: 201 });
  } catch (e) {
    if (isDuplicatePeriod(e)) return NextResponse.json({ error: 'duplicate_period' }, { status: 409 });
    throw e;
  }
}
