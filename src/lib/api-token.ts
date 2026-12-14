// API tokens: the pure parts (shape, hash, expiry, address rules, scopes). The database parts are in api-token-server.ts.
// A token is shown once when issued; only its SHA-256 is stored. It expires after 7 days without use.
import { createHash, randomBytes } from 'crypto';
import { isValidRule, matchesAny } from '@/lib/cidr';
import { isApiTokenScope, type ApiTokenScope } from '@/lib/api-token-scopes';

export const TOKEN_IDLE_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_TOKENS_PER_USER = 5;
export const MAX_ALLOWED_IPS = 10;
export const TOUCH_INTERVAL_MS = 60_000;
export const PURGE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
export const PREFIX_LENGTH = 12;

/** What an audit row made through a token carries in its metadata. */
export type TokenVia = { via: 'api_token'; token_id: string };
export type TokenTimes = { created_at: Date; last_used_at: Date | null };

// New tokens: swa_<43 base64url chars>. Old tokens issued before scopes: swa_<short>_<43 chars>; still accepted.
const TOKEN_RE = /^swa_(?:[a-z]{2,8}_)?[A-Za-z0-9_-]{43}$/;

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export function generateToken(): { token: string; hash: string; prefix: string } {
  const token = `swa_${randomBytes(32).toString('base64url')}`;
  return { token, hash: hashToken(token), prefix: token.slice(0, PREFIX_LENGTH) };
}

/** The token in `Authorization: Bearer <token>`, or null when the header is missing or not of that shape. */
export function parseBearer(header: string | null): string | null {
  const m = /^Bearer (\S+)$/i.exec(header ?? '');
  return m && TOKEN_RE.test(m[1]) ? m[1] : null;
}

export const tokenExpiresAt = (t: TokenTimes) => new Date((t.last_used_at ?? t.created_at).getTime() + TOKEN_IDLE_MS);
export const isExpired = (t: TokenTimes, now = new Date()) => tokenExpiresAt(t).getTime() < now.getTime();

export function tokenStatus(t: TokenTimes & { revoked_at: Date | null }, now = new Date()): 'active' | 'expired' | 'revoked' {
  if (t.revoked_at) return 'revoked';
  return isExpired(t, now) ? 'expired' : 'active';
}

/** last_used_at is written at most once a minute. */
export const shouldTouch = (last: Date | null, now: Date) => !last || now.getTime() - last.getTime() >= TOUCH_INTERVAL_MS;

/** The addresses a person allows for a token: trimmed, blank lines and repeats dropped, at most 10, each an address or IPv4 range. */
export function validateAllowedIps(input: string[]): { ok: true; ips: string[] } | { ok: false } {
  const ips = [...new Set(input.map(s => s.trim()).filter(Boolean))];
  if (ips.length > MAX_ALLOWED_IPS || !ips.every(isValidRule)) return { ok: false };
  return { ok: true, ips };
}

/** The scopes a token allows: repeats dropped, at least one, only known scopes. */
export function validateScopes(input: string[]): { ok: true; scopes: ApiTokenScope[] } | { ok: false } {
  const scopes = [...new Set(input)];
  if (scopes.length === 0 || !scopes.every(isApiTokenScope)) return { ok: false };
  return { ok: true, scopes };
}

/** No rules = from anywhere. An address that cannot be told never matches a rule. */
export const ipAllowed = (ip: string, rules: string[]) => rules.length === 0 || (ip !== 'unknown' && matchesAny(ip, rules));

/** The path as Next matches routes: percent-decoded. A malformed escape leaves it as it is (never throws). */
export function decodePathSafe(p: string): string {
  try { return decodeURIComponent(p); } catch { return p; }
}

const underTokenPath = (p: string) => p === '/api/token' || p.startsWith('/api/token/');
/** True for /api/token and below, raw or decoded (`/api/token%2Fexpenses` and `/api/%74oken/...` reach the same routes). */
export const isTokenPath = (p: string) => underTokenPath(p) || underTokenPath(decodePathSafe(p));

/** The scope in /api/token/<scope>/... (decoded), or null when there is none. */
export function scopeFromPath(pathname: string): string | null {
  const m = /^\/api\/token\/([^/]+)/.exec(decodePathSafe(pathname));
  return m ? m[1] : null;
}
