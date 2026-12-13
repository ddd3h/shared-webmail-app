import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { adminActor, forbidden } from '@/lib/finance-guard';
import { serializeLogin } from '@/lib/security-view';
import { matchesAny } from '@/lib/cidr';
import { loadSecurityPolicy } from '@/lib/security-settings';
import { pageWindow, parsePaging } from '@/lib/pagination';

const DAY_MS = 24 * 3600 * 1000;
const TOP = 8;

// GET /api/admin/security/overview[?lite=1][&page=1&pageSize=50] - the last 24 hours at a glance: failed logins by address and by account, what was blocked.
// The counts and the "top" lists are made by the database (a grouped count each, from the success+created_at index), not by reading rows.
// The blocked addresses are paged (newest first) because an address that is blocked again and again piles up.
// `lite=1` is what the overview screen asks for; without it the answer also carries the accounts and the latest logins (older callers).
export async function GET(req: NextRequest) {
  if (!(await adminActor())) return forbidden();
  const params = req.nextUrl.searchParams;
  const lite = params.get('lite') === '1';
  const since = new Date(Date.now() - DAY_MS);
  const failedSince = { success: false, created_at: { gt: since } };
  const now = new Date();
  const activeBlocks = { OR: [{ expires_at: null }, { expires_at: { gt: now } }] };

  const { trustedRules } = await loadSecurityPolicy();
  const [byResult, topIps, topAccounts, events, blocksTotal, lockedCount, sessions] = await Promise.all([
    prisma.login_logs.groupBy({ by: ['success'], where: { created_at: { gt: since } }, _count: { _all: true } }), // successes and failures in one query
    prisma.login_logs.groupBy({ by: ['ip_address'], where: failedSince, _count: { _all: true }, orderBy: { _count: { ip_address: 'desc' } }, take: TOP }),
    prisma.login_logs.groupBy({ by: ['email'], where: failedSince, _count: { _all: true }, orderBy: { _count: { email: 'desc' } }, take: TOP }),
    prisma.security_events.findMany({ orderBy: { created_at: 'desc' }, take: 50 }),
    prisma.ip_blocks.count({ where: activeBlocks }),
    prisma.users.count({ where: { locked_at: { not: null } } }),
    prisma.sessions.count({ where: { expires_at: { gt: now } } }),
  ]);

  const { page: wantedBlocksPage, pageSize: blocksPageSize } = parsePaging(params);
  const blocksWindow = pageWindow(wantedBlocksPage, blocksTotal, blocksPageSize);
  const blocks = await prisma.ip_blocks.findMany({
    where: activeBlocks,
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }], // id breaks ties, so a row never shows on two pages
    skip: blocksWindow.skip,
    take: blocksWindow.take,
  });

  const count = (ok: boolean) => byResult.find(r => r.success === ok)?._count._all ?? 0;
  const body = {
    summary: { failed_24h: count(false), succeeded_24h: count(true), active_sessions: sessions, blocked: blocksTotal, locked: lockedCount },
    top_ips: topIps.map(r => ({ key: r.ip_address, count: r._count._all })),
    top_accounts: topAccounts.map(r => ({ key: r.email, count: r._count._all })),
    events: events.map(e => ({ id: e.id, type: e.type, severity: e.severity, ip: e.ip, email: e.email, detail: e.detail ? JSON.parse(e.detail) : null, at: e.created_at })),
    // an automatic block of a trusted address stays listed (it happened) but does not apply (lib/ip-block.ts)
    blocks: blocks.map(b => ({ id: b.id, ip: b.ip, reason: b.reason, source: b.source, expires_at: b.expires_at, created_at: b.created_at, trusted: b.source === 'auto' && matchesAny(b.ip, trustedRules) })),
    blocks_total: blocksTotal,
    blocks_page: blocksWindow.page,
    blocks_pages: blocksWindow.pages,
  };
  if (lite) return NextResponse.json(body);

  const [locked, people, passkeys, recent] = await Promise.all([
    prisma.users.findMany({ where: { locked_at: { not: null } }, select: { id: true, name: true, email: true, locked_at: true } }),
    prisma.users.findMany({ orderBy: { created_at: 'asc' }, select: { id: true, name: true, email: true, totp_enabled_at: true } }),
    prisma.passkey_credentials.groupBy({ by: ['user_id'], _count: { _all: true } }),
    prisma.login_logs.findMany({ orderBy: { created_at: 'desc' }, take: 30, include: { user: { select: { name: true } } } }),
  ]);
  const keys = new Map(passkeys.map(p => [p.user_id, p._count._all]));
  return NextResponse.json({
    ...body,
    locked,
    // who can log in how: an authenticator app (2FA) and/or passkeys. Nobody without either can use a password login while 2FA is required.
    people: people.map(p => ({ id: p.id, name: p.name, email: p.email, mfa: !!p.totp_enabled_at, passkeys: keys.get(p.id) ?? 0 })),
    recent_logins: recent.map(l => ({ ...serializeLogin(l), email: l.email, name: l.user?.name ?? null })),
  });
}
