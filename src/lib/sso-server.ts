// SSO: who may use which app, the logins of the apps, and telling the apps when one is over (see sso.ts for the pure parts).
// lib/auth.ts calls into this file, so nothing here may import it.
import { prisma } from '@/lib/db';
import { loadUnits, unitsOf } from '@/lib/org-server';
import { recordSecurityEvent } from '@/lib/security-events';
import { signToken } from '@/lib/sso-keys';
import {
  ACCESS_TOKEN_TTL_SEC, CODE_TTL_MS, GRANT_TTL_MS, ID_TOKEN_TTL_SEC, claimsFor, mayUse, nextLogoutTry, pkceMatches, randomSecret, sha256Hex,
  type AccessRule, type AuthorizeRequest, type SsoPerson,
} from '@/lib/sso';

const RULE_SELECT = { id: true, active: true, access: true, units: { select: { unit_id: true } }, users: { select: { user_id: true } } } as const;
type RuleRow = { active: boolean; access: string; units: { unit_id: string }[]; users: { user_id: string }[] };
const toRule = (c: RuleRow): AccessRule => ({ active: c.active, access: c.access, unitIds: c.units.map(u => u.unit_id), userIds: c.users.map(u => u.user_id) });

/** Whether the person may use the app, as the database is now. */
export async function canUseApp(clientId: string, userId: string): Promise<boolean> {
  const [client, user] = await Promise.all([
    prisma.sso_clients.findUnique({ where: { id: clientId }, select: RULE_SELECT }),
    prisma.users.findUnique({ where: { id: userId }, select: { id: true, locked_at: true, org_memberships: { select: { unit_id: true } } } }),
  ]);
  if (!client || !user) return false;
  const units = client.access === 'restricted' && client.units.length > 0 ? await loadUnits() : [];
  return mayUse(toRule(client), { id: user.id, locked: !!user.locked_at, unitIds: user.org_memberships.map(m => m.unit_id) }, units);
}

async function personOf(userId: string): Promise<SsoPerson | null> {
  const [u, departments] = await Promise.all([prisma.users.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true } }), unitsOf(userId)]);
  return u && { ...u, departments };
}

/** The one-time code of a login. Only its hash is kept. */
export async function createGrant(r: AuthorizeRequest, who: { userId: string; sessionId: string; authTime: Date }, now = new Date()): Promise<string> {
  const code = randomSecret('');
  await prisma.sso_grants.create({
    data: {
      client_id: r.clientId, user_id: who.userId, session_id: who.sessionId, auth_time: who.authTime,
      code_hash: sha256Hex(code), code_expires_at: new Date(now.getTime() + CODE_TTL_MS),
      redirect_uri: r.redirectUri, code_challenge: r.codeChallenge, scope: r.scope, nonce: r.nonce,
    },
  });
  return code;
}

export type Tokens = { access_token: string; token_type: 'Bearer'; expires_in: number; scope: string; id_token: string };

/** Trades a code for tokens: once, by the app it was made for, with the same return address and the PKCE verifier. null = refused. */
export async function redeemCode(clientId: string, code: string, redirectUri: string, verifier: string, now = new Date()): Promise<Tokens | null> {
  const g = await prisma.sso_grants.findUnique({ where: { code_hash: sha256Hex(code) } });
  if (!g || g.client_id !== clientId) return null;
  if (g.code_used_at) {
    // the code went through more than one pair of hands (or a page was reloaded): what it gave out stops working
    await prisma.sso_grants.update({ where: { id: g.id }, data: { token_hash: null, token_expires_at: null } });
    await recordSecurityEvent({ type: 'sso_code_reused', severity: 'warn', userId: g.user_id, detail: { client_id: clientId } });
    return null;
  }
  if (g.ended_at || g.code_expires_at < now || g.redirect_uri !== redirectUri || !pkceMatches(verifier, g.code_challenge)) return null;
  if (!(await canUseApp(clientId, g.user_id))) return null; // locked or taken off the list in the last minute
  const person = await personOf(g.user_id);
  if (!person) return null;

  const accessToken = randomSecret('swa_sso_');
  // of two requests with the same code at the same moment, one gets here first
  const claimed = await prisma.sso_grants.updateMany({
    where: { id: g.id, code_used_at: null, ended_at: null },
    data: { code_used_at: now, token_hash: sha256Hex(accessToken), token_expires_at: new Date(now.getTime() + ACCESS_TOKEN_TTL_SEC * 1000) },
  });
  if (claimed.count !== 1) return null;
  const id_token = await signToken(
    { ...claimsFor(g.scope, person), sid: g.id, auth_time: Math.floor(g.auth_time.getTime() / 1000), ...(g.nonce ? { nonce: g.nonce } : {}) },
    { audience: clientId, ttlSec: ID_TOKEN_TTL_SEC, typ: 'JWT' },
  );
  return { access_token: accessToken, token_type: 'Bearer', expires_in: ACCESS_TOKEN_TTL_SEC, scope: g.scope, id_token };
}

