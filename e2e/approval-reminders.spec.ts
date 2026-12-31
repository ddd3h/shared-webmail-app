import { test, expect, uniq } from './fixtures';
import { AUTH, USERS } from './helpers/constants';
import { db } from './helpers/db';
import { makePayment, makeTrip, makeVendor } from './helpers/factories';
import { mm } from './helpers/mattermost-mock';
import { clearNotifications, resetPayments, resetTrips } from './helpers/seed';
import { addDays, today } from './helpers/ui';

// オートフローの「承認待ちの催促」: 画面で回数を選ぶと、承認の締切日までにその回数だけ、承認する人へ届く。
test.describe.configure({ mode: 'serial' });
const reset = async () => {
  await resetTrips(); await resetPayments(); await clearNotifications(); await mm.reset();
  await db.autoflow_notices.deleteMany({ where: { rule: 'approval' } });
  await db.notification_events.deleteMany({ where: { event_type: 'approval_reminder' } });
  await db.app_settings.deleteMany({ where: { key: 'AUTOFLOW_CONFIG' } });
};
test.beforeEach(reset);
test.afterAll(reset);
test.use({ storageState: AUTH.admin });

const to = (role: keyof typeof USERS) => `mm-${USERS[role].email.split('@')[0]}`;
const about = (text: string) => (p: { message: string }) => p.message.includes('承認待ちの申請が') && p.message.includes(text);

test('回数を選んで保存し、締切日までのその日に、承認する人へ1通だけ届く', async ({ page }) => {
  // 7日前から3回 = 7日前・4日前・当日。出張の締切は出発日
  const due = uniq('大阪'), notYet = uniq('福岡'), done = uniq('札幌');
  await makeTrip({ role: 'sato', destination: due, start: addDays(today(), 4), status: 'pending' });
  await makeTrip({ role: 'tanaka', destination: notYet, start: addDays(today(), 5), status: 'pending' });
  await makeTrip({ role: 'keiri', destination: done, start: addDays(today(), 4), status: 'approved' });

  await page.goto('/autoflow');
  const times = page.getByLabel('締切日までに通知する回数');
  await expect(times).toHaveValue('3');
  await times.selectOption('8');
  await expect(page.getByText('送る日: 7日前・6日前・5日前・4日前・3日前・2日前・1日前・当日')).toBeVisible();
  await times.selectOption('3');
  await expect(page.getByText('送る日: 7日前・4日前・当日')).toBeVisible();
  await page.getByLabel('承認待ちの催促を有効にする').check();
  await page.getByRole('button', { name: '保存する' }).click();
  await expect(page.getByText('保存しました。次の通知から反映されます')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('承認待ちの催促を有効にする')).toBeChecked();
  await expect(times).toHaveValue('3');

  // プレビューは送らない。2人の管理者に1通ずつの予定
  await page.getByRole('button', { name: 'プレビュー', exact: true }).click();
  await page.getByRole('button', { name: '今日の内容を確認' }).click();
  await expect(page.getByText(/送る予定 2件/)).toBeVisible();
  await expect(page.getByText('承認の催促')).toHaveCount(2);
  expect((await mm.posts()).filter(about(due))).toHaveLength(0);

  page.on('dialog', d => void d.accept());
  await page.getByRole('button', { name: /確認した内容を今すぐ実行/ }).click();
  await expect(page.getByText(/2件を送りました/)).toBeVisible();
  const posts = (await mm.posts()).filter(about(due));
  expect(posts.map(p => p.to).sort()).toEqual([to('admin'), to('admin2')]);
  expect(posts[0].message).toContain('あと4日');
  expect(posts[0].message).not.toContain(notYet);
  expect(posts[0].message).not.toContain(done);

  // もう一度実行しても増えない。アプリ内の通知からは承認の画面が開く
  expect((await (await page.request.post('/api/autoflow/run', { data: { dry: false } })).json()).sent).toBe(0);
  expect((await mm.posts()).filter(about(due))).toHaveLength(2);
  expect(await db.notification_events.findFirst({ where: { user_id: USERS.admin.id, event_type: 'approval_reminder' } })).toMatchObject({ title: '⏳ 承認待ちの申請が1件あります', url: '/approvals' });
});

test('承認した申請は、その後の催促に載らない。締切がまだ先の振込申請も載らない', async ({ page }) => {
  const trip = await makeTrip({ role: 'sato', destination: uniq('仙台'), start: addDays(today(), 2), status: 'pending' });
  await makePayment({ role: 'sato', vendorId: (await makeVendor()).id, title: uniq('印刷代'), due: addDays(today(), 60) });

  // 2日前から毎日（2日前・1日前・当日）
  expect((await page.request.put('/api/autoflow/config', { data: { config: { approval: { enabled: true, days_before: 2, times: 3 } } } })).status()).toBe(200);
  const preview = async () => (await (await page.request.post('/api/autoflow/run', { data: { dry: true } })).json()).items as { text: string }[];
  const before = await preview();
  expect(before).toHaveLength(2);
  expect(before[0].text).toContain('仙台');
  expect(before[0].text).not.toContain('印刷代');
  expect((await page.request.post(`/api/trips/${trip.id}/review`, { data: { action: 'approve' } })).status()).toBe(200);
  expect(await preview()).toHaveLength(0);
});

test('設定の画面は、スマホの幅でもはみ出さない', async ({ page }) => {
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/autoflow');
    await expect(page.getByLabel('締切日までに通知する回数')).toBeVisible();
    await page.getByLabel('承認待ちの催促を有効にする').check();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  }
});
