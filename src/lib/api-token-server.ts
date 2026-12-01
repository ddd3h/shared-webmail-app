// API tokens: checking a request's token, recording its use, and issuing / listing / revoking them (see api-token.ts for the pure parts).
import { NextResponse, type NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { getClientIp } from '@/lib/rate-limit';
import { getActor, type Actor } from '@/lib/work-auth';
import type { ApiTokenKind } from '@/lib/api-token-kinds';
import {
  MAX_TOKENS_PER_KIND, PURGE_AFTER_MS, type TokenVia, generateToken, hashToken, ipAllowed, isExpired, parseBearer,
  shouldTouch, tokenExpiresAt, tokenStatus,
} from '@/lib/api-token';

export type TokenFailure = { status: 401 | 403; error: 'unauthorized' | 'invalid_token' | 'wrong_kind' | 'ip_not_allowed'; reason?: 'expired' };
export type TokenCaller = { tokenId: string; userId: string; lastUsedAt: Date | null };
export type TokenCheck = ({ ok: true } & TokenCaller) | ({ ok: false } & TokenFailure);

/** Is this the token of a live person, of the kind the path is for, from an address it allows? Nothing is written here. */
export async function checkApiToken(authorization: string | null, pathKind: string, ip: string, now = new Date()): Promise<TokenCheck> {
  const token = parseBearer(authorization);
  if (!token) return { ok: false, status: 401, error: 'unauthorized' };
  const row = await prisma.api_tokens.findUnique({
    where: { token_hash: hashToken(token) },
    select: { id: true, user_id: true, kind: true, allowed_ips: true, created_at: true, last_used_at: true, revoked_at: true, user: { select: { locked_at: true } } },
  });
  if (!row || row.revoked_at || row.user.locked_at) return { ok: false, status: 401, error: 'invalid_token' };
  if (isExpired(row, now)) return { ok: false, status: 401, error: 'invalid_token', reason: 'expired' };
  if (row.kind !== pathKind) return { ok: false, status: 403, error: 'wrong_kind' };
  if (!ipAllowed(ip, row.allowed_ips)) return { ok: false, status: 403, error: 'ip_not_allowed' };
  return { ok: true, tokenId: row.id, userId: row.user_id, lastUsedAt: row.last_used_at };
}

/** Called only after every check passed, so an expired or refused token is never brought back to life. */
export async function touchApiToken(c: { tokenId: string; lastUsedAt: Date | null }, now = new Date()): Promise<void> {
  if (!shouldTouch(c.lastUsedAt, now)) return;
  await prisma.api_tokens.updateMany({ where: { id: c.tokenId, revoked_at: null }, data: { last_used_at: now } });
}

export const tokenFailureResponse = (f: TokenFailure) => NextResponse.json(
  { error: f.error, ...(f.reason ? { reason: f.reason } : {}) },
  { status: f.status, headers: { 'Cache-Control': 'no-store', ...(f.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}) } },
);

/** For a /api/token/<kind>/ route: checks the token again (the proxy already did; a route must not depend on that alone) and loads the person. */
export async function tokenActor(req: NextRequest, kind: ApiTokenKind): Promise<{ actor: Actor; via: TokenVia } | NextResponse> {
  const c = await checkApiToken(req.headers.get('authorization'), kind, getClientIp(req));
  if (!c.ok) return tokenFailureResponse(c);
  const actor = await getActor(c.userId);
  if (!actor) return tokenFailureResponse({ status: 401, error: 'invalid_token' });
  return { actor, via: { via: 'api_token', token_id: c.tokenId } };
}

type Row = { id: string; kind: string; name: string; prefix: string; allowed_ips: string[]; created_at: Date; last_used_at: Date | null; revoked_at: Date | null };
export type TokenView = {
  id: string; kind: string; name: string; prefix: string; allowed_ips: string[];
  created_at: string; last_used_at: string | null; expires_at: string; status: 'active' | 'expired' | 'revoked';
};

const view = (t: Row, now: Date): TokenView => ({
  id: t.id, kind: t.kind, name: t.name, prefix: t.prefix, allowed_ips: t.allowed_ips,
  created_at: t.created_at.toISOString(), last_used_at: t.last_used_at?.toISOString() ?? null,
  expires_at: tokenExpiresAt(t).toISOString(), status: tokenStatus(t, now),
});

export async function issueApiToken(
  userId: string, input: { kind: ApiTokenKind; name: string; allowed_ips: string[] }, now = new Date(),
): Promise<{ ok: true; token: string; item: TokenView } | { ok: false; error: 'too_many_tokens' }> {
  const open = await prisma.api_tokens.findMany({ where: { user_id: userId, kind: input.kind, revoked_at: null }, select: { created_at: true, last_used_at: true } });
  if (open.filter(t => !isExpired(t, now)).length >= MAX_TOKENS_PER_KIND) return { ok: false, error: 'too_many_tokens' };
  const g = generateToken(input.kind);
  const row = await prisma.api_tokens.create({
    data: { user_id: userId, kind: input.kind, name: input.name, token_hash: g.hash, prefix: g.prefix, allowed_ips: input.allowed_ips, created_at: now },
  });
  return { ok: true, token: g.token, item: view(row, now) };
}

/** The person's tokens, newest first. Rows expired or revoked more than 30 days ago are deleted on the way (there is no cleanup job). */
export async function listApiTokens(userId: string, now = new Date()): Promise<TokenView[]> {
  const rows = await prisma.api_tokens.findMany({ where: { user_id: userId }, orderBy: { created_at: 'desc' } });
  const cutoff = now.getTime() - PURGE_AFTER_MS;
  const ended = (t: Row) => (t.revoked_at ?? (isExpired(t, now) ? tokenExpiresAt(t) : null))?.getTime();
  const stale = rows.filter(t => { const e = ended(t); return e !== undefined && e < cutoff; });
  if (stale.length > 0) await prisma.api_tokens.deleteMany({ where: { user_id: userId, id: { in: stale.map(t => t.id) } } });
  return rows.filter(t => !stale.includes(t)).map(t => view(t, now));
}

/** Revokes one of the person's own tokens. null = no such token of theirs. Revoking twice keeps the first time. */
export async function revokeApiToken(userId: string, id: string, now = new Date()): Promise<{ kind: string; name: string } | null> {
  const row = await prisma.api_tokens.findFirst({ where: { id, user_id: userId }, select: { kind: true, name: true, revoked_at: true } });
  if (!row) return null;
  if (!row.revoked_at) await prisma.api_tokens.update({ where: { id }, data: { revoked_at: now } });
  return { kind: row.kind, name: row.name };
}
