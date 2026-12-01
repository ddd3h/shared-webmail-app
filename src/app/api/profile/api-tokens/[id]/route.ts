import { NextRequest, NextResponse } from 'next/server';
import { getSession, requireAuth } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { revokeApiToken } from '@/lib/api-token-server';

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
