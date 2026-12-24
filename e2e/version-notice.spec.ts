import { test, expect } from './fixtures';
import { AUTH } from './helpers/constants';

test.describe.configure({ mode: 'serial' });
test.use({ storageState: AUTH.sato });

test('初めて開いたときは、ポップアップを出さずに版だけ覚える', async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.removeItem('app-version'); } catch { /* about:blank */ } });
  await page.goto('/threads');
  await expect(page.getByRole('heading', { name: 'メール', exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
  // the heading is in the HTML from the server, so it can be there before the script that remembers the version has run
  await expect.poll(() => page.evaluate(() => localStorage.getItem('app-version') ?? '')).toMatch(/^\d+\.\d+\.\d+$/);
  await expect(page.getByRole('status')).toHaveCount(0);
});

test('版が上がったら、数秒だけ「アップデートしました」と新しい版を出す', async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('app-version', '0.0.1'); } catch { /* about:blank */ } });
  await page.goto('/threads');
  await expect(page.getByRole('heading', { name: 'メール', exact: true })).toBeVisible();

  const notice = page.getByRole('status');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(/アップデートしました。v\d+\.\d+\.\d+ になりました/);
  await expect(notice).toContainText('v0.0.1 から');
  const current = await page.evaluate(() => localStorage.getItem('app-version'));
  expect(current).toMatch(/^\d+\.\d+\.\d+$/);

  // 5秒ほどで自動的に消える
  await expect(notice).toBeHidden({ timeout: 8000 });
});
