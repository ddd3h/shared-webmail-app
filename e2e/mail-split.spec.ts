import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { AUTH, MAILBOX_ID } from './helpers/constants';
import { db } from './helpers/db';

// From 1200px on the mail list and the open mail are side by side. The list must stay as it is while mail after mail is opened.
test.describe.configure({ mode: 'serial' });
test.use({ storageState: AUTH.sato });

const N = 30;
const subjectOf = (i: number) => `横並びの確認 ${String(i).padStart(2, '0')}`;
const clean = async () => { await db.thread_state_history.deleteMany({}); await db.thread_reads.deleteMany({}); await db.messages.deleteMany({}); await db.threads.deleteMany({}); };

test.beforeEach(async () => {
  await clean();
  for (let i = 0; i < N; i++) {
    const at = new Date(Date.now() - (i + 1) * 60_000); // 00 is the newest
    const t = await db.threads.create({ data: { mailbox_id: MAILBOX_ID, subject: subjectOf(i), normalized_subject: subjectOf(i), last_message_at: at, last_received_at: at, unread_count: 1, status: 'open' } });
    await db.messages.create({ data: { thread_id: t.id, mailbox_id: MAILBOX_ID, external_message_id: `<split-${i}@e2e.test>`, direction: 'incoming', from_name: `差出人${i}`, from_email: `s${i}@example.com`, to_raw: 'sales@e2e.test', subject: subjectOf(i), text_body: `本文その${i}`, sent_at: at, received_at: at } });
  }
});
test.afterAll(clean);

const list = (page: Page) => page.getByTestId('mail-list');
const row = (page: Page, i: number) => list(page).getByTestId('thread-row').filter({ hasText: subjectOf(i) });
const body = (page: Page, i: number) => page.getByText(`本文その${i}`, { exact: true }).filter({ visible: true });
const scroller = (page: Page) => list(page).locator('> div').last();

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 800 });
  await page.goto('/threads?view=team');
  await expect(row(page, 0)).toBeVisible();
}

test('一覧から開くと、一覧を残したまま右に本文が出る。続けて別のメールを開いても、一覧の並びとスクロール位置は変わらない', async ({ page }) => {
  await open(page, 1440);
  await expect(page.getByText('メールを選ぶと、ここに本文が出ます')).toBeVisible();
  await scroller(page).evaluate(el => el.scrollTo(0, 500));
  await row(page, 12).click();
  await expect(page).toHaveURL(/\/threads\/[^/]+$/);
  await expect(body(page, 12)).toBeVisible();
  // 「未読」 is shown: the mail is read now, and its row is still there
  await expect(row(page, 12)).toBeVisible();
  await expect(row(page, 12)).not.toHaveAttribute('data-unread', 'true');
  await expect(row(page, 12).getByRole('link')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('unread-team')).toHaveText(String(N - 1));
  await row(page, 13).click();
  await expect(body(page, 13)).toBeVisible();
  await expect(body(page, 12)).toHaveCount(0);
  await expect(row(page, 12)).toBeVisible();
  expect(await scroller(page).evaluate(el => el.scrollTop)).toBe(500);
  // another tab and back: now only what is still unread
  await list(page).getByRole('button', { name: 'すべて', exact: true }).click();
  await list(page).getByRole('button', { name: '未読', exact: true }).click();
  await expect(row(page, 0)).toBeVisible();
  await expect(row(page, 12)).toHaveCount(0);
});

test('一覧には、PCでもスマホでも差出人のアイコンが1つ出る（ロゴがなければ頭文字）', async ({ page }) => {
  await page.route('**/api/sender-icon**', r => r.fulfill({ status: 404, body: '' }));
  for (const width of [1440, 1000, 390]) {
    await open(page, width);
    await expect(row(page, 0).getByText('差', { exact: true }).filter({ visible: true }), `width ${width}`).toHaveCount(1);
  }
});

test('削除すると、次のメールが開く。一番下のメールなら、その上のメールが開く', async ({ page }) => {
  await open(page, 1440);
  page.on('dialog', d => d.accept());
  const remove = async () => {
    await page.getByRole('button', { name: 'その他の操作' }).click();
    await page.getByRole('button', { name: '削除', exact: true }).click();
  };
  await row(page, 3).click();
  await expect(body(page, 3)).toBeVisible();
  await remove();
  await expect(body(page, 4)).toBeVisible();
  await expect(row(page, 3)).toHaveCount(0);
  await row(page, N - 1).click();
  await expect(body(page, N - 1)).toBeVisible();
  await remove();
  await expect(body(page, N - 2)).toBeVisible();
});

test('状態や担当を本文側で変えると、一覧の行もすぐ変わる。一覧でまとめて変えると、本文側も変わる', async ({ page }) => {
  await open(page, 1440);
  await row(page, 5).click();
  await expect(body(page, 5)).toBeVisible();
  await expect(row(page, 5)).toContainText('未対応');
  await page.getByTitle('ステータスを変更').click();
  await page.getByRole('button', { name: '対応中', exact: true }).last().click();
  await expect(row(page, 5)).toContainText('対応中');
  await row(page, 5).hover();
  await row(page, 5).getByRole('checkbox').click();
  await page.getByTestId('bulk-bar').getByLabel('ステータスを変更').selectOption('done');
  await expect(page.getByTitle('ステータスを変更')).toContainText('完了');
});

test('リンクから直接開くと、そのメールのある一覧（共有メール）が横に出る', async ({ page }) => {
  const t = await db.threads.findFirstOrThrow({ where: { subject: subjectOf(7) } });
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto(`/threads/${t.id}`);
  await expect(body(page, 7)).toBeVisible();
  await expect(row(page, 7)).toBeVisible();
  await expect(list(page).getByRole('button', { name: /共有メール/ })).toHaveAttribute('aria-pressed', 'true');
});

test('幅1200px未満では、一覧と本文は別の画面。戻ると一覧の元の位置に戻る', async ({ page }) => {
  await open(page, 1199);
  await expect(page.getByText('メールを選ぶと、ここに本文が出ます')).toBeHidden();
  await list(page).getByRole('button', { name: 'すべて', exact: true }).click();
  await expect(row(page, 20)).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 600));
  await row(page, 14).click();
  await expect(body(page, 14)).toBeVisible();
  await expect(list(page)).toBeHidden();
  await page.getByRole('link', { name: '受信トレイ' }).click();
  await expect(list(page)).toBeVisible();
  await expect(body(page, 14)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(600);
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(page.getByText('メールを選ぶと、ここに本文が出ます')).toBeVisible();
});

test('キーボードだけで開ける: 件名はリンクで、Enter で本文が出る', async ({ page }) => {
  await open(page, 1440);
  await row(page, 1).getByRole('link').focus();
  await page.keyboard.press('Enter');
  await expect(body(page, 1)).toBeVisible();
});