/** What /api/sso/userinfo answers for an access token, or null when it is not good (any more). */
export async function userinfoFor(token: string, now = new Date()) {
  const g = await prisma.sso_grants.findUnique({ where: { token_hash: sha256Hex(token) }, select: { client_id: true, user_id: true, scope: true, token_expires_at: true, ended_at: true } });
  if (!g || g.ended_at || !g.token_expires_at || g.token_expires_at < now || !(await canUseApp(g.client_id, g.user_id))) return null;
  const person = await personOf(g.user_id);
  return person && claimsFor(g.scope, person);
}

// ---- a login is over ----

type LiveGrant = { id: string; client_id: string; user_id: string };
const liveSince = (now: Date) => ({ ended_at: null, created_at: { gt: new Date(now.getTime() - GRANT_TTL_MS) } });

/** Ends these logins and queues the notes to the apps: per login (`sid`), or one per person and app that covers every login of theirs. */
async function endGrants(grants: LiveGrant[], reason: string, perLogin: boolean): Promise<void> {
  if (grants.length === 0) return;
  const clients = await prisma.sso_clients.findMany({ where: { id: { in: [...new Set(grants.map(g => g.client_id))] }, logout_uri: { not: null } }, select: { id: true } });
  const told = grants.filter(g => clients.some(c => c.id === g.client_id));
  const notes = perLogin
    ? told.map(g => ({ client_id: g.client_id, user_id: g.user_id, sid: g.id as string | null, reason }))
    : [...new Map(told.map(g => [`${g.client_id}|${g.user_id}`, { client_id: g.client_id, user_id: g.user_id, sid: null as string | null, reason }])).values()];
  await prisma.$transaction([
    prisma.sso_grants.updateMany({ where: { id: { in: grants.map(g => g.id) } }, data: { ended_at: new Date(), token_hash: null } }),
    prisma.sso_logouts.createMany({ data: notes }),
  ]);
  void deliverSsoLogouts();
}

const GRANT_SELECT = { id: true, client_id: true, user_id: true } as const;
// Ending a login here must work even when this part fails (the lock of an account matters more than the note about it), so these never throw.
async function quietly(what: string, work: () => Promise<void>): Promise<void> {
  try { await work(); } catch (e) { console.error(`[sso] ${what} failed`, e); }
}

/** Every login of the person in every app: the account was locked, the password changed, 2FA reset, "log out everywhere", the account deleted. */
export const endSsoOfUser = (userId: string, reason: string) => quietly('ending the logins of a person', async () =>
  endGrants(await prisma.sso_grants.findMany({ where: { user_id: userId, ...liveSince(new Date()) }, select: GRANT_SELECT }), reason, false));

/** The logins made from one session here: that device was cut off. */
export const endSsoOfSession = (sessionId: string, reason: string) => quietly('ending the logins of a session', async () =>
  endGrants(await prisma.sso_grants.findMany({ where: { session_id: sessionId, ...liveSince(new Date()) }, select: GRANT_SELECT }), reason, true));

/** Everybody, everywhere (the incident screen). */
export const endSsoOfEveryone = (reason: string) => quietly('ending every login', async () =>
  endGrants(await prisma.sso_grants.findMany({ where: liveSince(new Date()), select: GRANT_SELECT }), reason, false));

/** Finds the logins of people who may not use the app any more (moved to another 部署, taken off the list, app stopped, account locked) and ends them.
 *  One look over everything instead of a hook at every place that can change a permission: none can be forgotten. */
