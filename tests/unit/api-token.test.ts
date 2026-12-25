import { describe, expect, it } from 'vitest';
import { API_TOKEN_SCOPE_LIST, isApiTokenScope } from '@/lib/api-token-scopes';
import {
  PREFIX_LENGTH, TOKEN_IDLE_MS, generateToken, hashToken, decodePathSafe, ipAllowed, isExpired, isTokenPath, parseBearer,
  scopeFromPath, shouldTouch, tokenExpiresAt, tokenStatus, validateAllowedIps, validateScopes,
} from '@/lib/api-token';

const at = (iso: string) => new Date(iso);

describe('スコープの一覧', () => {
  it('経費申請と出張申請がある。知らないスコープは通さない', () => {
    expect(API_TOKEN_SCOPE_LIST.map(s => s.scope)).toEqual(['expenses', 'trips', 'mail', 'mail_send']);
    expect(isApiTokenScope('expenses')).toBe(true);
    expect(isApiTokenScope('trips')).toBe(true);
    expect(isApiTokenScope('evaluations')).toBe(false);
    expect(isApiTokenScope('toString')).toBe(false);
  });
});

describe('validateScopes', () => {
  it('重複を除き、1つ以上、知っているスコープだけを通す', () => {
    expect(validateScopes(['expenses', 'trips', 'expenses'])).toEqual({ ok: true, scopes: ['expenses', 'trips'] });
    expect(validateScopes([])).toEqual({ ok: false });
    expect(validateScopes(['expenses', 'evaluations'])).toEqual({ ok: false });
  });
});

describe('generateToken', () => {
  it('swa_ と43文字。ハッシュと先頭12文字が付く。毎回ちがう', () => {
    const a = generateToken();
    const b = generateToken();
    expect(a.token).toMatch(/^swa_[A-Za-z0-9_-]{43}$/);
    expect(a.hash).toBe(hashToken(a.token));
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.prefix).toBe(a.token.slice(0, PREFIX_LENGTH));
    expect(a.token).not.toBe(b.token);
  });
});

describe('parseBearer', () => {
  const t = generateToken().token;
  it('Bearer のトークンを取り出す（大文字小文字は問わない）', () => {
    expect(parseBearer(`Bearer ${t}`)).toBe(t);
    expect(parseBearer(`bearer ${t}`)).toBe(t);
  });
  it('発行済みの旧形式 swa_exp_... も受け付ける（移行後も使える）', () => {
    const old = `swa_exp_${'A'.repeat(43)}`;
    expect(parseBearer(`Bearer ${old}`)).toBe(old);
  });
  it('形がおかしいものは null', () => {
    for (const h of [null, '', 'Bearer', 'Bearer ', `Basic ${t}`, `Bearer ${t} extra`, 'Bearer swa_short', `Bearer ${t}x`]) {
      expect(parseBearer(h), JSON.stringify(h)).toBeNull();
    }
  });
});

describe('失効', () => {
  const created = at('2026-12-01T00:00:00Z');
  it('一度も使わなければ、発行から7日で失効する。ちょうど7日はまだ有効', () => {
    const t = { created_at: created, last_used_at: null };
    expect(tokenExpiresAt(t).getTime()).toBe(created.getTime() + TOKEN_IDLE_MS);
    expect(isExpired(t, new Date(created.getTime() + TOKEN_IDLE_MS))).toBe(false);
    expect(isExpired(t, new Date(created.getTime() + TOKEN_IDLE_MS + 1))).toBe(true);
  });
  it('使った日から7日で数える', () => {
    const used = at('2026-12-05T00:00:00Z');
    const t = { created_at: created, last_used_at: used };
    expect(isExpired(t, at('2026-12-11T23:59:59Z'))).toBe(false);
    expect(isExpired(t, at('2026-12-12T00:00:01Z'))).toBe(true);
  });
  it('状態: 取り消しが先、つぎに期限切れ', () => {
    const now = at('2026-12-20T00:00:00Z');
    expect(tokenStatus({ created_at: created, last_used_at: null, revoked_at: null }, now)).toBe('expired');
    expect(tokenStatus({ created_at: created, last_used_at: null, revoked_at: at('2026-12-02T00:00:00Z') }, now)).toBe('revoked');
    expect(tokenStatus({ created_at: now, last_used_at: null, revoked_at: null }, now)).toBe('active');
  });
  it('使用日時は60秒以上たってから書く', () => {
    const now = at('2026-12-01T00:01:00Z');
    expect(shouldTouch(null, now)).toBe(true);
    expect(shouldTouch(at('2026-12-01T00:00:30Z'), now)).toBe(false);
    expect(shouldTouch(at('2026-12-01T00:00:00Z'), now)).toBe(true);
  });
});

describe('接続元', () => {
  it('空行・重複を除く。読めない値や11件以上は ng', () => {
    expect(validateAllowedIps([' 203.0.113.5 ', '', '203.0.113.0/24', '203.0.113.5'])).toEqual({ ok: true, ips: ['203.0.113.5', '203.0.113.0/24'] });
    expect(validateAllowedIps(['example.com'])).toEqual({ ok: false });
    expect(validateAllowedIps(['10.0.0.0/33'])).toEqual({ ok: false });
    expect(validateAllowedIps(Array.from({ length: 11 }, (_, i) => `10.0.0.${i}`))).toEqual({ ok: false });
  });
  it('空ならどこからでも。条件があれば合うものだけ。unknown は通さない', () => {
    expect(ipAllowed('198.51.100.1', [])).toBe(true);
    expect(ipAllowed('203.0.113.9', ['203.0.113.0/24'])).toBe(true);
    expect(ipAllowed('198.51.100.1', ['203.0.113.0/24'])).toBe(false);
    expect(ipAllowed('unknown', ['203.0.113.0/24'])).toBe(false);
  });
});

describe('scopeFromPath', () => {
  it('/api/token/<scope>/... からスコープを取り出す', () => {
    expect(scopeFromPath('/api/token/expenses')).toBe('expenses');
    expect(scopeFromPath('/api/token/expenses/abc/review')).toBe('expenses');
    expect(scopeFromPath('/api/token/trips/reviews')).toBe('trips');
    expect(scopeFromPath('/api/token')).toBeNull();
    expect(scopeFromPath('/api/expenses')).toBeNull();
  });
  it('エンコードされたパスも、デコードしてから取り出す', () => {
    expect(scopeFromPath('/api/token%2Fexpenses/x')).toBe('expenses');
  });
});

describe('isTokenPath', () => {
  it('/api/token とその下。エンコードされていても見分ける', () => {
    for (const p of ['/api/token/expenses', '/api/token%2Fexpenses/a', '/api/%74oken/expenses', '/api/token']) expect(isTokenPath(p)).toBe(true);
  });
  it('似ているだけのパスは通り道ではない', () => {
    for (const p of ['/api/tokens', '/api/tokenX/a', '/API/token/expenses', '/api/expenses']) expect(isTokenPath(p)).toBe(false);
  });
  it('壊れた % があっても例外にならない', () => {
    expect(() => isTokenPath('/api/token/%E0%A4%A')).not.toThrow();
    expect(isTokenPath('/api/token/%E0%A4%A')).toBe(true);
    expect(decodePathSafe('/api/%E0%A4%A')).toBe('/api/%E0%A4%A');
  });
});
