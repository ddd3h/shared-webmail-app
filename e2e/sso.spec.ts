import { createHash, randomBytes } from 'crypto';
import * as Iron from 'iron-webcrypto';
import { request as pwRequest, type Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { AUTH, BASE_URL, PASSWORD, USERS, type Role } from './helpers/constants';
import { refreshSavedLogins } from './helpers/auth';
import { db } from './helpers/db';
import { buildOrg, putMemberships } from './helpers/org';
import { startSsoApp, type SsoApp } from './helpers/sso-app';
import { fakeIp, freshContext, hasHorizontalOverflow } from './helpers/ui';

// 社内アプリのSSO（docs/40）: 社内アプリは普通のOIDCライブラリでつなぐ。ログインはこのアプリで行い、使ってよい人だけが入れて、ロックなどは社内アプリにも伝わる。
test.describe.configure({ mode: 'serial' });

let app: SsoApp;
let clientId = '';
let secret = '';
const clientBody = (o: Record<string, unknown> = {}) => ({ name: '備品管理', redirect_uris: [app.callback], logout_uri: app.logoutUri, access: 'everyone', active: true, unit_ids: [], user_ids: [], ...o });

test.beforeAll(async () => { app = await startSsoApp(); });
test.beforeEach(async ({ as }) => {
  app.reset();
  await db.sso_clients.deleteMany({});
  const res = await (await as('admin')).post('/api/admin/sso/clients', { data: clientBody() });
  expect(res.status()).toBe(201);
  ({ id: clientId, secret } = await res.json());
  await app.configure(clientId, secret);
});
test.afterAll(async () => {
  await db.sso_clients.deleteMany({});
  await db.org_units.deleteMany({});
  await db.users.updateMany({ where: { id: USERS.guest.id }, data: { locked_at: null } });
  await refreshSavedLogins();
  await app.stop();
});

const out = (page: Page) => page.locator('#out');
async function openAs(browser: import('@playwright/test').Browser, role: Role) {
  const ctx = await freshContext(browser, { storageState: AUTH[role] });
  return { ctx, page: await ctx.newPage() };
}
/** Makes the login of this browser look `minutes` old: when the person logged in is written inside the sealed cookie. */
async function ageLogin(ctx: import('@playwright/test').BrowserContext, minutes: number) {
  const key = 'e2e-session-secret-at-least-32-characters-long'; // SESSION_SECRET in playwright.config.ts
  const c = (await ctx.cookies(BASE_URL)).find(x => x.name === 'sid')!;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const web = globalThis.crypto as any;
  const payload = await Iron.unseal(web, c.value, { 1: { id: '1', secret: key } } as never, { ...Iron.defaults, ttl: 0 }) as { sessionId: string; issuedAt: number };
  await db.sessions.update({ where: { id: payload.sessionId }, data: { reauth_at: null } });
  const value = await Iron.seal(web, { ...payload, issuedAt: payload.issuedAt - minutes * 60_000 }, { id: '1', secret: key }, { ...Iron.defaults, ttl: 0 });
  await ctx.addCookies([{ name: 'sid', value, url: BASE_URL, httpOnly: true, sameSite: 'Lax' }]);
}
/** A server of an app: no cookie, not a browser. */
const server = (ip = fakeIp()) => pwRequest.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': ip, 'user-agent': 'python-requests/2.32' } });

/** The browser's part by hand: the address to open, and the code it comes back with. */
function flow(o: Record<string, string> = {}) {
  const verifier = randomBytes(32).toString('base64url');
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: app.callback, response_type: 'code', scope: 'openid', state: 'st', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', ...o });
  return { verifier, path: `/sso/authorize?${q}` };
}
async function codeFor(role: Role, as: (r: Role) => Promise<import('@playwright/test').APIRequestContext>, o: Record<string, string> = {}) {
  const f = flow(o);
  const res = await (await as(role)).get(f.path, { maxRedirects: 0 });
  expect(res.status()).toBe(303);
  return { ...f, to: new URL(res.headers().location), code: new URL(res.headers().location).searchParams.get('code')! };
}
const trade = async (form: Record<string, string>) => {
  const s = await server();
  const res = await s.post('/api/sso/token', { form: { grant_type: 'authorization_code', redirect_uri: app.callback, client_id: clientId, client_secret: secret, ...form } });
  const answer = { status: res.status(), body: await res.json() };
  await s.dispose();
  return answer;
};

test('ログインしていない人は、ログイン画面を通って社内アプリに戻る。決めた情報だけが渡る', async ({ browser }) => {
  const ctx = await freshContext(browser);
  const page = await ctx.newPage();
  await page.goto(`${app.url}/login`);
  await expect(page).toHaveURL(/\/login\?from=/);
  await page.fill('#email', USERS.sato.email);
  await page.fill('#password', PASSWORD);
  await page.click('button[type=submit]');
  await expect(out(page)).toHaveText('ようこそ 佐藤');
  expect(page.url().startsWith(app.callback)).toBe(true);

  const { claims, userinfo } = app.logins[0];
  expect(claims).toMatchObject({ iss: BASE_URL, aud: clientId, sub: USERS.sato.id, name: '佐藤', email: USERS.sato.email });
  expect(Object.keys(claims).sort()).toEqual(['aud', 'auth_time', 'departments', 'email', 'exp', 'iat', 'iss', 'name', 'nonce', 'sid', 'sub']);
  expect(Object.keys(userinfo).sort()).toEqual(['departments', 'email', 'name', 'sub']);

  // logged in now: a second time nothing is asked
  await page.goto(`${app.url}/login`);
  await expect(out(page)).toHaveText('ようこそ 佐藤');
  expect(app.logins).toHaveLength(2);
  expect(await db.audit_logs.count({ where: { action_type: 'sso_login', target_id: clientId, actor_user_id: USERS.sato.id } })).toBe(2);
  // the server of the app is a program, and is not blocked for it
  expect(await db.ip_blocks.count({ where: { reason: { contains: 'ロボット' } } })).toBe(0);
  await ctx.close();
});

test('戻り先・アプリが登録と違えば、どこにも送らない。PKCEなしは社内アプリにエラーで返す', async ({ as }) => {
  const c = await as('sato');
  const where = async (o: Record<string, string>) => new URL((await c.get(flow(o).path, { maxRedirects: 0 })).headers().location);
  expect((await where({ redirect_uri: 'https://evil.example/cb' })).href).toBe(`${BASE_URL}/sso/error?reason=invalid_redirect`);
  expect((await where({ redirect_uri: `${app.callback}/x` })).pathname).toBe('/sso/error');
  expect((await where({ client_id: 'nope' })).href).toBe(`${BASE_URL}/sso/error?reason=invalid_client`);
  const plain = await where({ code_challenge_method: 'plain' });
  expect(plain.href.startsWith(app.callback)).toBe(true);
  expect(Object.fromEntries(plain.searchParams)).toMatchObject({ error: 'invalid_request', state: 'st', iss: BASE_URL });
});

test('コードは、そのアプリが・正しい鍵と検証値で・1回だけ使える', async ({ as }) => {
  const a = await codeFor('sato', as);
  expect((await trade({ code: a.code, code_verifier: a.verifier, client_secret: 'wrong' }))).toEqual({ status: 401, body: { error: 'invalid_client' } });
  expect((await trade({ code: a.code, code_verifier: 'x'.repeat(43) }))).toEqual({ status: 400, body: { error: 'invalid_grant' } });
  expect((await trade({ code: a.code, code_verifier: a.verifier, redirect_uri: `${app.callback}/x` })).status).toBe(400);
  expect((await trade({ code: a.code, code_verifier: a.verifier, grant_type: 'password' })).body).toEqual({ error: 'unsupported_grant_type' });

  expect((await trade({ code: a.code, code_verifier: a.verifier, junk: 'x'.repeat(30_000) })).status).toBe(413);

  // another app cannot use it, with its own right secret
  const other = await (await (await as('admin')).post('/api/admin/sso/clients', { data: clientBody({ name: '別のアプリ' }) })).json();
  expect((await trade({ code: a.code, code_verifier: a.verifier, client_id: other.id, client_secret: other.secret })).body).toEqual({ error: 'invalid_grant' });

  // two at the same moment: one wins
  const both = await Promise.all([trade({ code: a.code, code_verifier: a.verifier }), trade({ code: a.code, code_verifier: a.verifier })]);
  expect(both.map(r => r.status).sort()).toEqual([200, 400]);
  const { access_token } = both.find(r => r.status === 200)!.body;

  // used again: refused, and what it gave out stops working
  expect((await trade({ code: a.code, code_verifier: a.verifier })).status).toBe(400);
  const s = await server();
  expect((await s.get('/api/sso/userinfo', { headers: { authorization: `Bearer ${access_token}` } })).status()).toBe(401);
  await s.dispose();

  const late = await codeFor('sato', as);
  await db.sso_grants.updateMany({ where: { code_hash: createHash('sha256').update(late.code).digest('hex') }, data: { code_expires_at: new Date(Date.now() - 1000) } });
  expect((await trade({ code: late.code, code_verifier: late.verifier })).body).toEqual({ error: 'invalid_grant' });
  expect(JSON.stringify(await db.sso_grants.findMany({}))).not.toContain(late.code); // only hashes are kept
});

test('部署・人の指定: 入れない人には画面で知らせる。部署から外れると、社内アプリからもログアウトになる', async ({ as, browser }) => {
  const org = await buildOrg(as);
  const admin = await as('admin');
  // 本社の下の営業部だけ＋山田（開発部）
  expect((await admin.put(`/api/admin/sso/clients/${clientId}`, { data: clientBody({ access: 'restricted', unit_ids: [org.sales], user_ids: [USERS.yamada.id] }) })).status()).toBe(200);

  const no = await openAs(browser, 'keiri'); // 本社: 営業部の上であって、下ではない
  await no.page.goto(`${app.url}/login`);
  await expect(no.page.getByRole('heading', { name: 'このアプリは利用できません' })).toBeVisible();
  expect(app.logins).toHaveLength(0);
  await no.ctx.close();

  for (const role of ['tanaka', 'yamada'] as const) {
    const { ctx, page } = await openAs(browser, role);
    await page.goto(`${app.url}/login`);
    await expect(out(page)).toHaveText(`ようこそ ${USERS[role].name}`);
    await ctx.close();
  }
  expect(app.logins[0].claims.departments).toEqual([{ id: org.sales, name: '営業部' }]);

  // 田中が開発部へ移る: 権限の見回り（毎分）で見つけて伝える
  await putMemberships(admin, USERS.tanaka.id, [{ unit_id: org.dev, position_id: null }]);
  await expect.poll(() => app.notes.length, { timeout: 30_000 }).toBe(1);
  expect(app.notes[0]).toMatchObject({ sub: USERS.tanaka.id, aud: clientId });
});

test('アプリを停止すると、すぐに全員へ伝わり、新しいログインもできない', async ({ as, browser }) => {
  const { ctx, page } = await openAs(browser, 'sato');
  await page.goto(`${app.url}/login`);
  await expect(out(page)).toHaveText('ようこそ 佐藤');
  const admin = await as('admin');
  expect((await admin.delete(`/api/admin/sso/clients/${clientId}`)).status()).toBe(409);
  expect(await (await admin.put(`/api/admin/sso/clients/${clientId}`, { data: clientBody({ active: false }) })).json()).toEqual({ ok: true, ended: 1 });
  await expect.poll(() => app.notes.length).toBe(1);
  await page.goto(`${app.url}/login`);
  await expect(page.getByRole('heading', { name: '登録されていないアプリです' })).toBeVisible();
  expect((await admin.delete(`/api/admin/sso/clients/${clientId}`)).status()).toBe(200);
  await ctx.close();
});

test('アカウントのロックは、すぐに社内アプリへ伝わる。届かなければ送り直す', async ({ as, browser }) => {
  const { ctx, page } = await openAs(browser, 'guest');
  await page.goto(`${app.url}/login`);
  await expect(out(page)).toHaveText('ようこそ 来客');
  const { accessToken } = app.logins[0];
  app.logoutAnswer = 503;
  const admin = await as('admin');
  expect((await admin.post(`/api/admin/security/users/${USERS.guest.id}/lock`, { data: { locked: true } })).status()).toBe(200);
  const s = await server();
  expect((await s.get('/api/sso/userinfo', { headers: { authorization: `Bearer ${accessToken}` } })).status()).toBe(401);
  await s.dispose();
  await expect.poll(async () => (await db.sso_logouts.findFirst({}))?.last_error).toBe('HTTP 503');
  expect((await (await admin.get('/api/admin/sso')).json()).undelivered).toMatchObject([{ app: '備品管理', person: '来客', attempts: 1, given_up: false }]);

  app.logoutAnswer = 200;
  await db.sso_logouts.updateMany({ data: { next_at: new Date() } });
  await expect.poll(() => app.notes.length, { timeout: 30_000 }).toBe(1);
  expect(app.notes[0].sub).toBe(USERS.guest.id);
  expect(app.notes[0].sid).toBeUndefined(); // every login of the person
  expect((app.notes[0].events as object)).toEqual({ 'http://schemas.openid.net/event/backchannel-logout': {} });
  await admin.post(`/api/admin/security/users/${USERS.guest.id}/lock`, { data: { locked: false } });
  await refreshSavedLogins();
  await ctx.close();
});

test('端末の遮断は、その端末から開いた分だけ伝わる。本人の普通のログアウトは伝えない', async ({ as, browser }) => {
  const login = async () => {
    const ctx = await freshContext(browser);
    const page = await ctx.newPage();
    await page.goto(`${app.url}/login`);
    await page.fill('#email', USERS.guest.email);
    await page.fill('#password', PASSWORD);
    await page.click('button[type=submit]');
    await expect(out(page)).toHaveText('ようこそ 来客');
    return { ctx, page, sid: app.logins.at(-1)!.claims.sid as string };
  };
  const first = await login(), second = await login();
  const { session_id } = await db.sso_grants.findUniqueOrThrow({ where: { id: first.sid } });
  expect((await (await as('admin')).delete(`/api/admin/sessions/${session_id}`)).status()).toBe(200);
  await expect.poll(() => app.notes.length).toBe(1);
  expect(app.notes[0]).toMatchObject({ sub: USERS.guest.id, sid: first.sid });

  expect((await second.page.request.post(`${BASE_URL}/api/auth/logout`)).ok()).toBe(true);
  expect(await db.sso_grants.findUniqueOrThrow({ where: { id: second.sid } })).toMatchObject({ ended_at: null });
  expect(await db.sso_logouts.count({})).toBe(1);
  await first.ctx.close(); await second.ctx.close();
});

test('パスワードの変更・利用者の削除・全セッションのログアウトも、社内アプリに伝わる', async ({ as }) => {
  const admin = await as('admin');
  const grant = (user_id: string) => db.sso_grants.create({ data: {
    client_id: clientId, user_id, session_id: 'gone', code_hash: randomBytes(16).toString('hex'), code_expires_at: new Date(), code_used_at: new Date(), redirect_uri: app.callback, code_challenge: 'x', scope: 'openid', auth_time: new Date(),
  } });
  const temp = await db.users.create({ data: { name: '退職者', email: `leaver-${Date.now()}@e2e.test` } });

  await grant(temp.id);
  expect((await admin.put(`/api/users/${temp.id}`, { data: { password: 'Another-Passw0rd-9!' } })).status()).toBe(200);
  await expect.poll(() => app.notes.map(n => n.sub)).toEqual([temp.id]);

  await grant(temp.id);
  expect((await admin.delete(`/api/users/${temp.id}`)).status()).toBe(200);
  await expect.poll(() => app.notes.map(n => n.sub)).toEqual([temp.id, temp.id]); // the person is gone, the note still arrives

  await grant(USERS.guest.id); await grant(USERS.guest.id); await grant(USERS.sato.id);
  const res = await admin.post('/api/admin/security/incident', { data: { type: 'unauthorized_access', summary: 'SSOのテスト。全セッションを終了する', end_all_sessions: true } });
  expect(res.status()).toBe(200);
  await expect.poll(() => app.notes.slice(2).map(n => n.sub).sort()).toEqual([USERS.guest.id, USERS.sato.id].sort()); // one per person, not per login
  await refreshSavedLogins();
});

test('prompt=none は画面を出さずに答え、prompt=login はもう一度ログインさせる', async ({ browser }) => {
  const out1 = await freshContext(browser);
  const p1 = await out1.newPage();
  await p1.goto(`${app.url}/login?prompt=none`);
  await expect(out(p1)).toHaveText('error: login_required');
  await out1.close();

  const { ctx, page } = await openAs(browser, 'suzuki');
  await page.goto(`${app.url}/login?prompt=none`);
  await expect(out(page)).toHaveText('ようこそ 鈴木');
  await ageLogin(ctx, 10);
  await page.goto(`${app.url}/login?prompt=login`);
  await expect(page.getByText('本人確認を求めています')).toBeVisible();
  await page.fill('#email', USERS.suzuki.email);
  await page.fill('#password', PASSWORD);
  await page.click('button[type=submit]');
  await expect(out(page)).toHaveText('ようこそ 鈴木');
  expect(Date.now() / 1000 - (app.logins.at(-1)!.claims.auth_time as number)).toBeLessThan(60);
  await ctx.close();
});

test('秘密鍵の再発行と署名鍵の入れ替え。管理者以外は触れない', async ({ as, browser }) => {
  const admin = await as('admin');
  const renewed = await (await admin.post(`/api/admin/sso/clients/${clientId}/secret`)).json();
  const a = await codeFor('sato', as);
  expect((await trade({ code: a.code, code_verifier: a.verifier })).status).toBe(401);
  expect((await trade({ code: a.code, code_verifier: a.verifier, client_secret: renewed.secret })).status).toBe(200);

  const s = await server();
  const before = (await (await s.get('/api/sso/jwks')).json()).keys;
  expect(JSON.stringify(before)).not.toMatch(/"(d|p|q|dp|dq|qi)":/); // never the private half
  expect((await admin.post('/api/admin/sso/keys')).status()).toBe(200);
  const after = (await (await s.get('/api/sso/jwks')).json()).keys;
  expect(after).toHaveLength(before.length + 1);
  await s.dispose();
  await app.configure(clientId, renewed.secret);
  const { ctx, page } = await openAs(browser, 'sato');
  await page.goto(`${app.url}/login`);
  await expect(out(page)).toHaveText('ようこそ 佐藤'); // checked with the new key
  await ctx.close();

  const sato = await as('sato');
  for (const [method, path] of [['GET', ''], ['POST', '/clients'], ['PUT', `/clients/${clientId}`], ['DELETE', `/clients/${clientId}`], ['POST', `/clients/${clientId}/secret`], ['POST', '/keys']]) {
    expect((await sato.fetch(`/api/admin/sso${path}`, { method, data: method === 'GET' ? undefined : {} })).status(), `${method} ${path}`).toBe(403);
  }
  for (const bad of [{ redirect_uris: ['http://app.example.co.jp/cb'] }, { redirect_uris: [] }, { logout_uri: 'ftp://x/' }, { name: '' }]) {
    expect((await admin.post('/api/admin/sso/clients', { data: clientBody(bad) })).status(), JSON.stringify(bad)).toBe(400);
  }
});

test('管理画面で登録すると、秘密鍵が1回だけ表示され、そのままつながる', async ({ browser }) => {
  await db.sso_clients.deleteMany({});
  const { ctx, page } = await openAs(browser, 'admin');
  await page.goto('/admin/sso');
  await expect(page.getByText('登録した社内アプリはありません')).toBeVisible();
  await page.getByRole('button', { name: 'アプリを登録' }).click();
  await page.getByLabel('アプリ名').fill('日報');
  await page.getByLabel('戻り先URL').fill('http://app.example.co.jp/cb');
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByRole('alert').filter({ hasText: '戻り先URL' })).toBeVisible();
  await page.getByLabel('戻り先URL').fill(app.callback);
  await page.getByLabel('部署・人を指定').check();
  await expect(page.getByText('誰も利用できません')).toBeVisible();
  await page.getByRole('checkbox', { name: '管理者', exact: true }).check();
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByTestId('sso-client-secret')).toHaveText(/^swa_app_/);
  await app.configure((await page.getByTestId('sso-client-id').textContent())!, (await page.getByTestId('sso-client-secret').textContent())!);
  await page.screenshot({ path: 'test-results/sso-admin.png', fullPage: true });

  await page.goto(`${app.url}/login`);
  await expect(out(page)).toHaveText('ようこそ 管理者');
  await page.goto('/admin/sso');
  await expect(page.getByText('部署 0件・個人 1人')).toBeVisible();
  await expect(page.getByTestId('sso-client-secret')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await hasHorizontalOverflow(page)).toBe(false);
  await page.getByRole('button', { name: '日報を編集' }).click();
  await expect(page.getByLabel('アプリ名')).toHaveValue('日報');
  await page.screenshot({ path: 'test-results/sso-admin-phone.png' });
  await ctx.close();
});
