// SSO (docs/40): this app as the OpenID Connect provider of the in-house apps. The pure parts; the database parts are in sso-server.ts.
// One way in only: Authorization Code Flow with PKCE (S256) and a client secret.
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { withDescendants, type Unit } from '@/lib/org';

export const SSO_SCOPES = ['openid', 'profile', 'email', 'departments'] as const;
export const CODE_TTL_MS = 60_000;
export const ACCESS_TOKEN_TTL_SEC = 600;
export const ID_TOKEN_TTL_SEC = 300;
/** How long a login of an app is remembered here, and so for how long the app can be told that it is over. Apps must not keep a login longer. */
export const GRANT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_REDIRECT_URIS = 10;

export const AUTHORIZE_PATH = '/sso/authorize';
/** Called by the servers of the in-house apps, never by a browser: they have an entrance of their own in proxy.ts. */
const MACHINE_PATHS = new Set(['/.well-known/openid-configuration', '/api/sso/token', '/api/sso/userinfo', '/api/sso/jwks']);
export const isSsoMachinePath = (p: string) => MACHINE_PATHS.has(p);

export function ssoIssuer(): string {
  return new URL(process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').origin;
}

export const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex');
export const randomSecret = (prefix: string) => `${prefix}${randomBytes(32).toString('base64url')}`;

/** Is this the secret whose hash is stored? (constant time) */
export function secretMatches(secret: string, storedHash: string): boolean {
  const a = Buffer.from(sha256Hex(secret)), b = Buffer.from(storedHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
export const pkceMatches = (verifier: string, challenge: string) =>
  VERIFIER_RE.test(verifier) && createHash('sha256').update(verifier).digest('base64url') === challenge;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
/** An address of an in-house app: https (http only for this same machine, while developing), no fragment, no user name in it. */
export function isAppUrl(raw: string): boolean {
  if (raw.length > 500 || /[\s*\\]/.test(raw) || raw.includes('#')) return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.username || u.password) return false;
  return u.protocol === 'https:' || (u.protocol === 'http:' && LOCAL_HOSTS.has(u.hostname));
}

export type AuthorizeRequest = {
  clientId: string; redirectUri: string; state: string | null; nonce: string | null; scope: string; codeChallenge: string;
  silent: boolean;            // prompt=none: answer without showing anything
  proofWithinSec: number | null; // the person must have logged in this recently (prompt=login, max_age)
};
/** `fatal`: the app or its return address cannot be trusted, so the person is shown an error here; the others go back to the app. */
export type AuthorizeProblem = { fatal: true; reason: 'invalid_client' | 'invalid_redirect' } | { fatal: false; error: string; description: string; redirectUri: string; state: string | null };

const PROOF_GRACE_SEC = 60; // "log in again" is satisfied by a login of the last minute (the person has just come back from the login screen)

export const isSilent = (q: URLSearchParams) => q.get('prompt') === 'none';

export function parseAuthorize(q: URLSearchParams, client: { id: string; redirect_uris: string[]; active: boolean } | null): AuthorizeRequest | AuthorizeProblem {
  const one = (k: string) => { const all = q.getAll(k); return all.length === 1 && all[0] !== '' ? all[0] : null; };
  if (!client || !client.active) return { fatal: true, reason: 'invalid_client' };
  const redirectUri = one('redirect_uri');
  if (!redirectUri || !client.redirect_uris.includes(redirectUri)) return { fatal: true, reason: 'invalid_redirect' };

  const state = one('state');
  const no = (error: string, description: string): AuthorizeProblem => ({ fatal: false, error, description, redirectUri, state });
  for (const k of new Set(q.keys())) if (q.getAll(k).length > 1) return no('invalid_request', `${k} is repeated`);
  if (one('response_type') !== 'code') return no('unsupported_response_type', 'only response_type=code');
  if (q.has('request') || q.has('request_uri')) return no('request_not_supported', 'request objects are not supported');
  const mode = one('response_mode');
  if (mode && mode !== 'query') return no('invalid_request', 'only response_mode=query');
  const asked = (one('scope') ?? '').split(' ').filter(Boolean);
  if (!asked.includes('openid')) return no('invalid_scope', 'scope must include openid');
  const codeChallenge = one('code_challenge');
  if (!codeChallenge || !CHALLENGE_RE.test(codeChallenge) || one('code_challenge_method') !== 'S256') return no('invalid_request', 'PKCE with code_challenge_method=S256 is required');
  const nonce = one('nonce');
  if (nonce && nonce.length > 500) return no('invalid_request', 'nonce is too long');

  const prompts = (one('prompt') ?? '').split(' ').filter(Boolean);
  if (prompts.includes('none') && prompts.length > 1) return no('invalid_request', 'prompt=none cannot be combined');
  const maxAge = one('max_age');
  if (maxAge !== null && !/^\d{1,9}$/.test(maxAge)) return no('invalid_request', 'max_age must be a number of seconds');
  const proofWithinSec = prompts.includes('login') ? PROOF_GRACE_SEC : maxAge !== null ? Math.max(PROOF_GRACE_SEC, Number(maxAge)) : null;

  return {
    clientId: client.id, redirectUri, state, nonce, codeChallenge, silent: prompts.includes('none'), proofWithinSec,
    scope: SSO_SCOPES.filter(s => asked.includes(s)).join(' '), // unknown scopes are left out, as the standard says
  };
}

/** The app's return address with the answer in its query. `iss` tells the app who answers (RFC 9207). */
export function answerUrl(redirectUri: string, params: Record<string, string | null>): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries({ ...params, iss: ssoIssuer() })) if (v !== null) u.searchParams.set(k, v);
  return u.toString();
}

