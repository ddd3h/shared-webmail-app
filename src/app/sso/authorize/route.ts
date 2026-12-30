import { NextRequest, NextResponse } from 'next/server';
import { logAudit } from '@/lib/audit';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { isRecent, provedAt } from '@/lib/reauth';
import { answerUrl, parseAuthorize, ssoIssuer } from '@/lib/sso';
import { canUseApp, createGrant } from '@/lib/sso-server';

const go = (url: string | URL) => NextResponse.redirect(url, { status: 303, headers: { 'Cache-Control': 'no-store' } });
const here = (path: string, q: Record<string, string>) => new URL(`${path}?${new URLSearchParams(q)}`, ssoIssuer());

// GET /sso/authorize - an in-house app sends the person here to log in. proxy.ts has already sent whoever is not logged in to the login screen
// (which brings them back here), so there is a person, except with prompt=none ("do not show anything").
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const id = q.getAll('client_id');
  const client = id.length === 1 ? await prisma.sso_clients.findUnique({ where: { id: id[0] }, select: { id: true, redirect_uris: true, active: true } }) : null;
  const r = parseAuthorize(q, client);
  if ('fatal' in r) {
    if (r.fatal) return go(here('/sso/error', { reason: r.reason }));
    return go(answerUrl(r.redirectUri, { error: r.error, error_description: r.description, state: r.state }));
  }

  const session = await getSession();
  const loginNeeded = !session || (r.proofWithinSec !== null && !isRecent(session, r.proofWithinSec / 60));
  if (loginNeeded) {
    if (r.silent) return go(answerUrl(r.redirectUri, { error: 'login_required', state: r.state }));
    return go(here('/login', { from: req.nextUrl.pathname + req.nextUrl.search, ...(session ? { reason: 'proof' } : {}) }));
  }

  if (!(await canUseApp(r.clientId, session.userId))) {
    await logAudit({ actorUserId: session.userId, actionType: 'sso_denied', targetType: 'sso_clients', targetId: r.clientId });
    if (r.silent) return go(answerUrl(r.redirectUri, { error: 'access_denied', state: r.state }));
    return go(here('/sso/error', { reason: 'not_allowed' }));
  }

  const code = await createGrant(r, { userId: session.userId, sessionId: session.sessionId, authTime: new Date(provedAt(session) || session.issuedAt || Date.now()) });
  await logAudit({ actorUserId: session.userId, actionType: 'sso_login', targetType: 'sso_clients', targetId: r.clientId });
  return go(answerUrl(r.redirectUri, { code, state: r.state }));
}
