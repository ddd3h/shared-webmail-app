import { cookies, headers } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import * as Iron from 'iron-webcrypto';
import { prisma } from '@/lib/db';
import { clientIpFrom, sameNetwork } from '@/lib/client-ip';
import { deviceFingerprint } from '@/lib/device';
import { loadSecurityPolicy } from '@/lib/security-settings';
import { recordSecurityEvent } from '@/lib/security-events';
import { agentsAreStopped } from '@/lib/agent-hold';
import { enabledFeatures, type FeatureId } from '@/lib/features';
import { endSsoOfSession, endSsoOfUser } from '@/lib/sso-server';

const SESSION_COOKIE = 'sid';
const DEV_SECRET = 'dev-secret-at-least-32-chars-long!!';

// The key that seals session cookies. Falling back to a published development key in production would let anybody
// forge a cookie, so there it must be set properly; the check runs on first use (not at import, so builds without env still work).
export function sessionPassword() {
  const secret = process.env.SESSION_SECRET || DEV_SECRET;
  if (process.env.NODE_ENV === 'production' && (secret === DEV_SECRET || secret.length < 32 || secret.startsWith('CHANGE_ME'))) {
    throw new Error('SESSION_SECRET must be set to a random string of at least 32 characters in production');
  }
  return { id: '1', secret };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const cryptoImpl: any = globalThis.crypto;

const TIMEOUT_MS: Record<string, number> = {
  public:      30 * 60 * 1000,
  semi_public: 60 * 60 * 1000,
  hosting:     60 * 60 * 1000,
  residential: 12 * 60 * 60 * 1000,
};

function getTimeoutMs(networkType: string): number {
  return TIMEOUT_MS[networkType] ?? TIMEOUT_MS.residential;
}

const isProd = process.env.NODE_ENV === 'production';

if (isProd) {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || '';
  if (!appUrl.startsWith('https://')) {
    console.error(
      '[auth] NEXT_PUBLIC_APP_URL must start with https:// in production (got: %s). ' +
      'Cookies will still be Secure, but fix the URL to avoid other issues.',
      appUrl || '(unset)'
    );
  }
}

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax' as const,
  path: '/',
  secure: isProd,
};

function getCookieOptions(networkType: string) {
  return { ...BASE_COOKIE_OPTIONS, maxAge: getTimeoutMs(networkType) / 1000 };
}

// Internal sealed payload — stored in the cookie
type SealedPayload = {
  sessionId: string;
  userId: string;
  email: string;
  role: string;
  networkType: string;
  expiresAt: number; // epoch ms (idle timeout: pushed forward on every request)
  issuedAt?: number; // epoch ms of the login: a session never outlives SECURITY_SESSION_MAX_DAYS, however active
  fp?: string;       // browser + OS of the login (no versions): a cookie replayed from another kind of device is refused
  ip?: string;       // the address of the login: a session is only good from the address it began on
  resumed?: boolean; // made by the installed app's key (no password was typed): sensitive changes ask for a real login first
  reauthAt?: number; // epoch ms of the last time the person proved who they are again in this session (see lib/reauth.ts)
  pwa?: boolean;     // the installed app that stays logged in with its device key: the key alone vouches for it (no address / idle / browser-kind checks)
};

// Public type exposed to callers
export type Session = {
  sessionId: string;
  userId: string;
  email: string;
  role: string;
  networkType: string;
  expiresAt: number;
  issuedAt?: number;
  fp?: string;
  ip?: string;
  resumed?: boolean;
  pwa?: boolean;
  reauthAt?: number;
  /** 使える機能（feature_preset / feature_disabled から DB で計算）。checkLive が毎回読むので変更はすぐ効く。
   *  Cookie だけを見る getSessionFromRequest には入らない（機能の判定は DB を見たあとの proxy で行う）。 */
  features?: FeatureId[];
};

async function sealSession(payload: SealedPayload): Promise<string> {
  return Iron.seal(cryptoImpl, payload, sessionPassword(), { ...Iron.defaults, ttl: 0 }) as Promise<string>;
}

async function unsealToken(token: string): Promise<SealedPayload | null> {
  try {
    const data = await Iron.unseal(cryptoImpl, token, { '1': sessionPassword() }, { ...Iron.defaults, ttl: 0 });
    return data as SealedPayload;
  } catch {
    return null;
  }
}

