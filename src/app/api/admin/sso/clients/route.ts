import { NextRequest, NextResponse } from 'next/server';
import { logAudit } from '@/lib/audit';
import { prisma } from '@/lib/db';
import { adminActor, forbidden } from '@/lib/finance-guard';
import { recentAuthOrResponse } from '@/lib/reauth';
import { randomSecret, sha256Hex } from '@/lib/sso';
import { accessLists, clientProblem, clientSchema } from '@/lib/sso-admin';

// POST /api/admin/sso/clients - register an in-house app. The secret is in this answer, and never again.
export async function POST(req: NextRequest) {
  const actor = await adminActor();
  if (!actor) return forbidden();
  { const stale = await recentAuthOrResponse(); if (stale) return stale; } // decides who gets in where: a recent proof of who is asking
  const parsed = clientSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: clientProblem(parsed.error) }, { status: 400 });
  const d = parsed.data;
  const { units, users } = await accessLists(d);
  const secret = randomSecret('swa_app_');
  const made = await prisma.sso_clients.create({
    data: {
      name: d.name, redirect_uris: d.redirect_uris, logout_uri: d.logout_uri, access: d.access, active: d.active, secret_hash: sha256Hex(secret),
      units: { create: units.map(unit_id => ({ unit_id })) }, users: { create: users.map(user_id => ({ user_id })) },
    },
  });
  await logAudit({ actorUserId: actor.id, actionType: 'sso_client_create', targetType: 'sso_clients', targetId: made.id, metadata: { name: d.name, redirect_uris: d.redirect_uris, logout_uri: d.logout_uri, access: d.access, units, users } });
  return NextResponse.json({ ok: true, id: made.id, secret }, { status: 201 });
}
