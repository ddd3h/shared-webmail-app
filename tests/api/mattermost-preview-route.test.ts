import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/db', () => ({
  prisma: { threads: { findUnique: vi.fn() } }
}));
vi.mock('@/lib/settings', () => ({
  getSetting: vi.fn()
}));

import { prisma } from '@/lib/db';
import { getSetting } from '@/lib/settings';
import { resetRateLimit } from '@/lib/rate-limit';
import { createMattermostPreviewToken } from '@/lib/mattermost-preview';
import { GET } from '@/app/share/mattermost/[token]/route';
import { GET as THREAD_GET } from '@/app/share/mattermost/thread/[id]/route';

const SECRET = 'route-preview-secret-0123456789abcdef';
const APP = 'https://mail.example.com';
const ALLOWED_IP = '203.0.113.10';
const OTHER_IP = '198.51.100.20';
const DAY = 24 * 60 * 60 * 1000;

const thread = {
  id: 't1',
  subject: '<b>請求書</b> & "至急"',
  mailbox: { type: 'team', display_name: '営業部' },
  messages: [{ from_name: '山田', from_email: 'yamada@example.com', text_body: 'SECRET BODY' }]
};

function resetLimits() {
  resetRateLimit(`mattermost-preview:${ALLOWED_IP}`);
  resetRateLimit(`mattermost-preview:${OTHER_IP}`);
}

function request(
  path: string,
  opts: { ua?: string; ip?: string; browser?: boolean; accept?: string; secFetchMode?: string } = {}
): NextRequest {
  const headers: Record<string, string> = {
    'user-agent': opts.ua ?? 'Mattermost-Bot/1.1',
    'x-forwarded-for': opts.ip ?? ALLOWED_IP
  };
  if (opts.accept !== undefined) headers.accept = opts.accept;
  if (opts.secFetchMode !== undefined) headers['sec-fetch-mode'] = opts.secFetchMode;
  if (opts.browser) {
    headers['user-agent'] = opts.ua ?? 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36';
    headers['sec-fetch-mode'] = opts.secFetchMode ?? 'navigate';
    headers.accept = opts.accept ?? 'text/html,application/xhtml+xml';
  }
  return new NextRequest(`${APP}${path}`, { headers });
}

function call(token: string, opts: Parameters<typeof request>[1] = {}) {
  return GET(request(`/share/mattermost/${token}`, opts), { params: Promise.resolve({ token }) });
}

function threadCall(id = 't1', opts: Parameters<typeof request>[1] = {}) {
  return THREAD_GET(request(`/share/mattermost/thread/${id}`, opts), { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('MATTERMOST_PREVIEW_SECRET', SECRET);
  vi.stubEnv('NEXT_PUBLIC_APP_URL', APP);
  vi.stubEnv('TRUSTED_PROXY_COUNT', '1');
  resetLimits();
  (getSetting as any).mockResolvedValue(ALLOWED_IP);
  (prisma.threads.findUnique as any).mockResolvedValue(thread);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /share/mattermost/:token', () => {
  it('Mattermostから許可IPならOGPを返し、本文は載せない', async () => {
    const token = createMattermostPreviewToken('t1')!;
    const res = await call(token);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('vary')).toBe('User-Agent');
    expect(res.headers.get('x-robots-tag')).toContain('noindex');

    const html = await res.text();
    expect(html).toContain('<meta property="og:title" content="&lt;b&gt;請求書&lt;/b&gt; &amp; &quot;至急&quot;" />');
    expect(html).toContain('営業部');
    expect(html).toContain('送信者: 山田');
    expect(html).toContain(`${APP}/icon-512.png`);
    expect(html).not.toContain('SECRET BODY');
  });

  it('ブラウザで開いたら、ログイン保護されたスレッドへ302する（OGPは出さない）', async () => {
    const token = createMattermostPreviewToken('t1')!;
    const res = await call(token, { browser: true });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/threads/t1');
    expect(await res.text()).toBe('');
  });

  it('ブラウザ以外（curlなど）には何も返さない', async () => {
    const token = createMattermostPreviewToken('t1')!;
    const res = await call(token, { ua: 'curl/8.5.0' });
    expect(res.status).toBe(404);
  });

  it('Mattermostを名乗っても許可IPでなければ404', async () => {
    const token = createMattermostPreviewToken('t1')!;
    const res = await call(token, { ip: OTHER_IP });
    expect(res.status).toBe(404);
  });

  it('許可IPが空ならプレビューを出さない', async () => {
    (getSetting as any).mockResolvedValue('');
    const token = createMattermostPreviewToken('t1')!;
    expect((await call(token)).status).toBe(404);
  });

  it('個人メールボックスはプレビューしない', async () => {
    (prisma.threads.findUnique as any).mockResolvedValue({
      ...thread,
      mailbox: { type: 'personal', display_name: '個人' }
    });
    const token = createMattermostPreviewToken('t1')!;
    expect((await call(token)).status).toBe(404);
  });

  it('改ざんされた・期限切れのtokenは404', async () => {
    const token = createMattermostPreviewToken('t1')!;
    expect((await call(`${token.slice(0, -1)}x`)).status).toBe(404);

    const old = createMattermostPreviewToken('t1', { now: Date.now() - 40 * DAY })!;
    expect((await call(old)).status).toBe(404);
  });

  it('スレッドが無ければ404', async () => {
    (prisma.threads.findUnique as any).mockResolvedValue(null);
    const token = createMattermostPreviewToken('t1')!;
    expect((await call(token)).status).toBe(404);
  });
});

describe('GET /share/mattermost/thread/:id（通常のスレッドURLをMattermostが取りに来たとき）', () => {
  it('Mattermostから許可IPなら、tokenなしでもOGPを返す', async () => {
    const res = await threadCall();
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<meta property="og:title" content="&lt;b&gt;請求書&lt;/b&gt; &amp; &quot;至急&quot;" />');
    expect(html).toContain(`${APP}/icon-512.png`);
    expect(html).not.toContain('SECRET BODY');
  });

  it('ブラウザで開いたら通常のスレッドへ302する（OGPは出さない）', async () => {
    const res = await threadCall('t1', { browser: true });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/threads/t1');
  });

  it('Mattermostを名乗っても許可IPでなければ404', async () => {
    expect((await threadCall('t1', { ip: OTHER_IP })).status).toBe(404);
  });

  it('個人メールボックス・不正なIDは404', async () => {
    (prisma.threads.findUnique as any).mockResolvedValue({
      ...thread,
      mailbox: { type: 'personal', display_name: '個人' }
    });
    expect((await threadCall()).status).toBe(404);
    expect((await threadCall('../admin')).status).toBe(404);
  });
});
