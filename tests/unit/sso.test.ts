// @vitest-environment node
import { createHash } from 'crypto';
import { describe, expect, it } from 'vitest';
import {
  answerUrl, claimsFor, clientCredentials, isAppUrl, isSsoMachinePath, mayUse, nextLogoutTry, parseAuthorize, pkceMatches, readBodyUpTo, secretMatches, sha256Hex,
} from '@/lib/sso';
import { isSsoReturn, safeFrom } from '@/lib/safe-redirect';

const verifier = 'a'.repeat(43);
const challenge = createHash('sha256').update(verifier).digest('base64url');
const CLIENT = { id: 'app1', active: true, redirect_uris: ['https://app.example.co.jp/cb'] };
const query = (o: Record<string, string | null> = {}) => {
  const q = new URLSearchParams();
  const all = { client_id: 'app1', redirect_uri: CLIENT.redirect_uris[0], response_type: 'code', scope: 'openid email', state: 's1', code_challenge: challenge, code_challenge_method: 'S256', ...o };
  for (const [k, v] of Object.entries(all)) if (v !== null) q.set(k, v);
  return q;
};

describe('the request of an app', () => {
  it('is read when it is right; unknown scopes are left out', () => {
    expect(parseAuthorize(query({ scope: 'openid email offline_access', nonce: 'n' }), CLIENT)).toEqual({
      clientId: 'app1', redirectUri: CLIENT.redirect_uris[0], state: 's1', nonce: 'n', codeChallenge: challenge, silent: false, proofWithinSec: null, scope: 'openid email',
    });
  });

  it('never goes back to an address that is not registered, to the letter', () => {
    for (const redirect_uri of ['https://app.example.co.jp/cb/', 'https://app.example.co.jp/cb?x=1', 'https://app.example.co.jp.evil.example/cb', 'http://app.example.co.jp/cb', 'https://APP.example.co.jp/cb', null]) {
      expect(parseAuthorize(query({ redirect_uri }), CLIENT), String(redirect_uri)).toEqual({ fatal: true, reason: 'invalid_redirect' });
    }
    const twice = query(); twice.append('redirect_uri', 'https://evil.example/');
    expect(parseAuthorize(twice, CLIENT)).toEqual({ fatal: true, reason: 'invalid_redirect' });
  });

  it('is refused for an unknown or stopped app', () => {
    expect(parseAuthorize(query(), null)).toEqual({ fatal: true, reason: 'invalid_client' });
    expect(parseAuthorize(query(), { ...CLIENT, active: false })).toEqual({ fatal: true, reason: 'invalid_client' });
  });

  it.each([
    [{ response_type: 'token' }, 'unsupported_response_type'], [{ scope: 'email' }, 'invalid_scope'], [{ scope: null }, 'invalid_scope'],
    [{ code_challenge: null }, 'invalid_request'], [{ code_challenge_method: 'plain' }, 'invalid_request'], [{ code_challenge_method: null }, 'invalid_request'],
    [{ prompt: 'none login' }, 'invalid_request'], [{ max_age: '-1' }, 'invalid_request'], [{ response_mode: 'fragment' }, 'invalid_request'], [{ request: 'x' }, 'request_not_supported'],
  ])('%j goes back to the app as %s', (o, error) => {
    expect(parseAuthorize(query(o as Record<string, string | null>), CLIENT)).toMatchObject({ fatal: false, error, state: 's1' });
  });

  it('a repeated parameter is refused', () => {
    const q = query(); q.append('scope', 'openid');
    expect(parseAuthorize(q, CLIENT)).toMatchObject({ fatal: false, error: 'invalid_request' });
  });

  it('prompt and max_age ask for a recent login (never less than the minute it takes to come back)', () => {
    expect(parseAuthorize(query({ prompt: 'login' }), CLIENT)).toMatchObject({ proofWithinSec: 60, silent: false });
    expect(parseAuthorize(query({ max_age: '0' }), CLIENT)).toMatchObject({ proofWithinSec: 60 });
    expect(parseAuthorize(query({ max_age: '3600' }), CLIENT)).toMatchObject({ proofWithinSec: 3600 });
    expect(parseAuthorize(query({ prompt: 'none' }), CLIENT)).toMatchObject({ silent: true });
  });
});

