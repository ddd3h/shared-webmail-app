import { request as pwRequest } from '@playwright/test';
import { test, expect } from './fixtures';
import { AUTH, BASE_URL, USERS } from './helpers/constants';
import { db } from './helpers/db';
import { FEATURE_IDS } from '../src/lib/features';

// アカウントごとの機能セット（docs/38）: 管理者 / 経理 / 人事などの権限とは別に、使える画面のまとまりを選ぶ。
// 「メールのみ」ならメール・連絡帳・通知・プロフィールだけ。メニューから消えるだけでなく、URL も API も止まる。
test.describe.configure({ mode: 'serial' });

const TARGET = USERS.tanaka;
const ALL_FEATURES = [...FEATURE_IDS];

async function setFeatures(userId: string, feature_preset: string, feature_disabled: string[] = []) {
  await db.users.update({ where: { id: userId }, data: { feature_preset, feature_disabled } });
}

test.describe('機能セットの API と画面', () => {
  test.beforeEach(async () => {
    await setFeatures(TARGET.id, 'all', []);
    await db.api_tokens.deleteMany({ where: { user_id: TARGET.id } });
  });
  test.afterAll(async () => {
    await setFeatures(TARGET.id, 'all', []);
    await db.api_tokens.deleteMany({ where: { user_id: TARGET.id } });
  });

  test('管理者が機能セットを保存できる。GET の一覧にも入り、おかしな値は 400 で断る', async ({ as }) => {
    const admin = await as('admin');
    const saved = await admin.put(`/api/users/${TARGET.id}`, { data: { feature_preset: 'mail_only' } });
    expect(saved.status()).toBe(200);
    const row = await db.users.findUniqueOrThrow({ where: { id: TARGET.id } });
    expect(row.feature_preset).toBe('mail_only');
    expect(row.feature_disabled.sort()).toEqual(ALL_FEATURES.sort());

    const listed = (await (await admin.get('/api/users')).json()).items.find((u: { id: string }) => u.id === TARGET.id);
    expect(listed).toMatchObject({ feature_preset: 'mail_only' });
    expect(listed.feature_disabled.sort()).toEqual(ALL_FEATURES.sort());

    // おかしなプリセット・知らない機能名は保存しない
    expect((await admin.put(`/api/users/${TARGET.id}`, { data: { feature_preset: 'everything' } })).status()).toBe(400);
    expect((await admin.put(`/api/users/${TARGET.id}`, { data: { feature_preset: 'custom', feature_disabled: ['work', 'root'] } })).status()).toBe(400);
    expect((await db.users.findUniqueOrThrow({ where: { id: TARGET.id } })).feature_preset).toBe('mail_only');

    // カスタム: 指定したものだけオフ
    expect((await admin.put(`/api/users/${TARGET.id}`, { data: { feature_preset: 'custom', feature_disabled: ['payments'] } })).status()).toBe(200);
    const custom = await db.users.findUniqueOrThrow({ where: { id: TARGET.id } });
    expect(custom.feature_preset).toBe('custom');
    expect(custom.feature_disabled).toEqual(['payments']);
  });

  test('新規作成でも機能セットを指定できる（省略は「すべて」）', async ({ as }) => {
    const admin = await as('admin');
    const email = `features-${Date.now()}@e2e.test`;
    const res = await admin.post('/api/users', { data: { name: '機能テスト', email, password: 'Zt8-quiet-Harbor-42!', role: 'user', feature_preset: 'mail_calendar' } });
    expect(res.status()).toBe(201);
    const { id } = await res.json();
    try {
      const row = await db.users.findUniqueOrThrow({ where: { id } });
      expect(row.feature_preset).toBe('mail_calendar');
      expect(row.feature_disabled).toEqual(['work', 'expenses', 'payments', 'org', 'finance']);
    } finally {
      await admin.delete(`/api/users/${id}`);
    }
  });

  test('「メールのみ」: メール・連絡帳・通知・プロフィールは使え、ほかの API は 403 feature_disabled', async ({ as }) => {
    await setFeatures(TARGET.id, 'mail_only');
    const tanaka = await as('tanaka');

    const me = await tanaka.get('/api/work/me');
    expect(me.status()).toBe(200);
    expect((await me.json()).features).toEqual([]);

    for (const [url, feature] of [
      ['/api/expenses', 'expenses'],
      ['/api/trips', 'expenses'],
      ['/api/work/attendance', 'work'],
      ['/api/todos', 'calendar'],
      ['/api/calendar/events', 'calendar'],
      ['/api/payments', 'payments'],
      ['/api/org', 'org'],
      ['/api/evaluations', 'org'],
      ['/api/transfers/monthly', 'finance'],
      ['/api/autoflow/config', 'finance'],
      ['/api/approvals', 'expenses'],
    ] as const) {
      const res = await tanaka.get(url);
      expect(res.status(), url).toBe(403);
      expect(await res.json(), url).toMatchObject({ error: 'feature_disabled', feature });
    }

    // 常に使えるもの
    for (const url of ['/api/work/me', '/api/threads', '/api/contacts', '/api/notifications', '/api/profile/info', '/api/users']) {
      expect((await tanaka.get(url)).status(), url).toBe(200);
    }
  });

  test('カスタム: オフにした機能だけ止まり、残りは使える', async ({ as }) => {
    await setFeatures(TARGET.id, 'custom', ['payments']);
    const tanaka = await as('tanaka');
    expect((await (await tanaka.get('/api/work/me')).json()).features).toEqual(['calendar', 'work', 'expenses', 'org', 'finance']);
    expect((await tanaka.get('/api/payments')).status()).toBe(403);
    expect((await tanaka.get('/api/payments')).status()).toBe(403);
    expect((await tanaka.get('/api/expenses')).status()).toBe(200);
    expect((await tanaka.get('/api/work/me')).status()).toBe(200);
  });

  test('機能セットは権限を広げない: 経理担当でも「メールのみ」なら経理の画面は使えない', async ({ as }) => {
    const keiriId = USERS.keiri.id;
    await setFeatures(keiriId, 'mail_only');
    try {
      const keiri = await as('keiri');
      expect((await keiri.get('/api/transfers/monthly')).status()).toBe(403);
      expect((await keiri.get('/api/expenses?scope=all')).status()).toBe(403);
      const me = await (await keiri.get('/api/work/me')).json();
      expect(me.is_finance).toBe(true); // 役割はそのまま（消えない）
      expect(me.features).toEqual([]);
    } finally {
      await setFeatures(keiriId, 'all', []);
    }
  });

  test('API トークン: 使えない機能のスコープは発行できず、発行済みでも使えない', async ({ as }) => {
    // 発行は「すべて」の状態で
    const tanaka = await as('tanaka');
    const issued = await tanaka.post('/api/profile/api-tokens', { data: { scopes: ['expenses'], name: '機能セットのテスト' } });
    expect(issued.status()).toBe(201);
    const { token } = await issued.json();

    const bearer = await pwRequest.newContext({
      baseURL: BASE_URL, storageState: { cookies: [], origins: [] },
      extraHTTPHeaders: { authorization: `Bearer ${token}`, 'user-agent': 'curl/8.5.0', 'x-forwarded-for': '203.0.113.201' },
    });
    try {
      expect((await bearer.get('/api/token/expenses')).status()).toBe(200);

      await setFeatures(TARGET.id, 'mail_only');
      // 発行済みのトークンも、機能がオフなら 403
      const blocked = await bearer.get('/api/token/expenses');
      expect(blocked.status()).toBe(403);
      expect(await blocked.json()).toMatchObject({ error: 'feature_disabled', feature: 'expenses' });
      // 新しくは発行できない
      const newIssue = await tanaka.post('/api/profile/api-tokens', { data: { scopes: ['expenses'], name: 'もう1本' } });
      expect(newIssue.status()).toBe(403);
      expect(await newIssue.json()).toMatchObject({ error: 'feature_disabled' });

      await setFeatures(TARGET.id, 'all', []);
      expect((await bearer.get('/api/token/expenses')).status()).toBe(200);
    } finally {
      await bearer.dispose();
    }
  });
});

