import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MATTERMOST_PREVIEW_DEFAULT_TTL_DAYS,
  appBaseUrl,
  buildMattermostPreviewUrl,
  clipText,
  createMattermostPreviewToken,
  escapeHtml,
  mattermostPreviewTtlDays,
  parseMattermostPreviewRules,
  renderMattermostPreviewHtml,
  verifyMattermostPreviewToken
} from '@/lib/mattermost-preview';
import { isMattermostBotUserAgent, isMattermostPreviewPath, mattermostThreadIdFromPath } from '@/lib/mattermost-preview-ua';

const SECRET = 'test-preview-secret-0123456789abcdef';
const OTHER_SECRET = 'other-preview-secret-0123456789abcdef';
const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_700_000_000_000;

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('MATTERMOST_PREVIEW_SECRET', SECRET);
  vi.stubEnv('SESSION_SECRET', '');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://mail.example.com/');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('preview token', () => {
  it('thread と有効期限を署名し、検証で同じ値を返す', () => {
    const token = createMattermostPreviewToken('t1', { now: NOW });
    expect(token).toBeTruthy();
    expect(verifyMattermostPreviewToken(token!, NOW + 1000)).toEqual({
      threadId: 't1',
      expiresAt: NOW + MATTERMOST_PREVIEW_DEFAULT_TTL_DAYS * DAY
    });
  });

  it('本文か署名を1文字でも変えると通らない', () => {
    const token = createMattermostPreviewToken('t1', { now: NOW })!;
    const [body, signature] = token.split('.');
    expect(verifyMattermostPreviewToken(`${body}x.${signature}`, NOW)).toBeNull();
    expect(verifyMattermostPreviewToken(`${body}.${signature.slice(0, -1)}A`, NOW)).toBeNull();
  });

  it('base64urlの最後の予備ビットだけを変えた別表記も通さない', () => {
    const token = createMattermostPreviewToken('t1', { now: NOW })!;
    const [body, signature] = token.split('.');
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const last = alphabet.indexOf(signature[signature.length - 1]);
    const alternate = alphabet[(last & 0b111100) | ((last + 1) & 0b11)];
    const variant = `${body}.${signature.slice(0, -1)}${alternate}`;
    expect(variant).not.toBe(token);
    expect(verifyMattermostPreviewToken(variant, NOW + 1000)).toBeNull();
  });

  it('別の鍵で作った・署名が壊れている・形式が違うものは通らない', () => {
    const token = createMattermostPreviewToken('t1', { now: NOW })!;
    expect(verifyMattermostPreviewToken(token, NOW + 1000)).not.toBeNull();

    vi.stubEnv('MATTERMOST_PREVIEW_SECRET', OTHER_SECRET);
    expect(verifyMattermostPreviewToken(token, NOW + 1000)).toBeNull();

    expect(verifyMattermostPreviewToken('', NOW)).toBeNull();
    expect(verifyMattermostPreviewToken('a.b.c', NOW)).toBeNull();
    expect(verifyMattermostPreviewToken('x'.repeat(600), NOW)).toBeNull();
  });

  it('有効期限を過ぎると通らない（境界は期限ちょうど）', () => {
    const token = createMattermostPreviewToken('t1', { now: NOW })!;
    const expiresAt = NOW + MATTERMOST_PREVIEW_DEFAULT_TTL_DAYS * DAY;
    expect(verifyMattermostPreviewToken(token, expiresAt - 1)).not.toBeNull();
    expect(verifyMattermostPreviewToken(token, expiresAt)).toBeNull();
  });

  it('本番で鍵が無ければ作らない（安全側）', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('MATTERMOST_PREVIEW_SECRET', '');
    vi.stubEnv('SESSION_SECRET', '');
    expect(createMattermostPreviewToken('t1')).toBeNull();
    expect(buildMattermostPreviewUrl('t1', 'https://mail.example.com')).toBe('https://mail.example.com/threads/t1');
  });

  it('開発用の固定鍵は本番では使わない', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('MATTERMOST_PREVIEW_SECRET', '');
    vi.stubEnv('SESSION_SECRET', 'dev-secret-at-least-32-chars-long!!');
    expect(createMattermostPreviewToken('t1')).toBeNull();
  });

  it('不正な thread id は署名しない', () => {
    expect(createMattermostPreviewToken('../etc/passwd', { now: NOW })).toBeNull();
    expect(createMattermostPreviewToken('', { now: NOW })).toBeNull();
  });
});

