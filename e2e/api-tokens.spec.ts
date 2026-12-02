import { createHash } from 'crypto';
import fs from 'fs';
import { request as pwRequest, type APIRequestContext } from '@playwright/test';
import { test, expect } from './fixtures';
import { AUTH, BASE_URL, PASSWORD, USERS } from './helpers/constants';
import { refreshSavedLogins } from './helpers/auth';
import { db } from './helpers/db';
import { makeClaim } from './helpers/factories';
import { resetExpenses } from './helpers/seed';
import { fakeIp } from './helpers/ui';

// APIトークン（docs/36）: プロフィールで種類を選んで発行し、その種類の専用API（/api/token/<kind>/）だけを Bearer で呼べる。1週間使わないと失効する。
test.describe.configure({ mode: 'serial' });
test.beforeEach(async () => { await resetExpenses(); await db.api_tokens.deleteMany({}); });
test.afterAll(async () => {
  await db.api_tokens.deleteMany({});
  await db.users.updateMany({ where: { id: USERS.guest.id }, data: { locked_at: null } });
  await refreshSavedLogins(); // the lock / reset-all tests end guest's sessions
});

const made: APIRequestContext[] = [];
test.afterEach(async () => { await Promise.all(made.splice(0).map(c => c.dispose())); });

/** A client with no cookie, from its own address (so the per-address failure limit of one test does not touch another). */
async function bearer(token: string | null, o: { ip?: string; ua?: string } = {}) {
  const c = await pwRequest.newContext({
    baseURL: BASE_URL, storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { 'x-forwarded-for': o.ip ?? fakeIp(), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(o.ua !== undefined ? { 'user-agent': o.ua } : {}) },
  });
  made.push(c);
  return c;
}

async function issue(as: (r: any) => Promise<APIRequestContext>, role: keyof typeof USERS, body: Record<string, unknown> = {}) {
  const c = await as(role);
  const res = await c.post('/api/profile/api-tokens', { data: { kind: 'expenses', name: 'テスト', ...body } });
  expect(res.status()).toBe(201);
  return (await res.json()) as { token: string; item: { id: string; prefix: string } };
}