const DAY_MS = 24 * 3600 * 1000;
export const IDLE_GRACE_MINUTES = 1;

/** Ends a session and leaves a note (used when a cookie fails one of the extra checks). */
export async function revokeSuspicious(sessionId: string, userId: string, type: string, detail: Record<string, unknown>): Promise<null> {
  await prisma.sessions.delete({ where: { id: sessionId } }).catch(() => {});
  // perhaps in somebody else's hands (not merely old): the in-house apps opened from this session end too (docs/40)
  if (type !== 'session_max_age') await endSsoOfSession(sessionId, 'device_ended');
  await recordSecurityEvent({ type, severity: 'warn', userId, detail });
  return null;
}

/** Why a session that still looks valid in the cookie is over on the server: `idle` (nobody was there for too long) or `ended` (logged out elsewhere,
 *  revoked, password changed, account locked, moved to another address, too old ...). The login page says which. */
export type SessionEnd = 'idle' | 'ended';

/** A session used from an address it was not proved from: `from` is where it began, `to` is the address of this request. */
export type Moved = { from: string; to: string };
/** `agent`: held because an AI agent was found operating the browser (lib/agent-hold.ts) */
export type Live = { session: Session; moved?: Moved; agent?: true } | { ended: SessionEnd };

/**
 * The DB side of a session, checked on every request that matters: the session must still exist (revoked, user deleted), the account must still be
 * allowed in, and the request must come from an address the session was proved from. The role comes from the DB, not the cookie, so a demotion or
 * lock takes effect at once. `get` reads a header of the request (works for both route handlers and the proxy).
 */
export async function checkLive(payload: SealedPayload, get: (name: string) => string | null | undefined): Promise<Live> {
  const ended = (why: SessionEnd = 'ended') => ({ ended: why });
  // one query: the session and its user (role, lock) together
  const dbSession = await prisma.sessions.findUnique({
    where: { id: payload.sessionId },
    relationLoadStrategy: 'join',
    select: { id: true, expires_at: true, created_at: true, ip_address: true, confirmed_ips: true, last_input_at: true, reauth_at: true, agent_held_at: true, user: { select: { role: true, locked_at: true, feature_preset: true, feature_disabled: true } } },
  });
  if (!dbSession) return ended();
  if (dbSession.expires_at < new Date()) {
    prisma.sessions.delete({ where: { id: payload.sessionId } }).catch(() => {});
    return ended();
  }
  if (dbSession.user.locked_at) { await revokeSuspicious(payload.sessionId, payload.userId, 'session_locked_account', {}); return ended(); }

  // A login belongs to the addresses it was proved from: the one it began on, and those the person confirmed later. From any other address the
  // session is held, not used: nothing is answered until the person proves who they are again there (password / passkey, see
  // api/auth/confirm-address). A stolen cookie alone is no use, and a line whose address alternates or rotates asks once per address.
  // The other checks below still run, so a held session still ends when it is idle, too old or on another kind of device.
  // (the installed app is the exception: its device key is what vouches for it, so it may move between networks)
  const ip = clientIpFrom(get);
  const moved = !payload.pwa && ![dbSession.ip_address, ...dbSession.confirmed_ips].some(known => sameNetwork(ip, known))
    ? { from: dbSession.ip_address, to: ip } : undefined;

  const policy = await loadSecurityPolicy();
  const issuedAt = payload.issuedAt ?? dbSession.created_at.getTime();
  if (Date.now() - issuedAt > policy.sessionMaxDays * DAY_MS) { await revokeSuspicious(payload.sessionId, payload.userId, 'session_max_age', { days: policy.sessionMaxDays }); return ended(); }

  // No input for too long: the session ends, quietly (nothing suspicious happened). The page sends a sign of life while the person works;
  // background requests (polling) do not count. A minute of grace covers the page's own throttling.
  if (!payload.pwa && policy.idleMinutes > 0 && Date.now() - dbSession.last_input_at.getTime() > (policy.idleMinutes + IDLE_GRACE_MINUTES) * 60_000) {
    await prisma.sessions.delete({ where: { id: payload.sessionId } }).catch(() => {});
    return ended('idle');
  }

  if (!payload.pwa && payload.fp && policy.deviceBinding) {
    const now = deviceFingerprint(get('user-agent'));
    if (now !== payload.fp) { await revokeSuspicious(payload.sessionId, payload.userId, 'session_device_mismatch', { expected: payload.fp, got: now }); return ended(); }
  }

  return {
    session: {
      sessionId: payload.sessionId,
      userId: payload.userId,
      email: payload.email,
      role: dbSession.user.role,
      features: enabledFeatures(dbSession.user),
      networkType: payload.networkType,
      expiresAt: payload.expiresAt,
      issuedAt,
      fp: payload.fp,
      ip: dbSession.ip_address,
      resumed: payload.resumed,
      pwa: payload.pwa,
      reauthAt: dbSession.reauth_at?.getTime(),
    },
    ...(moved ? { moved } : {}),
    ...(dbSession.agent_held_at && agentsAreStopped(policy) ? { agent: true as const } : {}),
  };
}

