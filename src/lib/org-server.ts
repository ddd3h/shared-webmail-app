// DB side of the organisation: who has which permission, and for whom.
// A person belongs to 部署 with a 役職 in each (org_memberships). The permissions of a 役職 apply inside the 部署 it is held in, and below it.
import { prisma } from '@/lib/db';
import { approverUnitsFor, CAPABILITY_KEYS, scopeFor, withDescendants, type Capability, type Membership, type Unit, isCapability } from '@/lib/org';
import { escalationUnitsFor } from '@/lib/budget';

export type OrgUser = { id: string; role: string };
type Loaded = { units: Unit[]; memberships: Membership[]; capsOf: (userId: string) => Capability[] };

export async function loadUnits(): Promise<Unit[]> {
  return prisma.org_units.findMany({ select: { id: true, parent_id: true } });
}

const toCaps = (permissions: string[] | undefined): Capability[] => (permissions ?? []).filter(isCapability);

type Row = { user_id: string; unit_id: string; position: { level: number; permissions: string[] } | null };
const toMembership = (r: Row): Membership => ({ user_id: r.user_id, unit_id: r.unit_id, level: r.position?.level ?? 0, caps: toCaps(r.position?.permissions) });
const MEMBERSHIP_SELECT = { user_id: true, unit_id: true, position: { select: { level: true, permissions: true } } } as const;

// 人事担当 (the flag) can run evaluations for the whole company, whatever their 役職 or unit
const withHr = (caps: Capability[], isHr: boolean): Capability[] => (isHr && !caps.includes('hr_admin') ? [...caps, 'hr_admin'] : caps);
const union = (ms: Membership[]): Capability[] => [...new Set(ms.flatMap(m => m.caps))];

/** One person's 所属 with what their 役職 allows in each. */
export async function loadMemberships(userId: string): Promise<Membership[]> {
  return (await prisma.org_memberships.findMany({ where: { user_id: userId }, select: MEMBERSHIP_SELECT })).map(toMembership);
}

/** Permissions a person holds anywhere (the union over their 部署). Admins are handled separately: they can do everything. */
export async function capabilitiesOf(userId: string): Promise<Capability[]> {
  const [u, rows] = await Promise.all([
    prisma.users.findUnique({ where: { id: userId }, select: { is_hr: true } }),
    prisma.org_memberships.findMany({ where: { user_id: userId }, select: MEMBERSHIP_SELECT }),
  ]);
  return withHr(union(rows.map(toMembership)), !!u?.is_hr);
}

/** Loads units, everybody's 所属 and permissions once, for code that needs to ask about many people. */
export async function loadOrg(): Promise<Loaded> {
  const [units, users, rows] = await Promise.all([
    loadUnits(),
    prisma.users.findMany({ select: { id: true, role: true, is_hr: true } }),
    prisma.org_memberships.findMany({ select: MEMBERSHIP_SELECT }),
  ]);
  const memberships = rows.map(toMembership);
  const byUser = new Map<string, Membership[]>();
  for (const m of memberships) byUser.set(m.user_id, [...(byUser.get(m.user_id) ?? []), m]);
  const caps = new Map(users.map(u => [u.id, u.role === 'admin' ? CAPABILITY_KEYS : withHr(union(byUser.get(u.id) ?? []), u.is_hr)]));
  return { units, memberships, capsOf: id => caps.get(id) ?? [] };
}

/** True for admins, or for people holding `cap` in some 部署. No scope check: use canReviewUser for per-person questions. */
export async function hasCapability(actor: OrgUser, cap: Capability): Promise<boolean> {
  return actor.role === 'admin' || (await capabilitiesOf(actor.id)).includes(cap);
}

/** Users the actor may act on with `cap`: members of the 部署 where their 役職 grants it (and below). Never includes the actor. */
export async function usersInScope(actor: OrgUser, cap: Capability): Promise<string[]> {
  const [units, mine] = await Promise.all([loadUnits(), prisma.org_memberships.findMany({ where: { user_id: actor.id }, select: MEMBERSHIP_SELECT })]);
  const scope = scopeFor(units, mine.map(toMembership), actor.id, cap);
  if (scope.size === 0) return [];
  const rows = await prisma.org_memberships.findMany({ where: { unit_id: { in: [...scope] }, user_id: { not: actor.id } }, select: { user_id: true }, distinct: ['user_id'] });
  return rows.map(r => r.user_id);
}

