import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { AUTH, MAILBOX_ID, USERS } from './helpers/constants';
import { db } from './helpers/db';

// Switching list tabs must not make the 個人メール/共有メール segment move: the page scrollbar must keep its
// width, and a shorter list must not pull the scroll position out from under the segment.
test.describe.configure({ mode: 'serial' });
test.use({ storageState: AUTH.sato });

const LONG = 30;

test.beforeAll(async () => {
  await db.messages.deleteMany({}); await db.threads.deleteMany({});
  const now = Date.now();
  for (let i = 0; i < LONG; i++) {
    const at = new Date(now - i * 60_000);
    const subject = `タブ幅の確認 ${String(i).padStart(2, '0')}`;
    const t = await db.threads.create({
      data: { mailbox_id: MAILBOX_ID, subject, normalized_subject: subject, last_message_at: at, last_sent_at: at, unread_count: 0 },
    });
    await db.messages.create({
      data: {
        thread_id: t.id, mailbox_id: MAILBOX_ID, external_message_id: `<tabs-long-${i}@e2e.test>`, direction: 'outgoing',
        from_name: '営業チーム', from_email: 'sales@e2e.test', to_raw: 'customer@example.com', subject, text_body: '本文', sent_at: at, received_at: at,
      },
    });
    // read: these threads must not appear in 未読, so the two tabs have very different heights
    await db.thread_reads.create({ data: { thread_id: t.id, user_id: USERS.sato.id, last_read_at: new Date(now) } });
  }
  const at = new Date(now - LONG * 60_000);
  const subject = 'タブ幅の確認 未読';
  const unread = await db.threads.create({
    data: { mailbox_id: MAILBOX_ID, subject, normalized_subject: subject, last_message_at: at, last_received_at: at, unread_count: 1 },
  });
  await db.messages.create({
    data: {
      thread_id: unread.id, mailbox_id: MAILBOX_ID, external_message_id: '<tabs-unread@e2e.test>', direction: 'incoming',
      from_name: '差出人', from_email: 'x@example.com', to_raw: 'sales@e2e.test', subject, text_body: '未読です', sent_at: at, received_at: at,
    },
  });
});
test.afterAll(async () => { await db.messages.deleteMany({}); await db.threads.deleteMany({}); });

const segmentRect = (page: Page) => page.evaluate(() => {
  const button = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('個人メール'));
  const rect = button?.parentElement?.getBoundingClientRect();
  return rect ? { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width) } : null;
});

async function openTeamAll(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/threads');
  await expect(page.getByRole('heading', { name: 'メール', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /共有メール/ }).first().click();
  await page.getByRole('button', { name: 'すべて', exact: true }).click();
  await expect(page.getByText('タブ幅の確認 00').filter({ visible: true }).first()).toBeVisible();
}

test('タブを切り替えても、個人メール/共有メールの位置と幅は変わらない', async ({ page }) => {
  await openTeamAll(page);
  const before = await segmentRect(page);
  // the scrollbar is always reserved, so the centered segment cannot be resized when the list gets shorter
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY)).toBe('scroll');

  await page.getByRole('button', { name: '未読', exact: true }).click();
  await expect(page.getByText('タブ幅の確認 未読').filter({ visible: true }).first()).toBeVisible();
  expect(await segmentRect(page)).toEqual(before);
});

test('一覧と本文が横に並ぶ幅: 一覧だけがスクロールし、タブを切り替えると先頭に戻る。上のタブは動かない', async ({ page }) => {
  await openTeamAll(page);
  const before = await segmentRect(page);
  const scroller = page.getByTestId('mail-list').locator('> div').last();
  await scroller.evaluate(el => el.scrollTo(0, 400));
  expect(await scroller.evaluate(el => el.scrollTop)).toBe(400);
  expect(await segmentRect(page)).toEqual(before);
  await page.getByRole('button', { name: '未読', exact: true }).click();
  await expect(page.getByText('タブ幅の確認 未読').filter({ visible: true }).first()).toBeVisible();
  expect(await scroller.evaluate(el => el.scrollTop)).toBe(0);
  expect(await segmentRect(page)).toEqual(before);
});

test('一覧だけの幅: スクロールした状態からタブを切り替えても、セグメントはその場で上に動かない', async ({ page }) => {
  await openTeamAll(page);
  await page.setViewportSize({ width: 1100, height: 800 });
  const top = (await segmentRect(page))!.y;
  await page.evaluate(() => window.scrollTo(0, 120));
  expect(await page.evaluate(() => window.scrollY)).toBe(120);

  await page.getByRole('button', { name: '未読', exact: true }).click();
  // switchTab scrolls to the top in the click itself, before the shorter list can clamp the position
  const rightAfterClick = await page.evaluate(() => {
    const button = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('個人メール'));
    const rect = button?.parentElement?.getBoundingClientRect();
    return { scrollY: window.scrollY, y: rect ? Math.round(rect.y) : null };
  });
  expect(rightAfterClick).toEqual({ scrollY: 0, y: top });

  await expect(page.getByText('タブ幅の確認 未読').filter({ visible: true }).first()).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
