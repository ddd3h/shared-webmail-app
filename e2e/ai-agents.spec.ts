import type { BrowserContext, Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { PASSWORD } from './helpers/constants';
import { db } from './helpers/db';
import { deleteAccountsWithPrefix, newAccount as newAccountIn } from './helpers/accounts';
import { resetSecurity } from './helpers/seed';
import { fakeIp, freshContext } from './helpers/ui';
import { refreshSavedLogins } from './helpers/auth';

// AI agents that operate a browser are stopped (docs/24_security.md). The browser of these tests IS an automated one: `person` hides the flag that says
// so (navigator.webdriver), which is just what the agents in a person's own Chrome look like.
test.describe.configure({ mode: 'serial' });

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const setStop = async (on: boolean) => {
  const value = on ? 'on' : 'off';
  await db.app_settings.upsert({ where: { key: 'SECURITY_BLOCK_AGENTS' }, create: { key: 'SECURITY_BLOCK_AGENTS', value }, update: { value } });
  await new Promise(r => setTimeout(r, 400)); // the server remembers the settings for a moment
};
test.beforeEach(async () => { await resetSecurity(); await setStop(true); });
test.afterAll(async () => { await resetSecurity(); await deleteAccountsWithPrefix('agent'); await refreshSavedLogins(); }); // (resetSecurity switches the stop off again)

const cover = (page: Page) => page.getByRole('alertdialog', { name: 'AIによる操作は利用できません' });
const events = (type: string, userId: string) => db.security_events.findMany({ where: { type, user_id: userId } });
const signOf = async (userId: string) => (await events('agent_blocked', userId)).map(e => JSON.parse(e.detail!).sign);
const apiStatus = (page: Page) => page.evaluate(() => fetch('/api/auth/session').then(async r => ({ status: r.status, error: (await r.json()).error })));

async function signedIn(browser: import('@playwright/test').Browser, { webdriver = false } = {}) {
  const acct = await newAccountIn('agent');
  const ip = fakeIp();
  const ctx: BrowserContext = await freshContext(browser, { userAgent: CHROME, viewport: { width: 1280, height: 800 }, extraHTTPHeaders: { 'x-forwarded-for': ip } });
  if (!webdriver) await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  expect((await ctx.request.post('/api/auth/login', { data: { email: acct.email, password: PASSWORD } })).status()).toBe(200);
  const page = await ctx.newPage();
  return { ctx, page, acct, ip };
}
const PLACES: [number, number][] = [[640, 500], [300, 620], [900, 560], [420, 700], [1000, 640]];
/** Clicks as an agent does: the pointer is on the spot in one step. */
const jump = async (page: Page) => { for (const [x, y] of PLACES) { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.up(); } };
/** Clicks as a person does: the pointer travels there. */
const travel = async (page: Page) => { for (const [x, y] of PLACES) { await page.mouse.move(x, y, { steps: 15 }); await page.mouse.down(); await page.mouse.up(); } };
/** /profile stands still under those clicks (nothing there to press by accident would matter: they are only pointer events for the check). */
async function openQuietPage(page: Page) {
  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: 'プロフィール' }).first()).toBeVisible();
  await page.evaluate(() => window.addEventListener('click', e => { if (!(e.target as Element).closest('[data-agent-cover]')) { e.preventDefault(); e.stopPropagation(); } }, true)); // the places are arbitrary: press nothing
}
async function prove(page: Page) {
  await cover(page).getByPlaceholder('パスワード').fill(PASSWORD);
  await cover(page).getByRole('button', { name: '確認する' }).click();
}

test('自分から名乗るAIは403で断り、記録する。アドレスはブロックしない。設定をオフにすると通る', async ({ anon }) => {
  const ip = fakeIp();
  const as = (h: Record<string, string>) => ({ headers: { 'user-agent': CHROME, 'x-forwarded-for': ip, ...h } });
  const signed = as({ 'signature-agent': '"https://chatgpt.com"' });
  expect((await anon.get('/login', signed)).status()).toBe(403);
  const api = await anon.get('/api/threads', as({ 'user-agent': `${CHROME}; Manus-User/1.0` }));
  expect(api.status()).toBe(403);
  expect(await api.json()).toEqual({ error: 'bots_not_allowed' });
  const rows = await db.security_events.findMany({ where: { type: 'bot_blocked', ip } });
  expect(rows.map(r => JSON.parse(r.detail!).kind)).toEqual(['ai_agent']); // the same kind from the same address: noted once a minute
  expect(await db.ip_blocks.count()).toBe(0);
  expect((await anon.get('/login', as({}))).status()).toBe(200); // a person on the same line
  await setStop(false);
  expect((await anon.get('/login', signed)).status()).toBe(200);
});