describe('preview URL', () => {
  it('共有用URLは /share/mattermost/<token> で、token がその thread を指す', () => {
    const url = buildMattermostPreviewUrl('t1', 'https://mail.example.com/');
    expect(url.startsWith('https://mail.example.com/share/mattermost/')).toBe(true);
    const token = url.slice('https://mail.example.com/share/mattermost/'.length);
    expect(verifyMattermostPreviewToken(token, Date.now())?.threadId).toBe('t1');
  });

  it('http(s)以外のベースURLは使わない（javascript: など）', () => {
    expect(buildMattermostPreviewUrl('t1', 'javascript:alert(1)').startsWith('/share/mattermost/')).toBe(true);
    expect(buildMattermostPreviewUrl('t1', 'not a url').startsWith('/share/mattermost/')).toBe(true);
  });

  it('有効期限の設定は1〜365日だけ受け付ける', () => {
    expect(mattermostPreviewTtlDays({ NODE_ENV: 'test', MATTERMOST_PREVIEW_TTL_DAYS: '7' })).toBe(7);
    expect(mattermostPreviewTtlDays({ NODE_ENV: 'test', MATTERMOST_PREVIEW_TTL_DAYS: '365' })).toBe(365);
    for (const value of ['0', '366', '-1', '1.5', 'abc', '']) {
      expect(mattermostPreviewTtlDays({ NODE_ENV: 'test', MATTERMOST_PREVIEW_TTL_DAYS: value })).toBe(
        MATTERMOST_PREVIEW_DEFAULT_TTL_DAYS
      );
    }
  });

  it('アプリのベースURLは設定を優先し、末尾の / を落とす', () => {
    expect(appBaseUrl('http://internal:3000/x', { NODE_ENV: 'test', NEXT_PUBLIC_APP_URL: 'https://mail.example.com/' })).toBe(
      'https://mail.example.com'
    );
    expect(appBaseUrl('http://internal:3000/x', { NODE_ENV: 'test' })).toBe('http://internal:3000');
  });
});

describe('preview rules', () => {
  it('IPと狭いCIDRだけを受け付け、広すぎる範囲・不正な値は捨てる', () => {
    const rules = parseMattermostPreviewRules(`
      192.168.10.20
      10.0.0.0/24
      0.0.0.0/0
      10.0.0.0/8
      172.16.0.0/15
      ::1
      nope
      # comment
      203.0.113.7
    `);
    expect(rules).toEqual(['192.168.10.20', '10.0.0.0/24', '::1', '203.0.113.7']);
    expect(parseMattermostPreviewRules('')).toEqual([]);
    expect(parseMattermostPreviewRules(null)).toEqual([]);
  });
});

describe('preview card', () => {
  it('件名・説明・URLをHTMLとして逃がす', () => {
    const html = renderMattermostPreviewHtml({
      title: '<b>請求書</b> & "至急"',
      description: '<script>alert(1)</script>',
      url: 'https://mail.example.com/share/mattermost/x?y=1&z=2',
      threadUrl: 'https://mail.example.com/threads/t1',
      imageUrl: 'https://mail.example.com/icon-512.png'
    });
    expect(html).toContain('<meta property="og:title" content="&lt;b&gt;請求書&lt;/b&gt; &amp; &quot;至急&quot;" />');
    expect(html).toContain('<meta property="og:description" content="&lt;script&gt;alert(1)&lt;/script&gt;" />');
    expect(html).toContain('https://mail.example.com/share/mattermost/x?y=1&amp;z=2');
    expect(html).toContain('<meta property="og:image" content="https://mail.example.com/icon-512.png" />');
    expect(html).not.toContain('<script>');
  });

  it('画像が無ければ og:image を出さない', () => {
    const html = renderMattermostPreviewHtml({
      title: '件名',
      description: '説明',
      url: 'https://mail.example.com/share/mattermost/x',
      threadUrl: 'https://mail.example.com/threads/t1',
      imageUrl: null
    });
    expect(html).not.toContain('og:image');
  });

  it('改行・制御文字・双方向制御文字を1行にし、長さを制限する', () => {
    expect(clipText('  請求書\n\t<至急>  \u202Eabc ', 50)).toBe('請求書 <至急> abc');
    const clipped = clipText('あ'.repeat(10), 3);
    expect(Array.from(clipped)).toEqual(['あ', 'あ', 'あ', '…']);
  });

  it('HTMLの特殊文字を逃がす', () => {
    expect(escapeHtml(`<&>"'`)).toBe('&lt;&amp;&gt;&quot;&#39;');
  });
});

describe('Mattermost only', () => {
  it('Mattermost-Bot の User-Agent だけを受け付ける', () => {
    expect(isMattermostBotUserAgent('Mattermost-Bot/1.1')).toBe(true);
    expect(isMattermostBotUserAgent('Mattermost-Bot/2.0 (link preview)')).toBe(true);
    for (const ua of ['Mattermost-Bot', 'MattermostBot/1.1', 'Slackbot-LinkExpanding 1.0', '', null]) {
      expect(isMattermostBotUserAgent(ua), String(ua)).toBe(false);
    }
  });

  it('プレビュー用のパスだけを公開パスとして扱う', () => {
    expect(isMattermostPreviewPath('/share/mattermost/abc')).toBe(true);
    expect(isMattermostPreviewPath('/share/mattermost/')).toBe(true);
    expect(isMattermostPreviewPath('/threads/t1')).toBe(false);
    expect(isMattermostPreviewPath('/share/other/abc')).toBe(false);
  });

  it('通常の /threads/<id> だけをプレビューに書き換える', () => {
    expect(mattermostThreadIdFromPath('/threads/t1')).toBe('t1');
    expect(mattermostThreadIdFromPath('/threads/t1/')).toBe('t1');
    expect(mattermostThreadIdFromPath('/threads/cmvkfay9n0yrvbiarbmvxxcns')).toBe('cmvkfay9n0yrvbiarbmvxxcns');
    for (const path of ['/threads', '/threads/', '/threads/t1/extra', '/threads/../admin', '/share/mattermost/t1']) {
      expect(mattermostThreadIdFromPath(path), path).toBeNull();
    }
  });
});
