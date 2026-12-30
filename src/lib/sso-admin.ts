// The 社内アプリ screen of the administrators (docs/40): what may be registered, and what the screen shows.
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { listPeople } from '@/lib/rbac';
import { MAX_REDIRECT_URIS, isAppUrl, ssoIssuer } from '@/lib/sso';

const appUrl = z.string().trim().refine(isAppUrl);
export const clientSchema = z.object({
  name: z.string().trim().min(1).max(50),
  redirect_uris: z.array(appUrl).min(1).max(MAX_REDIRECT_URIS).transform(l => [...new Set(l)]),
  logout_uri: z.union([z.literal(''), appUrl]).nullish().transform(v => v || null),
  access: z.enum(['everyone', 'restricted']),
  unit_ids: z.array(z.string().max(60)).max(500).default([]),
  user_ids: z.array(z.string().max(60)).max(1000).default([]),
  active: z.boolean().default(true),
});
export type ClientInput = z.infer<typeof clientSchema>;

/** Which part of the form is wrong, for the message on the screen. */
export const clientProblem = (e: z.ZodError) => {
  const at = String(e.issues[0]?.path[0] ?? '');
  return at === 'redirect_uris' ? 'invalid_redirect_uris' : at === 'logout_uri' ? 'invalid_logout_uri' : 'invalid_body';
};

/** The 部署 and people of the list that really exist; none for an app that everyone may use. */
export async function accessLists(d: ClientInput): Promise<{ units: string[]; users: string[] }> {
  if (d.access === 'everyone') return { units: [], users: [] };
  const [units, users] = await Promise.all([
    prisma.org_units.findMany({ where: { id: { in: d.unit_ids } }, select: { id: true } }),
    prisma.users.findMany({ where: { id: { in: d.user_ids } }, select: { id: true } }),
  ]);
  return { units: units.map(u => u.id), users: users.map(u => u.id) };
}

export async function ssoOverview() {
  const [clients, units, people, logins, notes, key] = await Promise.all([
    prisma.sso_clients.findMany({ orderBy: { created_at: 'asc' }, include: { units: true, users: true } }),
    prisma.org_units.findMany({ select: { id: true, name: true, parent_id: true }, orderBy: [{ sort: 'asc' }, { name: 'asc' }] }),
    listPeople(),
    prisma.sso_grants.findMany({ where: { code_used_at: { not: null } }, orderBy: { created_at: 'desc' }, take: 30, select: { id: true, created_at: true, ended_at: true, client: { select: { name: true } }, user: { select: { name: true } } } }),
    prisma.sso_logouts.findMany({ where: { delivered_at: null, attempts: { gt: 0 } }, orderBy: { created_at: 'desc' }, take: 30, include: { client: { select: { name: true } } } }),
    prisma.sso_keys.findFirst({ where: { retired_at: null }, orderBy: { created_at: 'desc' }, select: { created_at: true } }),
  ]);
  const names = new Map((await prisma.users.findMany({ where: { id: { in: notes.map(n => n.user_id) } }, select: { id: true, name: true } })).map(u => [u.id, u.name]));
  return {
    issuer: ssoIssuer(),
    clients: clients.map(c => ({
      id: c.id, name: c.name, redirect_uris: c.redirect_uris, logout_uri: c.logout_uri, access: c.access, active: c.active, secret_set_at: c.secret_set_at,
      unit_ids: c.units.map(u => u.unit_id), user_ids: c.users.map(u => u.user_id),
    })),
    units, people,
    logins: logins.map(l => ({ id: l.id, at: l.created_at, ended: !!l.ended_at, app: l.client.name, person: l.user.name })),
    undelivered: notes.map(n => ({ id: n.id, at: n.created_at, app: n.client.name, person: names.get(n.user_id) ?? '（削除した人）', attempts: n.attempts, error: n.last_error, given_up: !!n.failed_at })),
    key_created_at: key?.created_at ?? null,
  };
}
