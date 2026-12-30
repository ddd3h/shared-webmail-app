import { NextRequest, NextResponse } from 'next/server';
import { logAudit } from '@/lib/audit';
import { prisma } from '@/lib/db';
import { adminActor, forbidden } from '@/lib/finance-guard';
import { recentAuthOrResponse } from '@/lib/reauth';
import { accessLists, clientProblem, clientSchema } from '@/lib/sso-admin';
import { endForbiddenLogins } from '@/lib/sso-server';

// PUT /api/admin/sso/clients/:id - change an app. Whoever may not use it any more is logged out of it at once.
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await adminActor();
  if (!actor) return forbidden();
  { const stale = await recentAuthOrResponse(); if (stale) return stale; }
  const parsed = clientSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: clientProblem(parsed.error) }, { status: 400 });
  const d = parsed.data;
  if (!(await prisma.sso_clients.count({ where: { id } }))) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  const { units, users } = await accessLists(d);
  await prisma.sso_clients.update({
    where: { id },
    data: {
      name: d.name, redirect_uris: d.redirect_uris, logout_uri: d.logout_uri, access: d.access, active: d.active,
      units: { deleteMany: {}, create: units.map(unit_id => ({ unit_id })) }, users: { deleteMany: {}, create: users.map(user_id => ({ user_id })) },
    },
  });
  await logAudit({ actorUserId: actor.id, actionType: 'sso_client_update', targetType: 'sso_clients', targetId: id, metadata: { name: d.name, redirect_uris: d.redirect_uris, logout_uri: d.logout_uri, access: d.access, active: d.active, units, users } });
  const ended = await endForbiddenLogins().catch(e => { console.error('[sso] ending logins after a change failed', e); return 0; }); // (the job of the next minute tries again)
  return NextResponse.json({ ok: true, ended });
}

// DELETE /api/admin/sso/clients/:id - only an app that was stopped before (stopping is what logs its people out)
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await adminActor();
  if (!actor) return forbidden();
  { const stale = await recentAuthOrResponse(); if (stale) return stale; }
  const client = await prisma.sso_clients.findUnique({ where: { id }, select: { name: true, active: true } });
  if (!client) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  if (client.active) return NextResponse.json({ error: 'still_active' }, { status: 409 });
  await prisma.sso_clients.delete({ where: { id } });
  await logAudit({ actorUserId: actor.id, actionType: 'sso_client_delete', targetType: 'sso_clients', targetId: id, metadata: { name: client.name } });
  return NextResponse.json({ ok: true });
}