/** The 部署 (with everything below them) where the actor's 役職 grants `cap`. Admins are not special-cased: ask isAdmin first. */
export async function unitsInScope(actor: OrgUser, cap: Capability): Promise<Set<string>> {
  const [units, mine] = await Promise.all([loadUnits(), prisma.org_memberships.findMany({ where: { user_id: actor.id }, select: MEMBERSHIP_SELECT })]);
  return scopeFor(units, mine.map(toMembership), actor.id, cap);
}

/** The 部署 a person may claim for: the ones they belong to. */
export async function unitsOf(userId: string): Promise<{ id: string; name: string; position: string | null }[]> {
  const rows = await prisma.org_memberships.findMany({ where: { user_id: userId }, select: { unit: { select: { id: true, name: true, sort: true } }, position: { select: { name: true } } } });
  return rows.sort((a, b) => a.unit.sort - b.unit.sort || a.unit.name.localeCompare(b.unit.name)).map(r => ({ id: r.unit.id, name: r.unit.name, position: r.position?.name ?? null }));
}

/** Which 部署 a request is for: the one named (it must be one of the person's), the only one they have, or "not chosen" when they have none.
 *  A person in several 部署 has to say which. */
export async function resolveUnit(userId: string, requested: string | null | undefined): Promise<{ ok: true; unit_id: string | null } | { ok: false; error: 'unit_required' | 'invalid_unit' }> {
  const mine = await unitsOf(userId);
  if (requested) return mine.some(u => u.id === requested) ? { ok: true, unit_id: requested } : { ok: false, error: 'invalid_unit' };
  if (mine.length === 0) return { ok: true, unit_id: null };
  return mine.length === 1 ? { ok: true, unit_id: mine[0].id } : { ok: false, error: 'unit_required' };
}

/** Everything the "who decides this request" rules need, loaded once (so a list of requests can be filtered without a query each). */
export type ReviewCtx = { units: Unit[]; memberships: Membership[]; execs: Set<string>; named: Map<string, string[]>; unitsOfUser: Map<string, string[]> };
export async function loadReviewCtx(): Promise<ReviewCtx> {
  const [units, rows, execs, des] = await Promise.all([
    loadUnits(),
    prisma.org_memberships.findMany({ select: MEMBERSHIP_SELECT }),
    executiveIds(),
    prisma.org_unit_designations.findMany({ where: { kind: 'expense' }, orderBy: [{ created_at: 'asc' }, { user_id: 'asc' }], select: { unit_id: true, user_id: true } }),
  ]);
  const memberships = rows.map(toMembership);
  const named = new Map<string, string[]>();
  for (const d of des) named.set(d.unit_id, [...(named.get(d.unit_id) ?? []), d.user_id]);
  const unitsOfUser = new Map<string, string[]>();
  for (const m of memberships) unitsOfUser.set(m.user_id, [...(unitsOfUser.get(m.user_id) ?? []), m.unit_id]);
  return { units, memberships, execs: new Set(execs), named, unitsOfUser };
}

/** Who may decide a request of `userId` made for `unitId` (null = not chosen: any 部署 of the person will do), besides admins.
 *  The 部署's named approvers when it has some (the person themselves being named: nobody but admins); otherwise the 役職 holders
 *  there and above, or, when the applicant is an approver there, only those strictly above them. For a 役員 it is the other 役員.
 *  `escalatedUnitId`: the claim went over a budget of that 部署 which asks for the 上位の部署. Then only the people who may set that budget decide
 *  (whoever the 部署 named, and the usual approvers, do not). */
