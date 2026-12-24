import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { freshLoginRequired, getSession, requireAuth } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { recentAuthOrResponse } from '@/lib/reauth';
import { validateAllowedIps, validateScopes } from '@/lib/api-token';
import { issueApiToken, listApiTokens } from '@/lib/api-token-server';
import { disabledScopeFeatures } from '@/lib/features';

const schema = z.object({
  scopes: z.array(z.string().max(40)).min(1).max(20),
  name: z.string().trim().min(1).max(50),
  allowed_ips: z.array(z.string().max(64)).max(50).default([]),
});

// GET /api/profile/api-tokens - the caller's own tokens (never the token itself: only its first characters)
export async function GET() {
  const session = await getSession();
  requireAuth(session);
  return NextResponse.json({ items: await listApiTokens(session.userId) }, { headers: { 'Cache-Control': 'no-store' } });
}

// POST /api/profile/api-tokens - issue a token with the scopes it may use. The token is in this answer only. Needs a recent password (the screen asks for it).
export async function POST(req: NextRequest) {
  const session = await getSession();
  requireAuth(session);
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  const scopes = validateScopes(parsed.data.scopes);
  if (!scopes.ok) return NextResponse.json({ error: 'invalid_scopes' }, { status: 400 });
  // 機能セットで使えない機能（経費・出張）のスコープは発行できない（docs/38）
  const off = disabledScopeFeatures(session.features ?? [], scopes.scopes);
  if (off.length > 0) return NextResponse.json({ error: 'feature_disabled', feature: off[0] }, { status: 403 });
  const ips = validateAllowedIps(parsed.data.allowed_ips);
  if (!ips.ok) return NextResponse.json({ error: 'invalid_allowed_ips' }, { status: 400 });
  // a session made by the app's device key (no password typed) cannot hand out a new way in
  const resumed = freshLoginRequired(session);
  if (resumed) return resumed;
  const stale = await recentAuthOrResponse();
  if (stale) return stale;

  const r = await issueApiToken(session.userId, { scopes: scopes.scopes, name: parsed.data.name, allowed_ips: ips.ips });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 });
  await logAudit({
    actorUserId: session.userId, actionType: 'api_token_create', targetType: 'api_tokens', targetId: r.item.id,
    metadata: { scopes: r.item.scopes, name: r.item.name, prefix: r.item.prefix, allowed_ips: r.item.allowed_ips },
  });
  return NextResponse.json({ token: r.token, item: r.item }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}
