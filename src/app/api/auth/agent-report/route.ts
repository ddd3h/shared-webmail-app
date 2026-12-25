import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { agentsAreStopped, holdForAgent, holdsAgain } from '@/lib/agent-hold';
import { AGENT_SIGNS } from '@/lib/agent-signals';
import { getSessionWhileHeld } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { recordSecurityEvent } from '@/lib/security-events';
import { loadSecurityPolicy } from '@/lib/security-settings';

const NO_STORE = { 'Cache-Control': 'no-store' };
const schema = z.object({ sign: z.enum(AGENT_SIGNS), path: z.string().max(200).optional() });

// POST /api/auth/agent-report - the page found an AI agent operating the browser (components/AgentGuard.tsx). The session of this browser is held
// (lib/agent-hold.ts); a report can only ever hold the reporter's own session. Also answered without a session (the login page):
// there is nothing to hold then, the page only closes itself.
//   enabled: is the stop switched on?  held: is this session held now?  signed_in: is there a session at all?
export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const limit = checkRateLimit(`agent-report:${ip}`, 120, 60_000);
  if (!limit.allowed) return NextResponse.json({ error: 'too_many_requests' }, { status: 429, headers: { ...NO_STORE, 'Retry-After': String(limit.retryAfterSec) } });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_body' }, { status: 400, headers: NO_STORE });
  const { sign } = parsed.data;
  const path = parsed.data.path?.split(/[?#]/)[0] ?? null;
  const answer = (a: { enabled: boolean; held: boolean; signed_in: boolean }) => NextResponse.json(a, { headers: NO_STORE });

  const live = await getSessionWhileHeld();
  if (!agentsAreStopped(await loadSecurityPolicy())) return answer({ enabled: false, held: false, signed_in: !!live });

  if (!live) {
    if (checkRateLimit(`agent-report-note:${ip}`, 1, 60_000).allowed) await recordSecurityEvent({ type: 'agent_blocked', severity: 'warn', ip, detail: { sign, path } });
    return answer({ enabled: true, held: false, signed_in: false });
  }

  const { sessionId, userId, email } = live.session;
  if (!live.agent) {
    const row = await prisma.sessions.findUnique({ where: { id: sessionId }, select: { agent_cleared_at: true } });
    if (!holdsAgain(sign, row?.agent_cleared_at ?? null)) return answer({ enabled: true, held: false, signed_in: true });
    if (await holdForAgent(sessionId)) await recordSecurityEvent({ type: 'agent_blocked', severity: 'warn', ip, userId, email, detail: { sign, path } });
  }
  return answer({ enabled: true, held: true, signed_in: true });
}