test.describe('「メールのみ」の画面', () => {
  test.use({ storageState: AUTH.tanaka });
  test.beforeEach(async () => { await setFeatures(TARGET.id, 'mail_only'); });
  test.afterAll(async () => { await setFeatures(TARGET.id, 'all', []); });

  test('メニューから予定表・申請・組織が消え、URL を直接開くと /no-access になる', async ({ page }) => {
    await page.goto('/threads');
    const header = page.locator('header');
    await expect(header.getByRole('link', { name: 'メール' })).toBeVisible();
    await expect(header.getByRole('link', { name: '連絡帳' })).toBeVisible();
    // 機能セットの読み込み後、カレンダーと2つのグループは出ない
    await expect(header.getByRole('link', { name: 'カレンダー' })).toHaveCount(0);
    await expect(header.getByRole('button', { name: '申請・給与' })).toHaveCount(0);
    await expect(header.getByRole('button', { name: '組織・人事' })).toHaveCount(0);
    // アカウントメニューに 管理 は無い（一般ユーザー）
    await header.getByRole('button', { name: 'アカウントメニュー' }).click();
    await expect(page.getByRole('link', { name: /^管理/ })).toHaveCount(0);

    // 直接開いても中身は見られず、案内の画面に着く
    await page.goto('/expenses');
    await expect(page).toHaveURL(/\/no-access\?/);
    await expect(page.getByRole('heading', { name: 'この機能は利用できません' })).toBeVisible();
    await expect(page.getByText(/経費・出張/).first()).toBeVisible();
    await expect(page.getByText(/メール・連絡帳・通知・プロフィールは、どのアカウントでも利用できます/)).toBeVisible();
    await page.getByRole('link', { name: 'メールを開く' }).click();
    await expect(page).toHaveURL(/\/threads/);

    for (const blocked of ['/calendar', '/todos', '/work', '/trips', '/payments', '/org', '/evaluations', '/transfers', '/autoflow', '/approvals']) {
      await page.goto(blocked);
      await expect(page, blocked).toHaveURL(/\/no-access\?/);
    }
    // メール・連絡帳・通知・プロフィールは開ける
    for (const open of ['/threads', '/contacts', '/notifications', '/profile']) {
      await page.goto(open);
      await expect(page, open).toHaveURL(new RegExp(`${open}$`));
      await expect(page.getByRole('heading', { name: 'この機能は利用できません' })).toHaveCount(0);
    }
  });

  test('スマホの下部バーとメニューからも、使えない機能は消える', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/threads');
    const bar = page.locator('nav.md\\:hidden').last();
    await expect(bar.getByRole('link', { name: 'メール' })).toBeVisible();
    await expect(bar.getByRole('link', { name: '連絡先' })).toBeVisible();
    await expect(bar.getByRole('link', { name: 'カレンダー' })).toHaveCount(0);

    await bar.getByRole('button', { name: 'メニュー' }).click();
    const sheet = page.getByRole('dialog', { name: 'メニュー' });
    await expect(sheet.getByRole('link', { name: '通知' })).toBeVisible();
    await expect(sheet.getByRole('link', { name: 'プロフィール' })).toBeVisible();
    await expect(sheet.getByRole('link', { name: 'ToDo' })).toHaveCount(0);
    await expect(sheet.getByText('申請・給与')).toHaveCount(0);
    await expect(sheet.getByText('組織・人事')).toHaveCount(0);
    await expect(sheet.getByRole('link', { name: /^管理/ })).toHaveCount(0);
  });
});