test('自動操作のブラウザ（webdriver）は、画面が閉じ、APIも画面も答えない。印が消えないので、確認へも進めない', async ({ browser }) => {
  const { ctx, page, acct } = await signedIn(browser, { webdriver: true });
  await page.goto('/profile');
  await expect(cover(page)).toBeVisible();
  await expect(cover(page).getByText('AIがまだ動いています')).toBeVisible();
  await cover(page).getByPlaceholder('パスワード').fill(PASSWORD);
  await expect(cover(page).getByRole('button', { name: '確認する' })).toBeDisabled();
  await expect(page.locator('main').first()).toBeHidden(); // what is behind it cannot be read either

  const api = await ctx.request.get('/api/threads');
  expect(api.status()).toBe(403);
  expect(await api.json()).toEqual({ error: 'agent_detected' });
  await page.goto('/threads');
  await expect(page).toHaveURL(/\/confirm-address\?from=%2Fthreads/);
  await expect(page.getByText('AIがまだ動いています')).toBeVisible();

  expect(await signOf(acct.id)).toEqual(['webdriver']); // noted once, not on every page
  expect(await db.ip_blocks.count()).toBe(0);
  await ctx.close();
});

test('飛ぶポインタのクリックが続くと画面が閉じる。本人確認で続きに戻り、そのあと30分は動きでは閉じない', async ({ browser }) => {
  const { ctx, page, acct } = await signedIn(browser);
  await openQuietPage(page);
  await expect(cover(page)).toHaveCount(0);
  await jump(page);
  await expect(cover(page)).toBeVisible();
  expect(await signOf(acct.id)).toEqual(['pointer']);

  await cover(page).getByPlaceholder('パスワード').fill('not-the-password');
  await cover(page).getByRole('button', { name: '確認する' }).click();
  await expect(cover(page).getByText('パスワードが違います')).toBeVisible();
  await prove(page);
  await expect(cover(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/profile$/); // where the person was
  await expect(page.getByRole('heading', { name: 'プロフィール' }).first()).toBeVisible();
  expect(await apiStatus(page)).toMatchObject({ status: 200 });
  expect((await events('agent_confirmed', acct.id)).length).toBe(1);
  expect((await events('agent_confirm_failed', acct.id)).length).toBe(1);

  const asked = page.waitForResponse(r => r.url().endsWith('/api/auth/agent-report'));
  await jump(page);
  expect(await (await asked).json()).toEqual({ enabled: true, held: false, signed_in: true });
  await expect(cover(page)).toHaveCount(0);
  await ctx.close();
});

test('人の操作では閉じない: 途中を通るポインタ、キーボードだけの操作、一度に入る文字（音声入力・貼り付け）', async ({ browser }) => {
  const { ctx, page, acct } = await signedIn(browser);
  await page.goto('/threads');
  const search = page.getByPlaceholder('差出人、件名、内容で検索');
  await search.focus();
  await page.keyboard.insertText('音声で入力した長い文章が、キーを押さずに一度に入る');
  await search.fill('');
  for (let i = 0; i < 10; i++) await page.keyboard.press('Tab');
  await openQuietPage(page);
  await travel(page);
  await travel(page);
  // out of a list that the browser draws itself, the pointer comes back somewhere else: not a jump
  await page.evaluate(() => { const el = document.createElement('input'); el.type = 'date'; el.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:50'; document.body.appendChild(el); });
  await jump(page);
  await page.waitForTimeout(1500); // longer than the page's own check
  await expect(cover(page)).toHaveCount(0);
  expect(await events('agent_blocked', acct.id)).toEqual([]);
  await ctx.close();
});

test('AIが画面に出す部品を見つけると閉じる。止まるまで確認できず、止まれば確認して、断られた操作も続きから通る', async ({ browser }) => {
  const { ctx, page, acct } = await signedIn(browser);
  await openQuietPage(page);
  // the same id inside the content of a page (a mail, for one) says nothing
  await page.evaluate(() => { const el = document.createElement('div'); el.id = 'claude-agent-glow-border'; document.querySelector('main')!.appendChild(el); });
  await page.waitForTimeout(1500);
  await expect(cover(page)).toHaveCount(0);
  await page.evaluate(() => document.getElementById('claude-agent-glow-border')!.remove());

  await page.evaluate(() => { const el = document.createElement('div'); el.id = 'claude-agent-glow-border'; document.body.appendChild(el); });
  await expect(cover(page)).toBeVisible();
  await expect(cover(page).getByText('AIがまだ動いています')).toBeVisible();
  expect(await signOf(acct.id)).toEqual(['claude_in_chrome']);
  const refused = apiStatus(page); // a request of the page: it waits for the person
  await cover(page).getByPlaceholder('パスワード').fill(PASSWORD);
  await expect(cover(page).getByRole('button', { name: '確認する' })).toBeDisabled();

  await page.evaluate(() => document.getElementById('claude-agent-glow-border')!.remove());
  await prove(page);
  await expect(cover(page)).toHaveCount(0);
  expect(await refused).toMatchObject({ status: 200 });

  // at work again: closed again at once, whatever was proved a moment ago
  await page.evaluate(() => { const el = document.createElement('div'); el.id = 'codex-agent-overlay-root'; document.documentElement.appendChild(el); });
  await expect(cover(page)).toBeVisible();
  await expect.poll(() => signOf(acct.id)).toEqual(['claude_in_chrome', 'chatgpt']);
  await ctx.close();
});

test('保留になったログインは、ほかのタブでも閉じる。片方で確認すると、もう片方も戻る', async ({ browser }) => {
  const { ctx, page } = await signedIn(browser);
  await openQuietPage(page);
  const other = await ctx.newPage();
  await other.goto('/threads');
  await page.bringToFront();
  await jump(page);
  await expect(cover(page)).toBeVisible();
  const waiting = apiStatus(other);
  await expect(cover(other)).toBeVisible();
  await prove(page);
  await expect(cover(page)).toHaveCount(0);
  await other.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // the person comes back to the other tab
  await expect(cover(other)).toHaveCount(0);
  expect(await waiting).toMatchObject({ status: 200 });
  await ctx.close();
});

test('本人確認を5回まちがえると、ログインが終わる', async ({ browser }) => {
  const { ctx, page, acct } = await signedIn(browser);
  await openQuietPage(page);
  await jump(page);
  await expect(cover(page)).toBeVisible();
  const send = () => ctx.request.post('/api/auth/confirm-address', { data: { password: 'wrong' } }).then(r => r.status());
  for (let i = 0; i < 4; i++) expect(await send()).toBe(400);
  expect(await send()).toBe(401);
  expect(await db.sessions.count({ where: { user_id: acct.id } })).toBe(0);
  expect((await events('agent_session_ended', acct.id)).length).toBe(1);
  expect((await events('session_ip_mismatch', acct.id)).length).toBe(0);
  await ctx.close();
});

test('ログイン画面も、AIが動いているあいだは閉じる。止まると、そのまま使える', async ({ browser }) => {
  const ctx = await freshContext(browser, { userAgent: CHROME });
  await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  const page = await ctx.newPage();
  await page.goto('/login');
  await page.locator('#email').waitFor({ timeout: 45_000 });
  await jump(page); // without a session, only the certain signs count
  await expect(cover(page)).toHaveCount(0);
  await page.evaluate(() => { const el = document.createElement('div'); el.id = 'claude-phantom-cursor'; document.body.appendChild(el); });
  await expect(cover(page).getByText('AIの操作ではログインできません')).toBeVisible();
  await expect(page.locator('#email')).toBeHidden();
  await page.evaluate(() => document.getElementById('claude-phantom-cursor')!.remove());
  await expect(cover(page)).toHaveCount(0);
  await expect(page.locator('#email')).toBeVisible();
  await ctx.close();
});

test('報告は、自分のログインだけを保留にする。知らない印は受け付けない', async ({ browser, anon }) => {
  const a = await signedIn(browser);
  const b = await signedIn(browser);
  expect((await a.ctx.request.post('/api/auth/agent-report', { data: { sign: 'something-else' } })).status()).toBe(400);
  expect((await a.ctx.request.get('/api/threads')).status()).toBe(200);
  expect(await (await a.ctx.request.post('/api/auth/agent-report', { data: { sign: 'chatgpt' } })).json()).toEqual({ enabled: true, held: true, signed_in: true });
  expect((await a.ctx.request.get('/api/threads')).status()).toBe(403);
  expect((await b.ctx.request.get('/api/threads')).status()).toBe(200);
  expect(await (await anon.post('/api/auth/agent-report', { headers: { 'user-agent': CHROME }, data: { sign: 'chatgpt' } })).json()).toEqual({ enabled: true, held: false, signed_in: false });

  await setStop(false); // switched off: nothing is held any more, not even what was
  expect((await a.ctx.request.get('/api/threads')).status()).toBe(200);
  expect(await (await a.ctx.request.post('/api/auth/agent-report', { data: { sign: 'chatgpt' } })).json()).toEqual({ enabled: false, held: false, signed_in: true });
  await a.ctx.close(); await b.ctx.close();
});

test('管理画面にスイッチがあり、保存できる。記録には、だれのログインで、どの印だったかが出る', async ({ browser, as: asRole }) => {
  const a = await signedIn(browser);
  await a.ctx.request.post('/api/auth/agent-report', { data: { sign: 'claude_in_chrome', path: '/threads' } });
  await setStop(false); // (the browser of this test is an automated one)
  const ctx = await freshContext(browser, { storageState: 'e2e/.auth/admin.json' });
  const page = await ctx.newPage();
  await page.goto('/admin/security');
  const row = page.getByRole('listitem').filter({ hasText: 'AIによるブラウザの操作を見つけ' });
  await expect(row).toContainText('Claude in Chrome');
  await expect(row).toContainText(a.acct.email);

  await page.goto('/admin/security#access');
  const panel = page.getByLabel('アクセスの条件', { exact: true });
  const box = panel.getByLabel(/AIによるブラウザの操作を止める/);
  await expect(box).not.toBeChecked();
  await box.check();
  await panel.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('保存しました')).toBeVisible();
  expect((await db.app_settings.findUnique({ where: { key: 'SECURITY_BLOCK_AGENTS' } }))?.value).toBe('on');
  await setStop(false);
  expect((await (await (await asRole('admin')).get('/api/admin/security/policy')).json()).block_agents).toBe(false);
  await ctx.close(); await a.ctx.close();
});
