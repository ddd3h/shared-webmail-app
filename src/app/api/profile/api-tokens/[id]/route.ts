import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { freshLoginRequired, getSession, requireAuth } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { recentAuthOrResponse } from '@/lib/reauth';
import { validateScopes } from '@/lib/api-token';
import { revokeApiToken, updateApiTokenScopes } from '@/lib/api-token-server';
import { disabledScopeFeatures } from '@/lib/features';

const patchSchema = z.object({
  scopes: z.array(z.string().max(40)).min(1).max(20),
});

// PATCH /api/profile/api-tokens/:id - change which scopes one of the caller's own live tokens allows.
// Granting access needs the same proof as issuing (a recent password; not an app auto-login session).
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const parsed = patchSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  const scopes = validateScopes(parsed.data.scopes);
  if (!scopes.ok) return NextResponse.json({ error: 'invalid_scopes' }, { status: 400 });
  const off = disabledScopeFeatures(session.features ?? [], scopes.scopes);
  if (off.length > 0) return NextResponse.json({ error: 'feature_disabled', feature: off[0] }, { status: 403 });
  const resumed = freshLoginRequired(session);
  if (resumed) return resumed;
  const stale = await recentAuthOrResponse();
  if (stale) return stale;

  const r = await updateApiTokenScopes(session.userId, id, scopes.scopes);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.error === 'not_found' ? 404 : 409 });
  await logAudit({
    actorUserId: session.userId, actionType: 'api_token_scopes_update', targetType: 'api_tokens', targetId: id,
    metadata: { scopes: r.item.scopes, previous_scopes: r.previous_scopes, name: r.item.name, prefix: r.item.prefix },
  });
  return NextResponse.json({ ok: true, item: r.item }, { headers: { 'Cache-Control': 'no-store' } });
}

// DELETE /api/profile/api-tokens/:id - revoke one of the caller's own tokens (no password needed: revoking only takes power away)
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const r = await revokeApiToken(session.userId, id);
  if (!r) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  await logAudit({ actorUserId: session.userId, actionType: 'api_token_revoke', targetType: 'api_tokens', targetId: id, metadata: r });
  return NextResponse.json({ ok: true });
}
