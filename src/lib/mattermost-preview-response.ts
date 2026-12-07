// Shared server-side answer for Mattermost's link-preview crawler.
//
// There are two ways in:
//  - /share/mattermost/<token>  — the signed link the app posts (expires; the normal, stronger path)
//  - /share/mattermost/thread/<id> — the internal target the proxy rewrites a normal /threads/<id> request
//    to when Mattermost itself asks for it. This is what makes a URL copied from the browser and pasted
//    into Mattermost unfurl. Both paths still require Mattermost's User-Agent and an address in
//    MATTERMOST_PREVIEW_ALLOWED_IPS; the card contains the subject, mailbox and sender, never the body.
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getSetting } from '@/lib/settings';
import { clientIpFrom } from '@/lib/client-ip';
import { matchesAny } from '@/lib/cidr';
import { checkRateLimit } from '@/lib/rate-limit';
import {
  appBaseUrl,
  clipText,
  parseMattermostPreviewRules,
  renderMattermostPreviewHtml
} from '@/lib/mattermost-preview';
import { isMattermostBotUserAgent } from '@/lib/mattermost-preview-ua';

const RATE_LIMIT = 120;
const RATE_WINDOW_MS = 60_000;
const REJECTION_LOG_MS = 10 * 60_000;

const commonHeaders = {
  'Cache-Control': 'no-store, max-age=0',
  'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet, noimageindex, noai, noimageai',
  'Referrer-Policy': 'no-referrer',
  Vary: 'User-Agent'
};

let lastNoAllowlistLogAt = 0;
const rejectedAt = new Map<string, number>();

export function mattermostPreviewNotFound(): NextResponse {
  return new NextResponse('Not Found', {
    status: 404,
    headers: { ...commonHeaders, 'Content-Type': 'text/plain; charset=utf-8' }
  });
}

export function mattermostPreviewTooManyRequests(retryAfterSec: number): NextResponse {
  return new NextResponse('Too Many Requests', {
    status: 429,
    headers: {
      ...commonHeaders,
      'Content-Type': 'text/plain; charset=utf-8',
      'Retry-After': String(Math.max(1, retryAfterSec))
    }
  });
}

/** A person following the link, as against a script or a link-preview crawler. */
export function isBrowserNavigation(req: NextRequest): boolean {
  const mode = req.headers.get('sec-fetch-mode');
  if (mode) return mode === 'navigate';
  const accept = req.headers.get('accept') || '';
  const userAgent = req.headers.get('user-agent') || '';
  return accept.includes('text/html') && /Mozilla\/5\.0/i.test(userAgent);
}

/** The ordinary thread page, for a person who opened one of the preview URLs in a browser. */
export function mattermostThreadRedirect(threadId: string): NextResponse {
  return new NextResponse(null, {
    status: 302,
    headers: {
      ...commonHeaders,
      Location: `/threads/${encodeURIComponent(threadId)}`
    }
  });
}

/** One rate limit for both preview routes, per address. */
export function mattermostPreviewRateLimit(ip: string): NextResponse | null {
  const limit = checkRateLimit(`mattermost-preview:${ip}`, RATE_LIMIT, RATE_WINDOW_MS);
  return limit.allowed ? null : mattermostPreviewTooManyRequests(limit.retryAfterSec);
}

function noteRejected(ip: string, reason: string): void {
  const now = Date.now();
  const key = `${ip}|${reason}`;
  if (now - (rejectedAt.get(key) ?? 0) < REJECTION_LOG_MS) return;
  if (rejectedAt.size > 500) rejectedAt.clear();
  rejectedAt.set(key, now);
  // Never log the token: it is the capability for a signed preview.
  console.warn(`[mattermost-preview] rejected ${reason} ip=${ip}`);
}

/**
 * The card itself. The caller has already checked the path/token; this checks the crawler and the
 * allowed address, then loads the thread and returns the Open Graph page (or 404).
 */
export async function mattermostPreviewResponse(
  req: NextRequest,
  opts: { threadId: string; canonicalPath?: string }
): Promise<NextResponse> {
  if (!isMattermostBotUserAgent(req.headers.get('user-agent'))) return mattermostPreviewNotFound();

  const ip = clientIpFrom(name => req.headers.get(name));
  let rawRules: string | null = null;
  try {
    rawRules = await getSetting('MATTERMOST_PREVIEW_ALLOWED_IPS');
  } catch {
    rawRules = null;
  }
  const allowed = parseMattermostPreviewRules(rawRules);
  if (allowed.length === 0) {
    if (Date.now() - lastNoAllowlistLogAt > 60_000) {
      lastNoAllowlistLogAt = Date.now();
      console.warn('[mattermost-preview] MATTERMOST_PREVIEW_ALLOWED_IPS is empty; previews are disabled');
    }
    return mattermostPreviewNotFound();
  }
  if (!matchesAny(ip, allowed)) {
    noteRejected(ip, 'address_not_allowed');
    return mattermostPreviewNotFound();
  }

  let thread: {
    id: string;
    subject: string;
    mailbox: { type: string; display_name: string };
    messages: { from_name: string | null; from_email: string }[];
  } | null = null;
  try {
    thread = await prisma.threads.findUnique({
      where: { id: opts.threadId },
      select: {
        id: true,
        subject: true,
        mailbox: { select: { type: true, display_name: true } },
        messages: {
          orderBy: { sent_at: 'asc' },
          take: 1,
          select: { from_name: true, from_email: true }
        }
      }
    });
  } catch {
    return mattermostPreviewNotFound();
  }
  // Personal mail is not put into Mattermost previews.
  if (!thread || thread.mailbox.type !== 'team') return mattermostPreviewNotFound();

  const first = thread.messages[0];
  const sender = first ? first.from_name || first.from_email : '';
  const description = [
    '共有メール',
    clipText(thread.mailbox.display_name, 120),
    sender ? `送信者: ${clipText(sender, 120)}` : ''
  ].filter(Boolean).join(' · ');

  const base = appBaseUrl(req.url);
  const threadPath = `/threads/${encodeURIComponent(thread.id)}`;
  const canonicalPath = opts.canonicalPath || threadPath;
  const html = renderMattermostPreviewHtml({
    title: clipText(thread.subject, 160) || '(件名なし)',
    description,
    url: base ? `${base}${canonicalPath}` : canonicalPath,
    threadUrl: base ? `${base}${threadPath}` : threadPath,
    imageUrl: base ? `${base}/icon-512.png` : null
  });

  return new NextResponse(html, {
    status: 200,
    headers: {
      ...commonHeaders,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Language': 'ja'
    }
  });
}
