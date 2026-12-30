import { NextResponse } from 'next/server';
import { logAudit } from '@/lib/audit';
import { adminActor, forbidden } from '@/lib/finance-guard';
import { recentAuthOrResponse } from '@/lib/reauth';
import { rotateKeys } from '@/lib/sso-keys';

// POST /api/admin/sso/keys - sign with a new key from now on (the apps fetch it by themselves)
export async function POST() {
  const actor = await adminActor();
  if (!actor) return forbidden();
  { const stale = await recentAuthOrResponse(); if (stale) return stale; }
  const kid = await rotateKeys();
  await logAudit({ actorUserId: actor.id, actionType: 'sso_key_rotate', targetType: 'sso_keys', targetId: kid });
  return NextResponse.json({ ok: true });
}
