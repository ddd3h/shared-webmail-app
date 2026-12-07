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
  renderMattermostPreviewHtml,
  verifyMattermostPreviewToken
} from '@/lib/mattermost-preview';
import { isMattermostBotUserAgent } from '@/lib/mattermost-preview-ua';

// GET /share/mattermost/<token>
//
// The only URL that answers with Open Graph tags. It is reached by Mattermost's link-preview crawler, not by a
// person's browser: a valid token, Mattermost's User-Agent, and an address from MATTERMOST_PREVIEW_ALLOWED_IPS are
// all required. A browser gets a 302 to the ordinary (login-protected) thread page; everything else gets 404.
// The card contains the subject, mailbox and sender only — never the body or attachments.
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

function notFound(): NextResponse {
  return new NextResponse('Not Found', {
    status: 404,
    headers: { ...commonHeaders, 'Content-Type': 'text/plain; charset=utf-8' }
  });
}

function tooManyRequests(retryAfterSec: number): NextResponse {
  return new NextResponse('Too Many Requests', {
    status: 429,
    headers: {
      ...commonHeaders,
      'Content-Type': 'text/plain; charset=utf-8',
      'Retry-After': String(Math.max(1, retryAfterSec))
    }
  });
}

function noteRejected(ip: string, reason: string): void {
  const now = Date.now();
  const key = `${ip}|${reason}`;
  if (now - (rejectedAt.get(key) ?? 0) < REJECTION_LOG_MS) return;
  if (rejectedAt.size > 500) rejectedAt.clear();
  rejectedAt.set(key, now);
  // Never log the token: it is the capability for this preview.
  console.warn(`[mattermost-preview] rejected ${reason} ip=${ip}`);
}

/** A person following the link, as against a script or a link-preview crawler. */
function isBrowserNavigation(req: NextRequest): boolean {
  const mode = req.headers.get('sec-fetch-mode');
  if (mode) return mode === 'navigate';
  const accept = req.headers.get('accept') || '';
  const userAgent = req.headers.get('user-agent') || '';
  return accept.includes('text/html') && /Mozilla\/5\.0/i.test(userAgent);
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ip = clientIpFrom(name => req.headers.get(name));
  const limit = checkRateLimit(`mattermost-preview:${ip}`, RATE_LIMIT, RATE_WINDOW_MS);
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSec);

  const preview = verifyMattermostPreviewToken(token);
  if (!preview) return notFound();

  if (!isMattermostBotUserAgent(req.headers.get('user-agent'))) {
    if (!isBrowserNavigation(req)) return notFound();
    return new NextResponse(null, {
      status: 302,
      headers: {
        ...commonHeaders,
        Location: `/threads/${encodeURIComponent(preview.threadId)}`
      }
    });
  }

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
    return notFound();
  }
  if (!matchesAny(ip, allowed)) {
    noteRejected(ip, 'address_not_allowed');
    return notFound();
  }

  let thread: {
    id: string;
    subject: string;
    mailbox: { type: string; display_name: string };
    messages: { from_name: string | null; from_email: string }[];
  } | null = null;
  try {
    thread = await prisma.threads.findUnique({
      where: { id: preview.threadId },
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
    return notFound();
  }
  // Personal mail is not put into Mattermost previews, even if a token was made for it by mistake.
  if (!thread || thread.mailbox.type !== 'team') return notFound();

  const first = thread.messages[0];
  const sender = first ? first.from_name || first.from_email : '';
  const description = [
    '共有メール',
    clipText(thread.mailbox.display_name, 120),
    sender ? `送信者: ${clipText(sender, 120)}` : ''
  ].filter(Boolean).join(' · ');

  const base = appBaseUrl(req.url);
  const threadPath = `/threads/${encodeURIComponent(thread.id)}`;
  const html = renderMattermostPreviewHtml({
    title: clipText(thread.subject, 160) || '(件名なし)',
    description,
    url: base ? `${base}${req.nextUrl.pathname}` : req.nextUrl.pathname,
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