async function liveFromCookies(): Promise<Live | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const payload = await unsealToken(token);
  if (!payload) return null;
  if (!payload.sessionId || !payload.userId) return null; // old-format token guard
  if (Date.now() > payload.expiresAt) return null;

  const hdrs = await headers();
  return checkLive(payload, name => hdrs.get(name));
}

// For Route Handlers and Server Components (uses next/headers cookies). A session that is held (changed address, AI agent) counts as none.
export async function getSession(): Promise<Session | null> {
  const live = await liveFromCookies();
  return live && 'session' in live && !live.moved && !live.agent ? live.session : null;
}

/** The session of this request, also while it is held (`moved`: a changed address, `agent`: an AI agent). Only for the endpoints where the person proves who they are. */
export async function getSessionWhileHeld(): Promise<{ session: Session; moved?: Moved; agent?: true } | null> {
  const live = await liveFromCookies();
  return live && 'session' in live ? live : null;
}

/**
 * For the proxy: is the session of this request still alive on the server? `null` when there is no (valid) cookie at all;
 * otherwise the session, or the reason it is over. This is what makes a page of an ended session open the login page
 * instead of a screen that can no longer load anything.
 */
export async function verifyRequestSession(req: NextRequest): Promise<Live | null> {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return liveFromToken(token, name => req.headers.get(name));
}

/**
 * The session behind a raw `sid` cookie value, by the same rules as every request of the app (`get` reads a header of the request).
 * For the collaboration server's sockets, which are not Next.js requests. `null` when the cookie is missing, forged or past its idle limit.
 */
export async function liveFromToken(token: string, get: (name: string) => string | null | undefined): Promise<Live | null> {
  const payload = await unsealToken(token);
  if (!payload || !payload.sessionId || !payload.userId || Date.now() > payload.expiresAt) return null;
  return checkLive(payload, get);
}

// For middleware (Edge-compatible — no DB)
export async function getSessionFromRequest(req: NextRequest): Promise<{ session: Session | null; token: string | null }> {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return { session: null, token: null };

  const payload = await unsealToken(token);
  if (!payload) return { session: null, token: null };
  if (!payload.sessionId || !payload.userId) return { session: null, token: null };
  if (Date.now() > payload.expiresAt) return { session: null, token: null };

  return {
    session: {
      sessionId: payload.sessionId,
      userId: payload.userId,
      email: payload.email,
      role: payload.role,
      networkType: payload.networkType,
      expiresAt: payload.expiresAt,
      issuedAt: payload.issuedAt,
      fp: payload.fp,
      ip: payload.ip,
      resumed: payload.resumed,
      pwa: payload.pwa,
    },
    token,
  };
}

// Sliding window — re-seal with new expiresAt and update DB (throttled)
export async function refreshSessionCookie(res: NextResponse, session: Session): Promise<void> {
  const newExpiresAt = Date.now() + getTimeoutMs(session.networkType);
  const newPayload: SealedPayload = { ...session, expiresAt: newExpiresAt };
  const newToken = await sealSession(newPayload);
  res.cookies.set(SESSION_COOKIE, newToken, getCookieOptions(session.networkType));

  // Throttle DB writes to at most once per minute
  const THROTTLE_MS = 60_000;
  const sessionAge = Date.now() - (session.expiresAt - getTimeoutMs(session.networkType));
  if (sessionAge > THROTTLE_MS) {
    prisma.sessions.update({
      where: { id: session.sessionId },
      data: { expires_at: new Date(newExpiresAt), last_activity_at: new Date() },
    }).catch(() => {});
  }
}