describe('PKCE and secrets', () => {
  it('accepts only the verifier of the challenge', () => {
    expect(pkceMatches(verifier, challenge)).toBe(true);
    expect(pkceMatches('b'.repeat(43), challenge)).toBe(false);
    expect(pkceMatches('short', createHash('sha256').update('short').digest('base64url'))).toBe(false);
  });
  it('compares the secret with the stored hash', () => {
    expect(secretMatches('s3cret', sha256Hex('s3cret'))).toBe(true);
    expect(secretMatches('other', sha256Hex('s3cret'))).toBe(false);
    expect(secretMatches('', '')).toBe(false);
  });
  it('reads the credentials from the header or the form, not from both', () => {
    const basic = `Basic ${Buffer.from('app1:s%2Bx').toString('base64')}`;
    expect(clientCredentials(basic, new URLSearchParams())).toEqual({ id: 'app1', secret: 's+x' });
    expect(clientCredentials(basic, new URLSearchParams({ client_id: 'app1' }))).toEqual({ id: 'app1', secret: 's+x' });
    expect(clientCredentials(basic, new URLSearchParams({ client_id: 'app2' }))).toBeNull();
    expect(clientCredentials(basic, new URLSearchParams({ client_secret: 'x' }))).toBeNull();
    expect(clientCredentials(null, new URLSearchParams({ client_id: 'app1', client_secret: 'x' }))).toEqual({ id: 'app1', secret: 'x' });
    expect(clientCredentials(null, new URLSearchParams({ client_id: 'app1' }))).toBeNull();
    expect(clientCredentials(`Basic ${Buffer.from('app1:%ZZ').toString('base64')}`, new URLSearchParams())).toBeNull();
    expect(clientCredentials('Bearer x', new URLSearchParams())).toBeNull();
  });
});

describe('addresses of apps', () => {
  it('https, or http on this machine', () => {
    for (const ok of ['https://app.example.co.jp/cb', 'https://app.example.co.jp:8443/cb?a=1', 'http://localhost:4000/cb', 'http://127.0.0.1:4000/cb']) expect(isAppUrl(ok), ok).toBe(true);
    for (const no of ['http://app.example.co.jp/cb', 'https://*.example.co.jp/cb', 'https://u:p@app.example.co.jp/', 'https://app.example.co.jp/#x', 'javascript:alert(1)', '/cb', 'http://localhost.evil.example/', 'https://a b/']) expect(isAppUrl(no), no).toBe(false);
  });
  it('the answer keeps the query of the return address and says who answers', () => {
    const u = new URL(answerUrl('https://app.example.co.jp/cb?a=1', { code: 'c', state: null }));
    expect(u.searchParams.get('a')).toBe('1');
    expect(u.searchParams.get('code')).toBe('c');
    expect(u.searchParams.has('state')).toBe(false);
    expect(u.searchParams.get('iss')).toBeTruthy();
  });
  it('the entrance for servers is those four addresses only', () => {
    expect(['/.well-known/openid-configuration', '/api/sso/token', '/api/sso/userinfo', '/api/sso/jwks'].every(isSsoMachinePath)).toBe(true);
    expect(['/api/sso', '/api/sso/token/x', '/sso/authorize', '/api/admin/sso', '/.well-known/x'].some(isSsoMachinePath)).toBe(false);
  });
  it('the login screen brings the person back to the entrance', () => {
    const from = safeFrom(`/sso/authorize?${query()}`);
    expect(isSsoReturn(from)).toBe(true);
    expect(new URL(from, 'https://x.invalid').searchParams.get('redirect_uri')).toBe(CLIENT.redirect_uris[0]);
    expect(isSsoReturn('/threads')).toBe(false);
  });
});

