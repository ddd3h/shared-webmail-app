import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { checkRateLimit, getClientIp, isOverLimit } from '@/lib/rate-limit';
import { recordSecurityEvent } from '@/lib/security-events';
import { clientCredentials, readBodyUpTo, secretMatches } from '@/lib/sso';
import { redeemCode } from '@/lib/sso-server';

const FAIL_LIMIT = 20; // wrong secrets per address and minute
const HEADERS = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };
const refuse = (status: number, error: string, extra: Record<string, string> = {}) => NextResponse.json({ error }, { status, headers: { ...HEADERS, ...extra } });

// POST /api/sso/token - the server of an in-house app trades the one-time code for the ID token. Never called by a browser.
export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const failKey = `sso-token-fail:${ip}`;
  if (isOverLimit(failKey, FAIL_LIMIT)) return refuse(429, 'temporarily_unavailable', { 'Retry-After': '60' });
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/x-www-form-urlencoded')) return refuse(400, 'invalid_request');
  const body = await readBodyUpTo(req.body, 20_000); // (a real one is about 1 KB)
  if (body === null) return refuse(413, 'invalid_request');
  const form = new URLSearchParams(body);

  const cred = clientCredentials(req.headers.get('authorization'), form);
  const client = cred && await prisma.sso_clients.findUnique({ where: { id: cred.id }, select: { id: true, name: true, active: true, secret_hash: true } });
  if (!client || !secretMatches(cred.secret, client.secret_hash) || !client.active) {
    if (checkRateLimit(failKey, FAIL_LIMIT, 60_000).remaining === 0) await recordSecurityEvent({ type: 'sso_client_failures', severity: 'warn', ip, detail: { client_id: cred?.id.slice(0, 60) ?? null } });
    return refuse(401, 'invalid_client', { 'WWW-Authenticate': 'Basic realm="sso"' });
  }
  if (form.get('grant_type') !== 'authorization_code') return refuse(400, 'unsupported_grant_type');
  const code = form.get('code'), redirectUri = form.get('redirect_uri'), verifier = form.get('code_verifier');
  if (!code || !redirectUri || !verifier) return refuse(400, 'invalid_request');

  const tokens = await redeemCode(client.id, code, redirectUri, verifier);
  if (!tokens) return refuse(400, 'invalid_grant');
  return NextResponse.json(tokens, { headers: HEADERS });
}
