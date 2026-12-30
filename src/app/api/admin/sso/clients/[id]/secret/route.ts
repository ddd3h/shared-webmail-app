import { NextRequest, NextResponse } from 'next/server';
import { logAudit } from '@/lib/audit';
import { prisma } from '@/lib/db';
import { adminActor, forbidden } from '@/lib/finance-guard';
import { recentAuthOrResponse } from '@/lib/reauth';
import { randomSecret, sha256Hex } from '@/lib/sso';

// POST /api/admin/sso/clients/:id/secret - a new secret; the old one stops working at once
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await adminActor();
  if (!actor) return forbidden();
  { const stale = await recentAuthOrResponse(); if (stale) return stale; }
  const secret = randomSecret('swa_app_');
  const r = await prisma.sso_clients.updateMany({ where: { id }, data: { secret_hash: sha256Hex(secret), secret_set_at: new Date() } });
  if (r.count === 0) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  await logAudit({ actorUserId: actor.id, actionType: 'sso_client_secret', targetType: 'sso_clients', targetId: id });
  return NextResponse.json({ ok: true, secret });
}
