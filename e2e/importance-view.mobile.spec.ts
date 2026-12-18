import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { AUTH, MAILBOX_ID, USERS } from './helpers/constants';
import { db } from './helpers/db';
import { hasHorizontalOverflow } from './helpers/ui';

// 重要度モード on a phone: the switch stays in reach next to the scrolling tabs, the panels stack, and a tier can be
// changed from the bulk bar after tapping an avatar.
test.describe.configure({ mode: 'serial' });
test.use({ storageState: AUTH.sato });

const SEEDS = [
  { subject: 'スマホ重要度 至急', importance: 'high', from: 'boss@client.example', minutesAgo: 30 },
  { subject: 'スマホ重要度 見積り', importance: 'normal', from: 'tanaka@client.example', minutesAgo: 20 },
  { subject: 'スマホ重要度 お知らせ1', importance: 'low', from: 'news@shop.example', minutesAgo: 5 },
  { subject: 'スマホ重要度 お知らせ2', importance: 'low', from: 'news@shop.example', minutesAgo: 10 },
] as const;

test.beforeAll(async () => {
  await db.importance_senders.deleteMany({});
  await db.hidden_team_mailboxes.deleteMany({});
  await db.drafts.deleteMany({});
  await db.messages.deleteMany({}); await db.threads.deleteMany({});
  for (const s of SEEDS) {
    const at = new Date(Date.now() - s.minutesAgo * 60_000);
    const t = await db.threads.create({
      data: {
        mailbox_id: MAILBOX_ID, subject: s.subject, normalized_subject: s.subject, last_message_at: at, last_received_at: at, unread_count: 1,
        importance: s.importance, importance_reason: 'direct', importance_scored_at: new Date(),
      },
    });
    await db.messages.create({
      data: {
        thread_id: t.id, mailbox_id: MAILBOX_ID, external_message_id: `<imp-m-${t.id}@e2e.test>`, direction: 'incoming',
        from_name: s.from.split('@')[0], from_email: s.from, to_raw: 'sales@e2e.test', subject: s.subject, text_body: '本文', sent_at: at, received_at: at,
      },
    });
  }
});
test.afterAll(async () => {
  await db.importance_senders.deleteMany({});
  await db.messages.deleteMany({}); await db.threads.deleteMany({});
});

const panel = (page: Page, level: 'high' | 'normal' | 'low') => page.getByTestId(`importance-panel-${level}`);

test('切り替えはタブの横に常に見えていて、1タップで3段の表示になる。横にはみ出さない', async ({ page }) => {
  await page.goto('/threads?view=team');
  const toggle = page.getByTestId('view-importance');
  await expect(toggle).toBeVisible();
  // the team tabs are wider than the phone, but the switch is outside the scrolling part: on screen without scrolling
  const box = await toggle.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(await hasHorizontalOverflow(page)).toBe(false);

  await toggle.tap();
  await expect(page.getByTestId('importance-panels')).toBeVisible();
  await expect(panel(page, 'high').getByText('スマホ重要度 至急').filter({ visible: true })).toBeVisible();
  await expect(panel(page, 'normal').getByText('スマホ重要度 見積り').filter({ visible: true })).toBeVisible();
  await expect(page.getByTestId('importance-count-low')).toHaveText('2 件');
  expect(await hasHorizontalOverflow(page)).toBe(false);
});

test('アバターをタップして選び、「重要度」から最重要に移せる（このメールだけ）', async ({ page }) => {
  await page.goto('/threads?view=team');
  await page.getByTestId('view-importance').tap();
  await panel(page, 'low').getByRole('button', { name: /その他/ }).tap();
  await expect(panel(page, 'low').getByText('スマホ重要度 お知らせ1').filter({ visible: true })).toBeVisible();

  // the avatar of the first row (お知らせ1, the newest) selects it
  await panel(page, 'low').locator('.w-10.h-10.rounded-full').first().tap();
  await page.getByTestId('bulk-importance').filter({ visible: true }).selectOption('high');

  await expect(panel(page, 'high').getByText('スマホ重要度 お知らせ1').filter({ visible: true })).toBeVisible();
  await expect(page.getByTestId('importance-count-high')).toHaveText('2 件');
  // only that mail: the other one from the same sender stays in その他
  await expect(page.getByTestId('importance-count-low')).toHaveText('1 件');
  await expect(panel(page, 'low').getByText('スマホ重要度 お知らせ2').filter({ visible: true })).toBeVisible();
  expect(await db.importance_senders.count()).toBe(0);
});

test('スレッドの画面: 担当付きの共有メールでも、段のボタンが画面の中にあり、横にはみ出さない。押すと段を変えられる', async ({ page }) => {
  const t = await db.threads.findFirstOrThrow({ where: { subject: 'スマホ重要度 見積り' } });
  await db.threads.update({ where: { id: t.id }, data: { assigned_user_id: USERS.sato.id } });
  await page.goto(`/threads/${t.id}`);
  const chip = page.getByTestId('importance-chip');
  await expect(chip).toBeVisible();
  const box = await chip.boundingBox();
  const width = page.viewportSize()!.width;
  expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  expect(await hasHorizontalOverflow(page)).toBe(false);
  await chip.click();
  await page.getByTestId('importance-set-high').click();
  await expect.poll(async () => (await db.threads.findUniqueOrThrow({ where: { id: t.id } })).importance).toBe('high');
  expect(await hasHorizontalOverflow(page)).toBe(false);
});