export type AccessRule = { active: boolean; access: string; unitIds: string[]; userIds: string[] };
/** May this person use the app? 部署 include everything below them. Anything unknown means no. */
export function mayUse(rule: AccessRule, user: { id: string; locked: boolean; unitIds: string[] }, units: Unit[]): boolean {
  if (!rule.active || user.locked) return false;
  if (rule.access === 'everyone') return true;
  if (rule.access !== 'restricted') return false;
  if (rule.userIds.includes(user.id)) return true;
  if (rule.unitIds.length === 0) return false;
  const allowed = withDescendants(units, rule.unitIds);
  return user.unitIds.some(id => allowed.has(id));
}

export type SsoPerson = { id: string; name: string; email: string; departments: { id: string; name: string }[] };
/** What an app is told about a person, by the scopes it asked for. Nothing else ever leaves (no role, no 役職, no address, no pay). */
export function claimsFor(scope: string, p: SsoPerson): Record<string, unknown> & { sub: string } {
  const has = new Set(scope.split(' '));
  return {
    sub: p.id,
    ...(has.has('profile') ? { name: p.name } : {}),
    ...(has.has('email') ? { email: p.email } : {}),
    ...(has.has('departments') ? { departments: p.departments.map(d => ({ id: d.id, name: d.name })) } : {}),
  };
}

/** The app's id and secret, from `Authorization: Basic` or from the form. Both at once, or half of one, is refused. */
export function clientCredentials(authorization: string | null, form: URLSearchParams): { id: string; secret: string } | null {
  const id = form.get('client_id'), secret = form.get('client_secret');
  if (authorization) {
    const m = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(authorization);
    if (!m || secret) return null;
    const text = Buffer.from(m[1], 'base64').toString('utf8');
    const i = text.indexOf(':');
    if (i < 1) return null;
    try {
      const dec = (s: string) => decodeURIComponent(s.replace(/\+/g, ' '));
      const c = { id: dec(text.slice(0, i)), secret: dec(text.slice(i + 1)) };
      return c.secret && (!id || id === c.id) ? c : null;
    } catch { return null; }
  }
  return id && secret ? { id, secret } : null;
}

/** The body as text, or null when it is longer than `max` bytes. Counted while reading: the length header can be missing (chunked) or wrong. */
export async function readBodyUpTo(body: ReadableStream<Uint8Array> | null, max: number): Promise<string | null> {
  if (!body) return '';
  const reader = body.getReader(), parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts).toString('utf8');
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
}

export const LOGOUT_GIVE_UP_MS = 24 * 60 * 60 * 1000;
const RETRY_MINUTES = [1, 2, 5, 10, 30];
/** When to try again after the n-th failed attempt (1, 2, 5, 10, 30 minutes, then hourly), or null when a day has passed. */
export function nextLogoutTry(attempts: number, createdAt: Date, now: Date): Date | null {
  const next = new Date(now.getTime() + (RETRY_MINUTES[attempts - 1] ?? 60) * 60_000);
  return next.getTime() - createdAt.getTime() > LOGOUT_GIVE_UP_MS ? null : next;
}