test.describe('APIトークン', () => {
  test('発行したトークンで、自分の経費の一覧・申請・詳細・取り下げができる。DB にはハッシュしかない', async ({ as }) => {
    const { token, item } = await issue(as, 'sato');
    expect(token).toMatch(/^swa_exp_/);
    const row = await db.api_tokens.findUniqueOrThrow({ where: { id: item.id } });
    expect(row.token_hash).not.toContain(token);
    expect(row.token_hash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(row.prefix).toBe(token.slice(0, 12));

    const api = await bearer(token, { ua: 'curl/8.5.0' });
    const created = await api.post('/api/token/expenses', { multipart: { expense_date: new Date().toISOString().slice(0, 10), category: '交通費', title: 'APIからの申請', amount: '980', payment_method: 'personal' } });
    expect(created.status()).toBe(201);
    const { id } = await created.json();
    expect(await db.expense_claims.findUniqueOrThrow({ where: { id } })).toMatchObject({ user_id: USERS.sato.id, amount: 980, status: 'pending' });

    const list = await (await api.get('/api/token/expenses')).json();
    expect(list.items.map((c: any) => c.id)).toContain(id);
    expect((await api.get(`/api/token/expenses/${id}`)).status()).toBe(200);
    expect((await api.get('/api/token/expenses/categories')).status()).toBe(200);

    const audit = await db.audit_logs.findFirst({ where: { action_type: 'expense_create', target_id: id } });
    expect(audit).not.toBeNull();
    expect(JSON.parse(audit!.metadata_json)).toMatchObject({ via: 'api_token', token_id: item.id });

    expect((await api.delete(`/api/token/expenses/${id}`)).status()).toBe(200);
    expect(await db.expense_claims.findUnique({ where: { id } })).toBeNull();
    expect((await db.api_tokens.findUniqueOrThrow({ where: { id: item.id } })).last_used_at).not.toBeNull();
  });

  test('他人の経費は、見えないし、取り下げられない（404）', async ({ as }) => {
    const { token } = await issue(as, 'sato');
    const other = await makeClaim({ role: 'tanaka' });
    const api = await bearer(token);
    expect((await api.get(`/api/token/expenses/${other.id}`)).status()).toBe(404);
    expect((await api.delete(`/api/token/expenses/${other.id}`)).status()).toBe(404);
    expect((await api.patch(`/api/token/expenses/${other.id}`, { data: {} })).status()).toBe(404);
    expect(await db.expense_claims.findUnique({ where: { id: other.id } })).not.toBeNull();
  });

  test('承認者のトークンで承認・却下できる。自分の申請は承認できない', async ({ as }) => {
    const { token } = await issue(as, 'admin');
    const api = await bearer(token);
    const theirs = await makeClaim({ role: 'sato' });
    const mine = await makeClaim({ role: 'admin' });

    const waiting = await (await api.get('/api/token/expenses/reviews')).json();
    expect(waiting.items.map((c: any) => c.id)).toContain(theirs.id);

    expect((await api.post(`/api/token/expenses/${theirs.id}/review`, { data: { action: 'reject' } })).status()).toBe(400); // a rejection needs a comment
    expect((await api.post(`/api/token/expenses/${theirs.id}/review`, { data: { action: 'approve' } })).status()).toBe(200);
    expect((await db.expense_claims.findUniqueOrThrow({ where: { id: theirs.id } })).status).toBe('approved');
    const audit = await db.audit_logs.findFirst({ where: { action_type: 'expense_approve', target_id: theirs.id } });
    expect(audit).not.toBeNull();
    expect(JSON.parse(audit!.metadata_json)).toMatchObject({ via: 'api_token' });

    const self = await api.post(`/api/token/expenses/${mine.id}/review`, { data: { action: 'approve' } });
    expect(self.status()).toBe(403);
    expect(await self.json()).toEqual({ error: 'self_approval' });
  });

  test('承認者でない人のトークンでは、承認できない', async ({ as }) => {
    const { token } = await issue(as, 'suzuki');
    const claim = await makeClaim({ role: 'sato' });
    const api = await bearer(token);
    expect((await api.post(`/api/token/expenses/${claim.id}/review`, { data: { action: 'approve' } })).status()).toBe(403);
    expect((await (await api.get('/api/token/expenses/reviews')).json()).items).toEqual([]);
  });

  test('専用: 種類の違うパスは 403。Cookie だけではトークンの道を通れず、Bearer だけでは画面用のAPIを通れない', async ({ as }) => {
    const { token } = await issue(as, 'sato');
    const api = await bearer(token);
    expect((await api.get('/api/token/evaluations')).status()).toBe(403);
    expect(await (await api.get('/api/token/evaluations')).json()).toEqual({ error: 'wrong_kind' });
    expect((await api.get('/api/expenses')).status()).toBe(401);
    expect((await api.get('/api/approvals')).status()).toBe(401);

    const session = await as('sato');
    const from = { 'x-forwarded-for': fakeIp() };
    expect((await session.get('/api/token/expenses', { headers: from })).status()).toBe(401);
    // the screen API with a cookie still works, and a Bearer next to it changes nothing
    // (no x-forwarded-for here: the session is held for its own address, and a made-up one gets 403 address_changed)
    expect((await session.get('/api/expenses', { headers: { authorization: `Bearer ${token}` } })).status()).toBe(200);

    // a token and someone else's cookie together: the token decides, and the route never sees the cookie
    const tanaka = await as('tanaka');
    const both = await tanaka.post('/api/token/expenses', {
      headers: { ...from, authorization: `Bearer ${token}` },
      multipart: { expense_date: new Date().toISOString().slice(0, 10), category: '交通費', title: 'Cookieと一緒', amount: '500', payment_method: 'personal' },
    });
    expect(both.status()).toBe(201);
    expect((await db.expense_claims.findUniqueOrThrow({ where: { id: (await both.json()).id } })).user_id).toBe(USERS.sato.id);
    // a wrong token next to a valid cookie is still refused: the cookie is not a fallback
    expect((await tanaka.get('/api/token/expenses', { headers: { ...from, authorization: `Bearer swa_exp_${'A'.repeat(43)}` } })).status()).toBe(401);
  });

  test('Authorization の形がおかしいものは 401（500 にならない）', async () => {
    for (const h of ['Bearer', 'Bearer ', 'Basic abc', 'Bearer swa_exp_short', 'Bearer  swa_exp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa']) {
      const c = await pwRequest.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': fakeIp(), authorization: h } });
      made.push(c);
      const res = await c.get('/api/token/expenses');
      expect(res.status(), h).toBe(401);
    }
  });

  test('1週間使わないと失効する。失効したトークンを使っても、最終使用日時は変わらない', async ({ as }) => {
    const { token, item } = await issue(as, 'sato');
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await db.api_tokens.update({ where: { id: item.id }, data: { created_at: eightDaysAgo, last_used_at: eightDaysAgo } });
    const res = await (await bearer(token)).get('/api/token/expenses');
    expect(res.status()).toBe(401);
    expect(await res.json()).toEqual({ error: 'invalid_token', reason: 'expired' });
    expect((await db.api_tokens.findUniqueOrThrow({ where: { id: item.id } })).last_used_at).toEqual(eightDaysAgo);

    const list = await (await (await as('sato')).get('/api/profile/api-tokens')).json();
    expect(list.items.find((t: any) => t.id === item.id).status).toBe('expired');
  });

  test('6日前に使ったものは、まだ使える', async ({ as }) => {
    const { token, item } = await issue(as, 'sato');
    const sixDaysAgo = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000);
    await db.api_tokens.update({ where: { id: item.id }, data: { created_at: sixDaysAgo, last_used_at: sixDaysAgo } });
    expect((await (await bearer(token)).get('/api/token/expenses')).status()).toBe(200);
  });

  test('取り消したトークンと、ロックされた人のトークンは 401', async ({ as }) => {
    const a = await issue(as, 'sato');
    expect((await (await as('sato')).delete(`/api/profile/api-tokens/${a.item.id}`)).status()).toBe(200);
    expect((await (await bearer(a.token)).get('/api/token/expenses')).status()).toBe(401);
    // another person cannot revoke it
    const b = await issue(as, 'sato');
    expect((await (await as('tanaka')).delete(`/api/profile/api-tokens/${b.item.id}`)).status()).toBe(404);
    expect((await (await bearer(b.token)).get('/api/token/expenses')).status()).toBe(200);

    const g = await issue(as, 'guest');
    expect((await (await bearer(g.token)).get('/api/token/expenses')).status()).toBe(200);
    await db.users.update({ where: { id: USERS.guest.id }, data: { locked_at: new Date() } });
    expect((await (await bearer(g.token)).get('/api/token/expenses')).status()).toBe(401);
  });

  test('接続元を決めたトークンは、ほかのアドレスから使えない', async ({ as }) => {
    const { token } = await issue(as, 'sato', { allowed_ips: ['10.250.0.0/24'] });
    expect((await (await bearer(token, { ip: '10.250.0.7' })).get('/api/token/expenses')).status()).toBe(200);
    const away = await (await bearer(token, { ip: '10.251.0.7' })).get('/api/token/expenses');
    expect(away.status()).toBe(403);
    expect(await away.json()).toEqual({ error: 'ip_not_allowed' });
    const bad = await (await as('sato')).post('/api/profile/api-tokens', { data: { kind: 'expenses', name: 'x', allowed_ips: ['example.com'] } });
    expect(bad.status()).toBe(400);
  });

  test('種類ごとに5本まで', async ({ as }) => {
    for (let i = 0; i < 5; i++) await issue(as, 'sato', { name: `t${i}` });
    const sixth = await (await as('sato')).post('/api/profile/api-tokens', { data: { kind: 'expenses', name: 't5' } });
    expect(sixth.status()).toBe(409);
    expect(await sixth.json()).toEqual({ error: 'too_many_tokens' });
  });

  test('スクリプトやAIの User-Agent でも、トークンの道では断られず、アドレスもブロックされない', async ({ as }) => {
    const { token } = await issue(as, 'sato');
    const ip = fakeIp();
    for (const ua of ['curl/8.5.0', 'python-requests/2.31.0', 'Claude-User/1.0', '']) {
      expect((await (await bearer(token, { ip, ua })).get('/api/token/expenses')).status(), JSON.stringify(ua)).toBe(200);
    }
    // wrong tokens from a script: 401, then 429 after 20 a minute, never an address block
    const wrong = await bearer('swa_exp_' + 'A'.repeat(43), { ip, ua: 'curl/8.5.0' });
    const codes: number[] = [];
    for (let i = 0; i < 22; i++) codes.push((await wrong.get('/api/token/expenses')).status());
    expect(codes.slice(0, 20).every(c => c === 401)).toBe(true);
    expect(codes.slice(20)).toEqual([429, 429]);
    expect(await db.ip_blocks.findUnique({ where: { ip } })).toBeNull();
  });

  test('プロフィール画面で発行し、一覧に出て、取り消せる', async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: AUTH.sato, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
    try {
      const page = await ctx.newPage();
      await page.goto('/profile');
      // FoldCard: open it only when it starts folded (a click on an open one would fold it)
      if (!(await page.getByLabel('名前').isVisible())) await page.getByText('APIトークン', { exact: true }).click();
      await page.getByLabel('名前').fill('画面から');
      await page.getByRole('button', { name: '発行する' }).click();
      await expect(page.getByText('この画面を閉じると、二度と表示できません')).toBeVisible();
      const token = (await page.getByTestId('issued-token').textContent())!.trim();
      expect(token).toMatch(/^swa_exp_/);
      expect((await (await bearer(token)).get('/api/token/expenses')).status()).toBe(200);

      // exact: the list row shows the bare prefix; the curl example below it also contains it
      await expect(page.getByText(token.slice(0, 12) + '…', { exact: true })).toBeVisible();
      page.once('dialog', d => d.accept());
      await page.getByRole('button', { name: '取り消す' }).click();
      await expect(page.getByText('取り消し済み')).toBeVisible();
      expect((await (await bearer(token)).get('/api/token/expenses')).status()).toBe(401);
    } finally {
      await ctx.close();
    }
  });
  test('プロフィールの i マークから、APIドキュメントに行ける。ログインしていないと見られない', async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: AUTH.sato, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
    try {
      const page = await ctx.newPage();
      await page.goto('/profile');
      await page.getByRole('link', { name: 'APIドキュメントを開く' }).click();
      await expect(page).toHaveURL(/\/profile\/api-docs$/);
      await expect(page.getByRole('heading', { name: 'APIドキュメント' })).toBeVisible();
      await expect(page.getByText('/api/token/expenses/:id/review')).toBeVisible();
      // handed to an AI: a Markdown file with this site's address and no token
      const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Markdown で保存' }).click()]);
      expect(file.suggestedFilename()).toBe('api-docs.md');
      const md = fs.readFileSync((await file.path())!, 'utf8');
      expect(md).toContain(`ベースURL: ${BASE_URL}`);
      expect(md).toContain('### POST /api/token/expenses/:id/review');
      expect(md).not.toMatch(/swa_[a-z]+_[A-Za-z0-9]{10,}/);
      await page.getByRole('link', { name: '← プロフィールに戻る' }).click();
      await expect(page).toHaveURL(/\/profile$/);
    } finally {
      await ctx.close();
    }
    // no session: sent to the login page, nothing of the document in the answer
    const anon = await pwRequest.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': fakeIp() } });
    made.push(anon);
    const res = await anon.get('/profile/api-docs', { maxRedirects: 0 });
    expect([301, 302, 303, 307, 308]).toContain(res.status());
    expect(res.headers()['location']).toContain('/login');
    expect(await res.text()).not.toContain('APIドキュメント');
  });

  test.describe('アカウントを取り戻す操作で、トークンも取り消される', () => {
    /** guest, logged in just now from its own address (the saved login may have been ended by an earlier test) */
    async function guestToken() {
      await db.users.update({ where: { id: USERS.guest.id }, data: { locked_at: null } }); // an earlier test here locks guest in the database
      const ip = fakeIp();
      const c = await pwRequest.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': ip } });
      made.push(c);
      expect((await c.post('/api/auth/login', { data: { email: USERS.guest.email, password: PASSWORD } })).status()).toBe(200);
      const res = await c.post('/api/profile/api-tokens', { data: { kind: 'expenses', name: '取り戻し' } });
      expect(res.status()).toBe(201);
      const r = (await res.json()) as { token: string; item: { id: string } };
      expect((await (await bearer(r.token)).get('/api/token/expenses')).status()).toBe(200);
      return r;
    }

    test('管理者がロックすると 401。ロックを解いても 401 のまま', async ({ as }) => {
      const { token, item } = await guestToken();
      const admin = await as('admin');
      try {
        expect((await admin.post(`/api/admin/security/users/${USERS.guest.id}/lock`, { data: { locked: true } })).status()).toBe(200);
        expect((await (await bearer(token)).get('/api/token/expenses')).status()).toBe(401);
        expect((await db.api_tokens.findUniqueOrThrow({ where: { id: item.id } })).revoked_at).not.toBeNull();
        expect((await admin.post(`/api/admin/security/users/${USERS.guest.id}/lock`, { data: { locked: false } })).status()).toBe(200);
        expect((await (await bearer(token)).get('/api/token/expenses')).status()).toBe(401);
      } finally {
        await db.users.update({ where: { id: USERS.guest.id }, data: { locked_at: null } });
      }
    });

    test('管理者が全リセットすると 401', async ({ as }) => {
      const { token, item } = await guestToken();
      try {
        expect((await (await as('admin')).post(`/api/admin/security/users/${USERS.guest.id}/reset-all`)).status()).toBe(200);
        expect((await (await bearer(token)).get('/api/token/expenses')).status()).toBe(401);
        expect((await db.api_tokens.findUniqueOrThrow({ where: { id: item.id } })).revoked_at).not.toBeNull();
      } finally {
        // put the password back for the other specs (reset-all removed it)
        const { hashPassword } = await import('../src/lib/password');
        await db.users.update({ where: { id: USERS.guest.id }, data: { password_hash: await hashPassword(PASSWORD, { N: 1024 }) } });
        await db.password_reset_tokens.deleteMany({ where: { user_id: USERS.guest.id } }).catch(() => {});
      }
    });
  });
});
