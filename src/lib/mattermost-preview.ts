// Signed, short-lived links for Mattermost's link previews (OGP), and the pure helpers around them.
//
// A normal thread URL stays behind the login for people. Mattermost's own crawler is the one exception: the proxy
// sends its /threads/<id> request to the preview route (which checks the crawler and the allowed address), and the
// app's "Mattermostで議論" button posts a signed URL made here. The token carries the thread id and an expiry, signed
// with a key derived from SESSION_SECRET (or MATTERMOST_PREVIEW_SECRET). The preview itself contains the subject,
// the mailbox and the sender — never the mail body or attachments.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { isValidRule, parseRules } from '@/lib/cidr';
import { MATTERMOST_PREVIEW_PATH } from '@/lib/mattermost-preview-ua';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_TOKEN_MS = 366 * DAY_MS;
const MIN_SECRET_LENGTH = 32;
const KEY_CONTEXT = 'shared-webmail-app:mattermost-preview:v1';
// The same development fallback as lib/auth.ts. In production a real secret is required; signing with this one
// would let anybody who knows it make preview links. Reject it rather than trusting it.
const DEV_SECRET = 'dev-secret-at-least-32-chars-long!!';

export const MATTERMOST_PREVIEW_DEFAULT_TTL_DAYS = 30;

export type MattermostPreviewToken = { threadId: string; expiresAt: number };

function usableSecret(value: string | undefined): value is string {
  return !!value && value.length >= MIN_SECRET_LENGTH && value !== DEV_SECRET && !value.startsWith('CHANGE_ME');
}

/** The signing secret, or null in production when none is configured (fail closed: no preview link). */
function previewSecret(): string | null {
  const dedicated = process.env.MATTERMOST_PREVIEW_SECRET;
  if (usableSecret(dedicated)) return dedicated;
  const session = process.env.SESSION_SECRET;
  if (usableSecret(session)) return session;
  return process.env.NODE_ENV === 'production' ? null : DEV_SECRET;
}

function previewKey(): Buffer | null {
  const secret = previewSecret();
  return secret ? createHmac('sha256', secret).update(KEY_CONTEXT).digest() : null;
}

export function mattermostPreviewTtlDays(env: NodeJS.ProcessEnv = process.env): number {
  const value = Number(env.MATTERMOST_PREVIEW_TTL_DAYS);
  return Number.isInteger(value) && value >= 1 && value <= 365 ? value : MATTERMOST_PREVIEW_DEFAULT_TTL_DAYS;
}

/** A signed token for one thread, or null when no safe signing key is available. */
export function createMattermostPreviewToken(
  threadId: string,
  opts: { now?: number; ttlDays?: number } = {}
): string | null {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(threadId)) return null;
  const key = previewKey();
  if (!key) return null;

  const now = opts.now ?? Date.now();
  const wanted = opts.ttlDays;
  const ttlDays = wanted != null && Number.isInteger(wanted) && wanted >= 1 && wanted <= 365
    ? wanted
    : mattermostPreviewTtlDays();
  const expiresAt = now + ttlDays * DAY_MS;
  if (!Number.isSafeInteger(expiresAt)) return null;

  const body = Buffer.from(JSON.stringify({ v: 1, t: threadId, e: expiresAt }), 'utf8').toString('base64url');
  const signature = createHmac('sha256', key).update(body).digest('base64url');
  return `${body}.${signature}`;
}