test.describe('管理画面の機能セット', () => {
  test.use({ storageState: AUTH.admin });
  test.beforeEach(async () => { await setFeatures(TARGET.id, 'all', []); });
  test.afterAll(async () => { await setFeatures(TARGET.id, 'all', []); });

  test('ユーザー編集で「メールのみ」を選ぶと保存され、一覧にバッジが出る。カスタムではチェックで選べる', async ({ page }) => {
    await page.goto('/admin/users');
    const row = () => page.locator('tbody tr').filter({ hasText: TARGET.email });
    await expect(row()).toHaveCount(1);

    await page.getByRole('button', { name: `${TARGET.name}を編集` }).click();
    await page.getByLabel('利用できる機能').selectOption('mail_only');
    // プリセットに合わせてチェックが外れる
    for (const label of ['予定表（カレンダー・ToDo）', '勤怠・給与', '経費・出張', '支払い・振込申請', '組織・人事評価', '経理ツール（振込データ・オートフロー）']) {
      await expect(page.getByRole('checkbox', { name: new RegExp(label.replace(/[()（）]/g, '.')) })).not.toBeChecked();
    }
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByText('ユーザーを更新しました')).toBeVisible();
    await expect(row().getByText('メールのみ')).toBeVisible();
    expect(await db.users.findUniqueOrThrow({ where: { id: TARGET.id } })).toMatchObject({ feature_preset: 'mail_only' });

    // もう一度開くと「メールのみ」が選ばれている。カスタムにしてチェックを付けると、その機能だけ戻る
    await page.getByRole('button', { name: `${TARGET.name}を編集` }).click();
    await expect(page.getByLabel('利用できる機能')).toHaveValue('mail_only');
    await page.getByLabel('利用できる機能').selectOption('custom');
    await page.getByRole('checkbox', { name: /予定表（カレンダー・ToDo）/ }).check();
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByText('ユーザーを更新しました')).toBeVisible();
    await expect(row().getByText('カスタム')).toBeVisible();
    const saved = await db.users.findUniqueOrThrow({ where: { id: TARGET.id } });
    expect(saved.feature_preset).toBe('custom');
    expect(saved.feature_disabled).toEqual(['work', 'expenses', 'payments', 'org', 'finance']);
  });

  test('「すべて」の管理者は今までどおり全てのメニュー・画面を使える', async ({ page }) => {
    await page.goto('/threads');
    const header = page.locator('header');
    await expect(header.getByRole('link', { name: 'カレンダー' })).toBeVisible();
    await expect(header.getByRole('button', { name: '申請・給与' })).toBeVisible();
    await expect(header.getByRole('button', { name: '組織・人事' })).toBeVisible();
    await page.goto('/expenses');
    await expect(page).toHaveURL(/\/expenses$/);
    await expect(page.getByRole('heading', { name: '経費申請' })).toBeVisible();
  });
});
