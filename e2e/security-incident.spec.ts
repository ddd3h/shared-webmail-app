import { test, expect } from './fixtures';
import { AUTH } from './helpers/constants';
import { db } from './helpers/db';
import { resetSecurity } from './helpers/seed';

// The notification SMTP is deliberately empty in playwright.config.ts: the test server must never
// send real mail. This spec checks the screen, the recorded event and the "not configured" warning.
test.use({ storageState: AUTH.admin });

test.beforeEach(async () => { await resetSecurity(); });
test.afterAll(async () => { await resetSecurity(); });

test('インシデントを報告すると記録され、通知が未設定ならその旨が表示される', async ({ page }) => {
  await page.goto('/admin/security#incident');

  await expect(page.getByRole('heading', { name: 'インシデントを報告' })).toBeVisible();
  await expect(page.getByText('通知メールが未設定です')).toBeVisible();

  await page.getByTestId('incident-type').selectOption('personal_data_leak');
  await page.getByTestId('incident-summary').fill('個人情報が漏洩した可能性があるため、調査を開始しました。');
  await page.getByLabel('氏名・連絡先').check();
  await page.getByPlaceholder('例: 12').fill('3');

  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '記録して通知' }).click();

  await expect(page.getByText('記録は保存しましたが、通知メールは送信できませんでした')).toBeVisible();
  await expect(page.getByText('メール未送信')).toBeVisible();

  const event = await db.security_events.findFirst({ where: { type: 'security_incident_declared' }, orderBy: { created_at: 'desc' } });
  expect(event).toBeTruthy();
  const detail = JSON.parse(event!.detail!);
  expect(detail).toMatchObject({
    incident_type: 'personal_data_leak',
    affected_count: 3,
    mail_sent: false,
  });
  expect(detail.summary).toContain('個人情報が漏洩した可能性');
});