/** Checks the signature and expiry. Returns null for anything altered, expired, or signed with another key. */
export function verifyMattermostPreviewToken(token: string, now = Date.now()): MattermostPreviewToken | null {
  if (typeof token !== 'string' || token.length < 10 || token.length > 512) return null;
  const key = previewKey();
  if (!key) return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, signature] = parts;
  if (!body || !signature) return null;

  const expected = createHmac('sha256', key).update(body).digest();
  let given: Buffer;
  try {
    given = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  // Require the canonical base64url spelling as well: base64url has spare bits in the last character, so a
  // non-canonical variant could decode to the same signature bytes and make one token look like several.
  if (given.length !== expected.length || given.toString('base64url') !== signature || !timingSafeEqual(given, expected)) {
    return null;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as { v?: unknown; t?: unknown; e?: unknown };
  if (p.v !== 1 || typeof p.t !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(p.t)) return null;
  if (!Number.isSafeInteger(p.e)) return null;
  const expiresAt = p.e as number;
  if (expiresAt <= now || expiresAt > now + MAX_TOKEN_MS) return null;
  return { threadId: p.t, expiresAt };
}

/** An http(s) base URL without its trailing slash; anything else becomes empty (a relative link, never `javascript:`). */
function safeBaseUrl(appUrl: string): string {
  const base = (appUrl || '').trim().replace(/\/+$/, '');
  try {
    const url = new URL(base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? base : '';
  } catch {
    return '';
  }
}

/** The link to post to Mattermost: the signed preview URL, or the ordinary (login-only) thread URL when signing is unavailable. */
export function buildMattermostPreviewUrl(threadId: string, appUrl: string): string {
  const base = safeBaseUrl(appUrl);
  const token = createMattermostPreviewToken(threadId);
  return token ? `${base}${MATTERMOST_PREVIEW_PATH}${token}` : `${base}/threads/${encodeURIComponent(threadId)}`;
}

/**
 * Addresses that may fetch previews. A range wider than /16 is ignored (almost the whole internet would be allowed);
 * an empty result disables previews entirely.
 */
export function parseMattermostPreviewRules(raw: string | null | undefined): string[] {
  return parseRules(raw ?? '').filter(rule => {
    if (!isValidRule(rule)) return false;
    const bits = rule.split('/')[1];
    if (bits === undefined) return true;
    const prefix = Number(bits);
    return Number.isInteger(prefix) && prefix >= 16 && prefix <= 32;
  });
}

/** One line, no control/bidi characters, at most `max` Unicode code points. */
export function clipText(value: unknown, max: number): string {
  const flat = String(value ?? '')
    .replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(flat);
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : flat;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, c => HTML_ESCAPES[c] ?? c);
}

export type MattermostPreviewCard = {
  title: string;
  description: string;
  url: string;
  threadUrl: string;
  imageUrl?: string | null;
  siteName?: string;
};

/** The small page Mattermost parses. It has no script and no data beyond the card fields. */
export function renderMattermostPreviewHtml(card: MattermostPreviewCard): string {
  const title = escapeHtml(card.title || '(件名なし)');
  const description = escapeHtml(card.description || '共有メールのスレッド');
  const url = escapeHtml(card.url);
  const threadUrl = escapeHtml(card.threadUrl);
  const siteName = escapeHtml(card.siteName || '共有メールワークスペース');
  const image = card.imageUrl ? escapeHtml(card.imageUrl) : '';
  const imageTags = image
    ? `
    <meta property="og:image" content="${image}" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:width" content="512" />
    <meta property="og:image:height" content="512" />
    <meta property="og:image:alt" content="${siteName}" />`
    : '';

  return `<!DOCTYPE html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow, noarchive, nosnippet, noimageindex, noai, noimageai" />
    <meta name="referrer" content="no-referrer" />
    <title>${title}</title>
    <meta name="description" content="${description}" />
    <meta property="og:type" content="article" />
    <meta property="og:site_name" content="${siteName}" />
    <meta property="og:locale" content="ja_JP" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${url}" />${imageTags}
  </head>
  <body>
    <p>${siteName}のスレッド</p>
    <p><a href="${threadUrl}">スレッドを開く</a></p>
  </body>
</html>`;
}

/** The public base URL of this app, used for the image and the link in the card. */
export function appBaseUrl(requestUrl: string, env: NodeJS.ProcessEnv = process.env): string {
  const configured = (env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === 'http:' || url.protocol === 'https:') return configured;
    } catch {
      // not a URL: fall back to the request's origin
    }
  }
  try {
    return new URL(requestUrl).origin;
  } catch {
    return '';
  }
}