export function approverIdsFor(ctx: ReviewCtx, userId: string, unitId: string | null, escalatedUnitId: string | null = null): Set<string> {
  if (ctx.execs.has(userId)) return new Set([...ctx.execs].filter(id => id !== userId));
  const out = new Set<string>();
  if (escalatedUnitId) {
    const above = escalationUnitsFor(ctx.units, ctx.memberships, userId, escalatedUnitId);
    for (const m of ctx.memberships) if (above.has(m.unit_id) && m.caps.includes('set_budget') && m.user_id !== userId) out.add(m.user_id);
    return out;
  }
  for (const unit of unitId ? [unitId] : ctx.unitsOfUser.get(userId) ?? []) {
    const named = unitId ? ctx.named.get(unit) ?? [] : [];
    if (named.length > 0) { if (!named.includes(userId)) for (const id of named) out.add(id); continue; }
    const allowed = approverUnitsFor(ctx.units, ctx.memberships, userId, unit);
    for (const m of ctx.memberships) if (allowed.has(m.unit_id) && m.caps.includes('approve_requests') && m.user_id !== userId) out.add(m.user_id);
  }
  return out;
}

/** May `actor` approve/reject a request of `request.user_id` made for the 部署 `request.unit_id`? That 部署 decides (see approverIdsFor). */
export async function canReviewRequest(actor: OrgUser, request: { user_id: string; unit_id: string | null; escalated_unit_id?: string | null }): Promise<boolean> {
  if (actor.role === 'admin') return true;
  if (actor.id === request.user_id) return false;
  return approverIdsFor(await loadReviewCtx(), request.user_id, request.unit_id, request.escalated_unit_id ?? null).has(actor.id);
}

// ---- 部署ごとに指定する人（経費の承認者・評価者） ----
export type DesignationKind = 'expense' | 'evaluation';

/** The people a 部署 named for `kind`, in the order they were named. Empty = nobody named: the 役職 permissions decide. */
export async function designatedIds(unitId: string, kind: DesignationKind): Promise<string[]> {
  const rows = await prisma.org_unit_designations.findMany({ where: { unit_id: unitId, kind }, orderBy: [{ created_at: 'asc' }, { user_id: 'asc' }], select: { user_id: true } });
  return rows.map(r => r.user_id);
}
/** The 部署 where `userId` is named for `kind`. */
export async function designatedUnitsOf(userId: string, kind: DesignationKind): Promise<string[]> {
  return (await prisma.org_unit_designations.findMany({ where: { user_id: userId, kind }, select: { unit_id: true } })).map(r => r.unit_id);
}
/** Every 部署 that named somebody for `kind`. */
export async function unitsWithDesignees(kind: DesignationKind): Promise<string[]> {
  return (await prisma.org_unit_designations.findMany({ where: { kind }, select: { unit_id: true }, distinct: ['unit_id'] })).map(r => r.unit_id);
}

/** 役員: their requests are approved by other 役員 (and admins), never by the head of a 部署. */
export async function isExecutive(userId: string): Promise<boolean> {
  return (await prisma.users.count({ where: { id: userId, worker_type: 'executive' } })) > 0;
}
export const executiveIds = async (): Promise<string[]> => (await prisma.users.findMany({ where: { worker_type: 'executive' }, select: { id: true } })).map(u => u.id);

/** Everybody who can approve the requests of `userId` besides admins: people holding the permission in the 部署 the request is for (or, when not
 *  given, in any 部署 of the person), or above it. For a 役員 it is the other 役員 instead. `escalatedUnitId`: see approverIdsFor. */
export async function approversOf(userId: string, unitId: string | null = null, escalatedUnitId: string | null = null): Promise<{ id: string; email: string }[]> {
  const ids = [...approverIdsFor(await loadReviewCtx(), userId, unitId, escalatedUnitId)];
  return ids.length === 0 ? [] : prisma.users.findMany({ where: { id: { in: ids } }, select: { id: true, email: true } });
}

export { withDescendants };

/** What the menus need to know about a person: can they approve their team's requests / run evaluations / evaluate others? */
export async function menuAccessOf(actor: OrgUser): Promise<{ can_approve: boolean; is_hr: boolean; is_evaluator: boolean }> {
  if (actor.role === 'admin') return { can_approve: true, is_hr: true, is_evaluator: true };
  const caps = await capabilitiesOf(actor.id);
  const named = await designatedUnitsOf(actor.id, 'expense');
  const namedEval = await designatedUnitsOf(actor.id, 'evaluation');
  return { can_approve: caps.includes('approve_requests') || caps.includes('set_budget') || named.length > 0 || (await isExecutive(actor.id)), is_hr: caps.includes('hr_admin'), is_evaluator: caps.includes('evaluate') || namedEval.length > 0 };
}
