import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { AUTH, MAILBOX_ID, USERS } from './helpers/constants';
import { db } from './helpers/db';

// With no mail open the list has the whole window. From 1200px on an open mail stands beside it; the list must stay as it is while mail after mail is opened.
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
const widthOf = async (page: Page) => Math.round((await list(page).boundingBox())!.width);
const yOf = async (page: Page, i: number) => Math.round((await row(page, i).boundingBox())!.y);

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 800 });
  await page.goto('/threads?view=team');
  await expect(row(page, 0)).toBeVisible();
}

test('一覧から開くと、一覧を残したまま右に本文が出る。続けて別のメールを開いても、一覧の並びとスクロール位置は変わらない', async ({ page }) => {
  await open(page, 1440);
  await scroller(page).evaluate(el => el.scrollTo(0, 500));
  await row(page, 12).click();
  await expect(page).toHaveURL(/\/threads\/[^/]+$/);
  await expect(body(page, 12)).toBeVisible();
  // 「未読」 is shown: the mail is read now, and its row is still there
  await expect(row(page, 12)).toBeVisible();
  await expect(row(page, 12)).not.toHaveAttribute('data-unread', 'true');
  await expect(row(page, 12).getByRole('link')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('unread-team')).toHaveText(String(N - 1));
  const scrolled = await scroller(page).evaluate(el => el.scrollTop);
  await row(page, 13).click();
  await expect(body(page, 13)).toBeVisible();
  await expect(body(page, 12)).toHaveCount(0);
  await expect(row(page, 12)).toBeVisible();
  expect(await scroller(page).evaluate(el => el.scrollTop)).toBe(scrolled);
  // another tab and back: now only what is still unread
  await list(page).getByRole('button', { name: 'すべて', exact: true }).click();
  await list(page).getByRole('button', { name: '未読', exact: true }).click();
  await expect(row(page, 0)).toBeVisible();
  await expect(row(page, 12)).toHaveCount(0);
});

test('メールを開いていないときは、一覧が画面いっぱいに出る。開くと縮み、「閉じる」で戻る。見ていた行の位置は動かない', async ({ page }) => {
  await open(page, 1440);
  const full = await widthOf(page);
  expect(full).toBeGreaterThan(1200); // everything beside the menu (216px)
  await list(page).getByRole('button', { name: 'すべて', exact: true }).click();
  await expect(row(page, 20)).toBeVisible();
  await scroller(page).evaluate(el => el.scrollTo(0, 400));
  const before = await yOf(page, 14);
  await row(page, 14).click();
  await expect(body(page, 14)).toBeVisible();
  expect(await widthOf(page)).toBe(384);
  expect(Math.abs((await yOf(page, 14)) - before)).toBeLessThanOrEqual(1);
  const open14 = await yOf(page, 14);
  await page.getByRole('link', { name: 'メールを閉じる' }).click();
  await expect(page).toHaveURL(/\/threads$/);
  await expect(body(page, 14)).toHaveCount(0);
  await expect.poll(() => widthOf(page)).toBe(full);
  expect(Math.abs((await yOf(page, 14)) - open14)).toBeLessThan(120); // the first row in view is the one that stays exactly
});

test('担当者は、プロフィール画像で出る。画像がない人は頭文字。広い一覧では名前も出る', async ({ page }) => {
  const asked: string[] = [];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await page.route('**/api/users/*/avatar', r => { asked.push(new URL(r.request().url()).pathname); return r.fulfill({ contentType: 'image/png', body: png }); });
  const before = await db.users.findMany({ where: { id: { in: [USERS.sato.id, USERS.keiri.id] } }, select: { id: true, mattermost_user_id: true } });
  await db.users.update({ where: { id: USERS.keiri.id }, data: { mattermost_user_id: null } }); // (an earlier spec may have given one)
  await db.users.update({ where: { id: USERS.sato.id }, data: { mattermost_user_id: 'mm-split-sato' } });
  try {
    await db.threads.updateMany({ where: { subject: subjectOf(0) }, data: { assigned_user_id: USERS.sato.id } });
    await db.threads.updateMany({ where: { subject: subjectOf(1) }, data: { assigned_user_id: USERS.keiri.id } });
    await open(page, 1440);
    const who = (i: number, label: string) => row(page, i).getByRole('img', { name: label });
    await expect(who(0, `担当: ${USERS.sato.name}`).locator('img')).toHaveAttribute('src', `/api/users/${USERS.sato.id}/avatar`);
    await expect(who(0, `担当: ${USERS.sato.name}`)).toContainText(USERS.sato.name);
    await expect(who(1, `担当: ${USERS.keiri.name}`)).toContainText(USERS.keiri.name);
    await expect(who(1, `担当: ${USERS.keiri.name}`).locator('img')).toHaveCount(0);
    await expect(who(2, '未担当')).toBeVisible();
    expect(new Set(asked)).toEqual(new Set([`/api/users/${USERS.sato.id}/avatar`])); // nobody without a picture is asked for
  } finally { for (const u of before) await db.users.update({ where: { id: u.id }, data: { mattermost_user_id: u.mattermost_user_id } }); }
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
});

test('キーボードだけで開ける: 件名はリンクで、Enter で本文が出る', async ({ page }) => {
  await open(page, 1440);
  await row(page, 1).getByRole('link').focus();
  await page.keyboard.press('Enter');
  await expect(body(page, 1)).toBeVisible();
});
