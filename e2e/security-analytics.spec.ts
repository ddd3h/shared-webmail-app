import { test, expect } from './fixtures';
import { AUTH } from './helpers/constants';
import { db } from './helpers/db';
import { resetSecurity } from './helpers/seed';
import { hasHorizontalOverflow } from './helpers/ui';

test.use({ storageState: AUTH.admin });

test.beforeEach(async () => { await resetSecurity(); });
test.afterAll(async () => { await resetSecurity(); });

test('攻撃分析タブ: 期間ごとの集計、攻撃元の内訳、未ブロックIPの手動ブロック', async ({ page }) => {
  const now = Date.now();
  const ip = '203.0.113.77';
  const oldIp = '198.51.100.88';
  const botDetail = JSON.stringify({ kind: 'script', ua: 'curl/8.5.0', path: '/.env' });
  await db.security_events.createMany({
    data: [
      { type: 'bot_blocked', severity: 'info', ip, detail: botDetail, created_at: new Date(now - 3600_000) },
      { type: 'bot_blocked', severity: 'info', ip, detail: botDetail, created_at: new Date(now - 2 * 3600_000) },
      { type: 'sweep_detected', severity: 'alert', ip, detail: JSON.stringify({ reason: 'unauthenticated_path_scan', path: '/wp-admin' }), created_at: new Date(now - 3 * 3600_000) },
      { type: 'session_ip_mismatch', severity: 'warn', ip: null, detail: JSON.stringify({ expected: '198.51.100.1', got: '198.51.100.2', path: '/threads' }), created_at: new Date(now - 4 * 3600_000) },
      { type: 'mfa_enabled', severity: 'info', ip: '192.0.2.99', created_at: new Date(now - 5 * 3600_000) }, // account event: not an attack
      { type: 'login_sweep', severity: 'alert', ip: oldIp, detail: JSON.stringify({ distinct_accounts: 9 }), created_at: new Date(now - 15 * 86400_000) }, // only in the 30-day range
    ],
  });
  await db.login_logs.create({
    data: { email: 'victim@e2e.test', ip_address: ip, success: false, failure_reason: 'wrong_password', country: 'Japan', created_at: new Date(now - 30 * 60_000) },
  });

  await page.goto('/admin/security#attacks');
  await expect(page.getByRole('tab', { name: '攻撃分析' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('stat-detections')).toHaveText('4');
  await expect(page.getByTestId('stat-bots')).toHaveText('2');
  await expect(page.getByTestId('stat-scans')).toHaveText('1');
  await expect(page.getByTestId('stat-failed-logins')).toHaveText('1');
  await expect(page.getByRole('region', { name: '狙われているパス' }).getByText('/.env')).toBeVisible();
  await expect(page.getByRole('region', { name: '最近の攻撃' }).getByText(/スクリプト・自動ツール · \/\.env · curl\/8\.5\.0/).first()).toBeVisible();

  const row = page.getByTestId('top-ip-row').filter({ hasText: ip });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: `${ip}をブロック` }).click();
  await expect(page.getByText(`${ip} をブロックしました`)).toBeVisible();
  await expect(row).toContainText('ブロック中');
  expect(await db.ip_blocks.findUnique({ where: { ip } })).toMatchObject({ source: 'manual' });

  await page.getByRole('button', { name: '30日' }).click();
  await expect(page.getByTestId('stat-detections')).toHaveText('5');
  await expect(page.getByTestId('top-ip-row').filter({ hasText: oldIp })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  expect(await hasHorizontalOverflow(page)).toBe(false);
});