export async function endForbiddenLogins(now = new Date()): Promise<number> {
  const grants = await prisma.sso_grants.findMany({ where: liveSince(now), select: GRANT_SELECT });
  if (grants.length === 0) return 0;
  const [clients, users, units] = await Promise.all([
    prisma.sso_clients.findMany({ where: { id: { in: [...new Set(grants.map(g => g.client_id))] } }, select: RULE_SELECT }),
    prisma.users.findMany({ where: { id: { in: [...new Set(grants.map(g => g.user_id))] } }, select: { id: true, locked_at: true, org_memberships: { select: { unit_id: true } } } }),
    loadUnits(),
  ]);
  const rules = new Map(clients.map(c => [c.id, toRule(c)]));
  const people = new Map(users.map(u => [u.id, { id: u.id, locked: !!u.locked_at, unitIds: u.org_memberships.map(m => m.unit_id) }]));
  const over = grants.filter(g => { const r = rules.get(g.client_id), p = people.get(g.user_id); return !r || !p || !mayUse(r, p, units); });
  await endGrants(over, 'access_removed', false);
  return over.length;
}

const LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';
const LEASE_MS = 60_000;

async function deliverOne(n: { id: string; client_id: string; user_id: string; sid: string | null; attempts: number; next_at: Date; created_at: Date; client: { logout_uri: string | null; name: string } }): Promise<void> {
  // taken for a minute, so that a second run at the same time leaves it alone
  const mine = await prisma.sso_logouts.updateMany({ where: { id: n.id, next_at: n.next_at, delivered_at: null, failed_at: null }, data: { next_at: new Date(Date.now() + LEASE_MS), attempts: { increment: 1 } } });
  if (mine.count !== 1) return;
  let error: string;
  try {
    if (!n.client.logout_uri) throw new Error('no logout address');
    const logout_token = await signToken({ sub: n.user_id, jti: crypto.randomUUID(), events: { [LOGOUT_EVENT]: {} }, ...(n.sid ? { sid: n.sid } : {}) }, { audience: n.client_id, ttlSec: 120, typ: 'logout+jwt' });
    const res = await fetch(n.client.logout_uri, { method: 'POST', body: new URLSearchParams({ logout_token }), redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(5000) });
    await res.body?.cancel().catch(() => {});
    if (res.ok) { await prisma.sso_logouts.update({ where: { id: n.id }, data: { delivered_at: new Date(), last_error: null } }); return; }
    error = `HTTP ${res.status}`;
  } catch (e) {
    const cause = e instanceof Error && e.cause && typeof e.cause === 'object' && 'code' in e.cause ? String(e.cause.code) : null;
    error = cause ?? (e instanceof Error ? e.message : String(e));
  }
  const next = nextLogoutTry(n.attempts + 1, n.created_at, new Date());
  await prisma.sso_logouts.update({ where: { id: n.id }, data: { last_error: error.slice(0, 200), ...(next ? { next_at: next } : { failed_at: new Date() }) } });
  if (!next) await recordSecurityEvent({ type: 'sso_logout_undelivered', severity: 'warn', userId: n.user_id, detail: { client_id: n.client_id, app: n.client.name, error: error.slice(0, 200) } });
}

async function sendDue(): Promise<void> {
  for (let round = 0; round < 20; round++) {
    const due = await prisma.sso_logouts.findMany({
      where: { delivered_at: null, failed_at: null, next_at: { lte: new Date() } }, orderBy: { next_at: 'asc' }, take: 25,
      select: { id: true, client_id: true, user_id: true, sid: true, attempts: true, next_at: true, created_at: true, client: { select: { logout_uri: true, name: true } } },
    });
    if (due.length === 0) return;
    await Promise.all(due.map(deliverOne));
  }
}

let sending: Promise<void> | null = null;
let more = false;
/** Sends every note that is due. Called while it is already at work, it looks once more and answers when all of it is done. */
export function deliverSsoLogouts(): Promise<void> {
  if (sending) { more = true; return sending; }
  sending = quietly('telling the apps', async () => { do { more = false; await sendDue(); } while (more); }).finally(() => { sending = null; });
  return sending;
}

/** Once a minute (instrumentation.node.ts). */
export async function runSsoJobs(now = new Date()): Promise<void> {
  await quietly('checking permissions', async () => { await endForbiddenLogins(now); });
  await deliverSsoLogouts();
}

/** Once a day: what nobody needs any more. */
export async function pruneSso(now = new Date()): Promise<void> {
  const old = new Date(now.getTime() - GRANT_TTL_MS);
  await prisma.sso_grants.deleteMany({ where: { OR: [{ created_at: { lt: old } }, { code_used_at: null, created_at: { lt: new Date(now.getTime() - 86_400_000) } }] } });
  await prisma.sso_logouts.deleteMany({ where: { created_at: { lt: old } } });
}
