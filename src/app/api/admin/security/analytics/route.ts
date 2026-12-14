import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { adminActor, forbidden } from '@/lib/finance-guard';
import { matchesAny } from '@/lib/cidr';
import { loadSecurityPolicy } from '@/lib/security-settings';
import {
  ANALYTICS_EVENT_TYPE_LIST,
  analyticsWindows,
  buildAttackAnalytics,
  type AnalyticsDays,
  type AttackAnalytics,
} from '@/lib/attack-analytics';

// GET /api/admin/security/analytics?days=7|30
// Attack trends and breakdowns for the last 7 or 30 Japan-time calendar days, compared with the period before.
// Attack detections are readable by admins only; session anomalies are a separate category from attacks.
export async function GET(req: NextRequest) {
  if (!(await adminActor())) return forbidden();
  const rawDays = req.nextUrl.searchParams.get('days');
  const days: AnalyticsDays = rawDays === '30' ? 30 : 7;
  const now = new Date();
  const { prevFrom } = analyticsWindows(now, days);
  const activeWhere = { OR: [{ expires_at: null }, { expires_at: { gt: now } }] };

  const [events, failedLogins, activeBlocks, permanentBlocks, policy] = await Promise.all([
    prisma.security_events.findMany({
      where: { type: { in: ANALYTICS_EVENT_TYPE_LIST }, created_at: { gte: prevFrom } },
      orderBy: { created_at: 'desc' },
      select: { id: true, type: true, severity: true, ip: true, email: true, detail: true, created_at: true },
    }),
    prisma.login_logs.findMany({
      where: { success: false, created_at: { gte: prevFrom } },
      orderBy: { created_at: 'desc' },
      select: { ip_address: true, email: true, failure_reason: true, country: true, created_at: true },
    }),
    prisma.ip_blocks.findMany({ where: activeWhere, select: { ip: true, source: true } }),
    prisma.ip_block_history.count({ where: { count: { gte: 2 } } }),
    loadSecurityPolicy(),
  ]);

  // An automatic block of a trusted address is kept as a record but does not apply (lib/ip-block.ts), so it is not
  // shown as an active block here either.
  const usableBlocks = activeBlocks.filter(b => b.source !== 'auto' || !matchesAny(b.ip, policy.trustedRules));

  const body: AttackAnalytics = buildAttackAnalytics({
    now,
    days,
    events,
    failedLogins,
    activeBlocks: usableBlocks,
    permanentBlocks,
  });
  return NextResponse.json(body);
}