describe('who may use an app', () => {
  const units = [{ id: 'hq', parent_id: null }, { id: 'sales', parent_id: 'hq' }, { id: 'team', parent_id: 'sales' }, { id: 'dev', parent_id: 'hq' }];
  const rule = (o = {}) => ({ active: true, access: 'restricted', unitIds: ['sales'], userIds: ['u9'], ...o });
  const user = (o = {}) => ({ id: 'u1', locked: false, unitIds: [] as string[], ...o });
  it('the named 部署 with everything below, and the named people', () => {
    expect(mayUse(rule(), user({ unitIds: ['sales'] }), units)).toBe(true);
    expect(mayUse(rule(), user({ unitIds: ['dev', 'team'] }), units)).toBe(true);
    expect(mayUse(rule(), user({ unitIds: ['dev'] }), units)).toBe(false);
    expect(mayUse(rule(), user({ unitIds: ['hq'] }), units)).toBe(false);
    expect(mayUse(rule(), user({ id: 'u9' }), units)).toBe(true);
    expect(mayUse(rule({ unitIds: [], userIds: [] }), user({ unitIds: ['sales'] }), units)).toBe(false);
  });
  it('everyone means everyone who is not locked, while the app is not stopped', () => {
    expect(mayUse(rule({ access: 'everyone' }), user(), units)).toBe(true);
    expect(mayUse(rule({ access: 'everyone' }), user({ locked: true }), units)).toBe(false);
    expect(mayUse(rule({ access: 'everyone', active: false }), user(), units)).toBe(false);
    expect(mayUse(rule({ access: 'something' }), user({ id: 'u9' }), units)).toBe(false);
  });
});

it('an app is told only what it asked for', () => {
  const p = { id: 'u1', name: '佐藤', email: 's@x.test', departments: [{ id: 'd1', name: '営業部', position: '課長' } as { id: string; name: string }] };
  expect(claimsFor('openid', p)).toEqual({ sub: 'u1' });
  expect(claimsFor('openid profile email departments', p)).toEqual({ sub: 'u1', name: '佐藤', email: 's@x.test', departments: [{ id: 'd1', name: '営業部' }] });
});

it('a body is read only up to the limit, however it is sent', async () => {
  const chunks = (n: number) => { let left = n, cancelled = false; return { stream: new ReadableStream<Uint8Array>({ pull(c) { if (left-- > 0) c.enqueue(new Uint8Array(10).fill(97)); else c.close(); }, cancel() { cancelled = true; } }), cancelled: () => cancelled }; };
  expect(await readBodyUpTo(null, 100)).toBe('');
  expect(await readBodyUpTo(chunks(10).stream, 100)).toBe('a'.repeat(100));
  const endless = chunks(Infinity);
  expect(await readBodyUpTo(endless.stream, 100)).toBeNull();
  expect(endless.cancelled()).toBe(true);
  const letter = new TextEncoder().encode('あ'); // a letter cut in two between chunks
  expect(await readBodyUpTo(new ReadableStream({ start(c) { c.enqueue(letter.slice(0, 1)); c.enqueue(letter.slice(1)); c.close(); } }), 100)).toBe('あ');
});

it('a note that did not arrive is sent again for a day', () => {
  const t0 = new Date('2026-12-30T00:00:00Z');
  expect(nextLogoutTry(1, t0, t0)?.getTime()).toBe(t0.getTime() + 60_000);
  expect(nextLogoutTry(9, t0, t0)?.getTime()).toBe(t0.getTime() + 3_600_000);
  expect(nextLogoutTry(30, t0, new Date(t0.getTime() + 23.5 * 3_600_000))).toBeNull();
});
