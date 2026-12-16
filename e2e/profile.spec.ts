import { test, expect } from './fixtures';
import { AUTH, USERS } from './helpers/constants';
import { db } from './helpers/db';

test.describe.configure({ mode: 'serial' });
test.afterAll(async () => {
  await db.org_memberships.deleteMany({ where: { user_id: USERS.sato.id } });
  await db.users.update({ where: { id: USERS.sato.id }, data: { mattermost_user_id: null } });
  await db.org_units.deleteMany({ where: { id: { in: ['u_prof', 'u_prof2'] } } });
  await db.org_positions.deleteMany({ where: { id: 'p_prof' } });
});

test.describe('プロフィール: 個人情報と受取口座をここにまとめる', () => {
  test.use({ storageState: AUTH.sato });

  test('個人情報（名前・メール・区分・所属と役職・権限・Mattermost）が出る。複数の部署なら、部署ごとの役職が出る。変更は管理者に依頼', async ({ page }) => {
    await db.org_units.create({ data: { id: 'u_prof', name: '営業部' } });
    await db.org_positions.create({ data: { id: 'p_prof', name: '課長', level: 3, permissions: [] } });
    await db.org_units.create({ data: { id: 'u_prof2', name: '開発部' } });
    await db.org_memberships.createMany({ data: [{ user_id: USERS.sato.id, unit_id: 'u_prof', position_id: 'p_prof' }, { user_id: USERS.sato.id, unit_id: 'u_prof2', position_id: null }] });
    await db.users.update({ where: { id: USERS.sato.id }, data: { mattermost_user_id: 'mm-sato-x' } });
    await page.goto('/profile');
    const card = page.getByRole('region', { name: '個人情報' });
    for (const [k, v] of [['名前', '佐藤'], ['メールアドレス', 'sato@e2e.test'], ['区分', '従業員'], ['所属・役職', '営業部（課長）、開発部'], ['システムの権限', '一般'], ['Mattermost連携', '連携済み']]) {
      await expect(card.locator('dt', { hasText: k }).locator('xpath=following-sibling::dd')).toContainText(v);
    }
    await expect(card).toContainText('管理者に依頼してください');
  });

  test('所属が未設定、Mattermost未連携のときは、そう表示する。管理者は「管理者」', async ({ page, as }) => {
    await db.org_memberships.deleteMany({ where: { user_id: USERS.sato.id } });
    await db.users.update({ where: { id: USERS.sato.id }, data: { mattermost_user_id: null } });
    await page.goto('/profile');
    const card = page.getByRole('region', { name: '個人情報' });
    await expect(card.locator('dt', { hasText: '所属・役職' }).locator('xpath=following-sibling::dd')).toHaveText('未設定');
    await expect(card.locator('dt', { hasText: 'Mattermost連携' }).locator('xpath=following-sibling::dd')).toHaveText('未連携');
    const info = await (await (await as('admin')).get('/api/profile/info')).json();
    expect(info).toMatchObject({ name: '管理者', is_admin: true, worker_type: '従業員' });
  });

  test('画面はタブに分かれ、選んだ項目だけが表示される。URLのタブとディープリンクが効く', async ({ page }) => {
    await page.goto('/profile');
    await expect(page.getByRole('tab', { name: '基本情報' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('region', { name: '個人情報' })).toBeVisible();
    await expect(page.getByRole('region', { name: '受取口座' })).toHaveCount(0); // not on the basic tab
    await expect(page.getByText('パスワード変更')).toHaveCount(0);

    await page.getByRole('tab', { name: '口座・年末調整' }).click();
    await expect(page).toHaveURL(/\/profile\?tab=money$/);
    await expect(page.getByRole('tab', { name: '口座・年末調整' })).toHaveAttribute('aria-selected', 'true');
    const bank = page.getByRole('region', { name: '受取口座' });
    await expect(bank).toBeVisible();
    await expect(page.getByText('パスワード変更')).toHaveCount(0);
    const y = async (name: string) => (await page.getByRole('region', { name }).boundingBox())!.y;
    expect(await y('受取口座')).toBeLessThan(await y('年末調整'));

    await page.getByRole('tab', { name: 'セキュリティ' }).click();
    await expect(page.getByRole('heading', { name: 'パスワード変更' })).toBeVisible();
    await expect(page.getByRole('region', { name: '受取口座' })).toHaveCount(0);

    await page.getByRole('tab', { name: 'APIトークン' }).click();
    await expect(page.getByRole('region', { name: 'APIトークン' })).toBeVisible();

    await page.getByRole('tab', { name: '通知・アプリ' }).click();
    await expect(page.getByLabel('プッシュ通知とアプリのインストール', { exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: '通知・アプリ' })).toHaveAttribute('aria-selected', 'true');

    await page.getByRole('tab', { name: 'メール' }).click();
    await expect(page.getByRole('region', { name: 'メールアカウント' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'メール署名' })).toBeVisible();

    // legacy deep links open the tab and the card
    await page.goto('/profile#bank');
    await expect(page.getByRole('tab', { name: '口座・年末調整' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByPlaceholder('みずほ銀行')).toBeVisible();

    // ?tab= stays after reload
    await page.goto('/profile?tab=security');
    await expect(page.getByRole('tab', { name: 'セキュリティ' })).toHaveAttribute('aria-selected', 'true');
    await page.reload();
    await expect(page.getByRole('tab', { name: 'セキュリティ' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { name: 'パスワード変更' })).toBeVisible();
  });

  test('タブはキーボードで移動でき、入力途中の内容はタブを切り替えても残る', async ({ page }) => {
    await page.goto('/profile');
    await page.getByRole('tab', { name: '基本情報' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: '口座・年末調整' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: '口座・年末調整' })).toBeFocused();
    await page.keyboard.press('End');
    await expect(page.getByRole('tab', { name: 'メール' })).toHaveAttribute('aria-selected', 'true');

    const sig = page.locator('#profile-signature');
    await sig.fill('一時的な署名');
    await page.getByRole('tab', { name: '基本情報' }).click();
    await page.getByRole('tab', { name: 'メール' }).click();
    await expect(sig).toHaveValue('一時的な署名');
  });

  test('勤怠・給与には受取口座のタブはなく、給与明細に「プロフィール › 受取口座」へのリンクがある', async ({ page }) => {
    await page.goto('/work');
    await expect(page.getByRole('button', { name: '受取口座', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '給与明細', exact: true }).click();
    await page.getByRole('link', { name: 'プロフィール › 受取口座' }).click();
    await expect(page).toHaveURL(/\/profile#bank/);
    await expect(page.getByRole('tab', { name: '口座・年末調整' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByPlaceholder('みずほ銀行')).toBeVisible();
  });

  test('ログインしていないと個人情報のAPIは使えない', async ({ anon }) => {
    expect((await anon.get('/api/profile/info', { maxRedirects: 0 })).status()).not.toBe(200);
  });
});