// A person can be logged in on at most this many devices; the least recently used ones are ended when they log in on another.
export const MAX_SESSIONS_PER_USER = 10;
async function trimOldSessions(userId: string): Promise<void> {
  const keep = await prisma.sessions.findMany({ where: { user_id: userId }, orderBy: { last_activity_at: 'desc' }, take: MAX_SESSIONS_PER_USER, select: { id: true } });
  if (keep.length >= MAX_SESSIONS_PER_USER) await prisma.sessions.deleteMany({ where: { user_id: userId, id: { notIn: keep.map(k => k.id) } } });
}

// Set session cookie on login — creates DB session record
export async function setSessionCookie(
  res: NextResponse,
  data: { userId: string; email: string; role: string },
  context: { ip: string; userAgent: string; networkType: string; country?: string | null; city?: string | null; deviceId?: string | null; resumed?: boolean; pwa?: boolean }
): Promise<void> {
  const sessionId = crypto.randomUUID();
  const expiresAt = Date.now() + getTimeoutMs(context.networkType);

  await prisma.sessions.create({
    data: {
      id: sessionId,
      user_id: data.userId,
      ip_address: context.ip,
      user_agent: context.userAgent || null,
      network_type: context.networkType,
      country: context.country ?? null,
      city: context.city ?? null,
      device_id: context.deviceId ?? null,
      expires_at: new Date(expiresAt),
    },
  });

  await trimOldSessions(data.userId);

  const payload: SealedPayload = {
    sessionId,
    userId: data.userId,
    email: data.email,
    role: data.role,
    networkType: context.networkType,
    expiresAt,
    issuedAt: Date.now(),
    fp: deviceFingerprint(context.userAgent),
    ip: context.ip,
    ...(context.resumed ? { resumed: true } : {}),
    ...(context.pwa || context.resumed ? { pwa: true } : {}),
  };

  const token = await sealSession(payload);
  res.cookies.set(SESSION_COOKIE, token, getCookieOptions(context.networkType));
}

// Delete DB session on logout
export async function clearSession(sessionId: string): Promise<void> {
  await prisma.sessions.delete({ where: { id: sessionId } }).catch(() => {});
}

/** Ends every session of a person (after a password change, a lock, ...), optionally keeping the one in use. */
export async function revokeUserSessions(userId: string, exceptSessionId?: string): Promise<number> {
  const r = await prisma.sessions.deleteMany({ where: { user_id: userId, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) } });
  // the reasons for ending sessions (password changed, account locked, ...) are also reasons to stop trusting browsers for 2FA
  await prisma.known_devices.updateMany({ where: { user_id: userId, mfa_trusted_until: { not: null } }, data: { mfa_trusted_until: null } });
  // and every installed app that could log in again without a password
  await prisma.known_devices.updateMany({ where: { user_id: userId, remember_until: { not: null } }, data: { remember_until: null, public_key: null } });
  // and every API token (docs/36), even when the current session is kept: a recovery action (password change/reset,
  // reset-all, lock, 2FA reset/disable, ending sessions) removes every way in, tokens included
  await prisma.api_tokens.updateMany({ where: { user_id: userId, revoked_at: null }, data: { revoked_at: new Date() } });
  // and every in-house app the person is logged in to with this account, also those opened from the session that is kept (docs/40)
  await endSsoOfUser(userId, 'sessions_ended');
  return r.count;
}

/**
 * A session made by the installed app's device key (no password typed) may read and work, but not change who can get in:
 * password, 2-step login, passkeys, bank account. Returns the refusal to send, or null when it is a real login.
 */
export function freshLoginRequired(session: Session): NextResponse | null {
  if (!session.resumed) return null;
  return NextResponse.json({ error: 'reauth_required', message: 'この操作は、パスワードまたはパスキーでログインし直してから行ってください（アプリの自動ログインでは行えません）' }, { status: 403 });
}

export function requireAuth(session: Session | null): asserts session is Session {
  if (!session) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e: any = new Error('Unauthorized');
    e.status = 401;
    throw e;
  }
}
