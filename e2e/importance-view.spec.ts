import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { AUTH, MAILBOX_ID, USERS } from './helpers/constants';
import { db } from './helpers/db';

// 重要度モード (docs/37_mail_importance.md): the list switches between date order and three panels (最重要 / 重要 / その他)
// in one tap; a thread or its sender can be moved to another tier. The tiers are seeded here: how they are worked out
// is covered by tests/unit/importance*.test.ts.
test.describe.configure({ mode: 'serial' });
test.use({ storageState: AUTH.sato });

const NEWS = 'news@shop.example';
type Seed = { subject: string; importance: 'high' | 'normal' | 'low'; reason: string; from: string; minutesAgo: number };
const SEEDS: Seed[] = [
  { subject: '重要度 至急の件', importance: 'high', reason: 'urgent', from: 'boss@client.example', minutesAgo: 30 },
  { subject: '重要度 お見積り', importance: 'normal', reason: 'direct', from: 'tanaka@client.example', minutesAgo: 20 },
  { subject: '重要度 メルマガ1', importance: 'low', reason: 'bulk', from: NEWS, minutesAgo: 5 },
  { subject: '重要度 メルマガ2', importance: 'low', reason: 'bulk', from: NEWS, minutesAgo: 10 },
];
const ids: Record<string, string> = {};

async function seed() {
  await db.importance_senders.deleteMany({});
  await db.hidden_team_mailboxes.deleteMany({});
  await db.drafts.deleteMany({});
  await db.messages.deleteMany({}); await db.threads.deleteMany({});
  for (const s of SEEDS) {
    const at = new Date(Date.now() - s.minutesAgo * 60_000);
    const t = await db.threads.create({
      data: {
        mailbox_id: MAILBOX_ID, subject: s.subject, normalized_subject: s.subject, last_message_at: at, last_received_at: at, unread_count: 1,
        // scored already: the backfill of the test server must not touch them
        importance: s.importance, importance_reason: s.reason, importance_scored_at: new Date(),
      },
    });
    ids[s.subject] = t.id;
    await db.messages.create({
      data: {
        thread_id: t.id, mailbox_id: MAILBOX_ID, external_message_id: `<imp-${t.id}@e2e.test>`, direction: 'incoming',
        from_name: s.from.split('@')[0], from_email: s.from, to_raw: 'sales@e2e.test', subject: s.subject, text_body: '本文', sent_at: at, received_at: at,
      },
    });
  }
}

test.beforeAll(seed);
test.afterAll(async () => {
  await db.importance_senders.deleteMany({});
  await db.messages.deleteMany({}); await db.threads.deleteMany({});
});

const panel = (page: Page, level: 'high' | 'normal' | 'low') => page.getByTestId(`importance-panel-${level}`);

async function openTeamList(page: Page) {
  await page.goto('/threads?view=team');
  await expect(page.getByTestId('view-importance')).toBeVisible();
}

// Each test has a fresh browser profile: the view starts in date order
async function openImportanceView(page: Page, openLow = false) {
  await openTeamList(page);
  await page.getByTestId('view-importance').click();
  await expect(page.getByTestId('importance-panels')).toBeVisible();
  if (openLow) {
    await panel(page, 'low').getByRole('button', { name: /その他/ }).click();
    await expect(panel(page, 'low').getByRole('button', { name: /その他/ })).toHaveAttribute('aria-expanded', 'true');
  }
}

test('API: importance で段ごとに絞れて、limit で件数を区切れる。件数は段の全体', async ({ as }) => {
  const sato = await as('sato');
  const get = async (q: string) => (await sato.get(`/api/threads?type=team${q}`)).json();
  const low = await get('&importance=low');
  expect(low.items.map((i: { subject: string }) => i.subject)).toEqual(['重要度 メルマガ1', '重要度 メルマガ2']);
  expect(low.items[0]).toMatchObject({ importance: 'low', importance_reason: 'bulk' });
  expect(low.totalCount).toBe(2);
  const first = await get('&importance=low&limit=1');
  expect(first.items).toHaveLength(1);
  expect(first.totalCount).toBe(2);
  expect(first.nextCursor).not.toBeNull();
  // an unknown tier is ignored: the whole list
  expect((await get('&importance=urgent')).totalCount).toBe(4);
});

test('API: 段の手動変更は閲覧できる人だけ。値が違えば 400', async ({ as }) => {
  const id = ids['重要度 お見積り'];
  expect((await (await as('suzuki')).put(`/api/threads/${id}/importance`, { data: { level: 'high' } })).status()).toBe(403);
  expect((await (await as('sato')).put(`/api/threads/${id}/importance`, { data: { level: 'urgent' } })).status()).toBe(400);
  expect((await (await as('sato')).put('/api/threads/no-such-thread/importance', { data: { level: 'high' } })).status()).toBe(404);
  const t = await db.threads.findUniqueOrThrow({ where: { id } });
  expect(t).toMatchObject({ importance: 'normal', importance_manual: false });
});

test('1タップで重要度表示になり、3段に分かれる。その他は畳まれていて、開くと中が見える', async ({ page }) => {
  await openTeamList(page);
  await expect(page.getByTestId('view-time')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('importance-panels')).toHaveCount(0);

  await page.getByTestId('view-importance').click();
  await expect(page.getByTestId('view-importance')).toHaveAttribute('aria-pressed', 'true');
  await expect(panel(page, 'high').getByText('重要度 至急の件').filter({ visible: true })).toBeVisible();
  await expect(panel(page, 'normal').getByText('重要度 お見積り').filter({ visible: true })).toBeVisible();
  await expect(page.getByTestId('importance-count-high')).toHaveText('1 件');
  await expect(page.getByTestId('importance-count-normal')).toHaveText('1 件');
  await expect(page.getByTestId('importance-count-low')).toHaveText('2 件');
  // その他 starts folded
  await expect(panel(page, 'low').getByText('重要度 メルマガ1')).toHaveCount(0);
  await panel(page, 'low').getByRole('button', { name: /その他/ }).click();
  await expect(panel(page, 'low').getByText('重要度 メルマガ1').filter({ visible: true })).toBeVisible();

  // the order on screen: 最重要, 重要, その他
  const boxes = await Promise.all((['high', 'normal', 'low'] as const).map(l => panel(page, l).boundingBox()));
  expect(boxes[0]!.y).toBeLessThan(boxes[1]!.y);
  expect(boxes[1]!.y).toBeLessThan(boxes[2]!.y);
});

test('表示の切り替えと段の開閉は、読み込み直しても残る', async ({ page }) => {
  await openImportanceView(page, true);
  await page.reload();
  await expect(page.getByTestId('view-importance')).toHaveAttribute('aria-pressed', 'true');
  await expect(panel(page, 'low').getByText('重要度 メルマガ1').filter({ visible: true })).toBeVisible();
  await page.getByTestId('view-time').click();
  await expect(page.getByTestId('importance-panels')).toHaveCount(0);
  await expect(page.getByText('重要度 お見積り').filter({ visible: true })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('view-time')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('importance-panels')).toHaveCount(0);
});

test('送信済み・迷惑メールのタブでは切り替えが出ず、いつもの一覧になる', async ({ page }) => {
  await openImportanceView(page);
  await page.getByRole('button', { name: 'その他', exact: true }).click(); // the tabs that are used less, in a menu
  await page.getByRole('button', { name: '送信済み', exact: true }).click();
  await expect(page.getByTestId('view-importance')).toHaveCount(0);
  await expect(page.getByTestId('importance-panels')).toHaveCount(0);
  await page.getByRole('button', { name: '送信済み', exact: true }).click(); // the menu now carries the name of what is shown
  await page.getByRole('button', { name: '迷惑メール', exact: true }).click();
  await expect(page.getByTestId('view-importance')).toHaveCount(0);
  await page.getByRole('button', { name: 'すべて', exact: true }).click();
  await expect(page.getByTestId('importance-panels')).toBeVisible();
});

test('選んで「最重要にする（差出人も）」: そのメールも、同じ差出人の別のメールも最重要に移り、差出人が覚えられる', async ({ page }) => {
  await openImportanceView(page, true);
  const row = panel(page, 'low').getByText('重要度 メルマガ1').filter({ visible: true });
  await row.hover();
  await panel(page, 'low').locator('input[type="checkbox"]').first().click();
  await page.getByTestId('bulk-importance').filter({ visible: true }).selectOption('high:sender');

  await expect(panel(page, 'high').getByText('重要度 メルマガ1').filter({ visible: true })).toBeVisible();
  await expect(panel(page, 'high').getByText('重要度 メルマガ2').filter({ visible: true })).toBeVisible();
  await expect(page.getByTestId('importance-count-high')).toHaveText('3 件');
  await expect(page.getByTestId('importance-count-low')).toHaveText('0 件');
  await expect(panel(page, 'low').getByText('ありません')).toBeVisible();

  expect(await db.importance_senders.findMany({ select: { mailbox_id: true, address: true, level: true } })).toEqual([{ mailbox_id: MAILBOX_ID, address: NEWS, level: 'high' }]);
  expect(await db.threads.findUniqueOrThrow({ where: { id: ids['重要度 メルマガ1'] }, select: { importance: true, importance_manual: true, importance_reason: true } }))
    .toEqual({ importance: 'high', importance_manual: true, importance_reason: 'manual' });
  expect(await db.threads.findUniqueOrThrow({ where: { id: ids['重要度 メルマガ2'] }, select: { importance: true, importance_manual: true, importance_reason: true } }))
    .toEqual({ importance: 'high', importance_manual: false, importance_reason: 'sender' });
});

test('共有メールの段はチームで同じ: 別の人にも最重要に見える', async ({ as }) => {
  const high = await (await (await as('tanaka')).get('/api/threads?type=team&importance=high')).json();
  expect(high.items.map((i: { subject: string }) => i.subject).sort()).toEqual(['重要度 メルマガ1', '重要度 メルマガ2', '重要度 至急の件'].sort());
});

test('スレッドの画面で段を変えられ、判定の理由が出る', async ({ page }) => {
  const id = ids['重要度 お見積り'];
  await page.goto(`/threads/${id}`);
  await expect(page.getByRole('heading', { name: '重要度 お見積り' })).toBeVisible();
  await expect(page.getByTestId('importance-chip')).toContainText('重要');
  await page.getByTestId('importance-chip').click();
  await expect(page.getByText('自動判定: 直接届いたメール')).toBeVisible();
  await page.getByTestId('importance-set-low').click();
  await expect(page.getByTestId('importance-chip')).toContainText('その他');
  await expect.poll(async () => (await db.threads.findUniqueOrThrow({ where: { id } })).importance).toBe('low');
  const t = await db.threads.findUniqueOrThrow({ where: { id } });
  expect(t.importance_manual).toBe(true);
  // only this thread: the sender is not remembered
  expect(await db.importance_senders.count({ where: { address: 'tanaka@client.example' } })).toBe(0);
  const audit = await db.audit_logs.findFirst({ where: { action_type: 'change_importance', target_id: id }, orderBy: { created_at: 'desc' } });
  expect(audit?.actor_user_id).toBe(USERS.sato.id);
});

test('「さらに表示」で20件ずつ増え、表示中の行は残ったまま続きが足される', async ({ page }) => {
  // after the tests above 重要 is empty: 23 threads make one full page of 20 and 3 more
  for (let i = 0; i < 23; i++) {
    const at = new Date(Date.now() - (60 + i) * 60_000);
    const subject = `重要度 続き ${String(i).padStart(2, '0')}`;
    const t = await db.threads.create({
      data: { mailbox_id: MAILBOX_ID, subject, normalized_subject: subject, last_message_at: at, last_received_at: at, unread_count: 1, importance: 'normal', importance_reason: 'direct', importance_scored_at: new Date() },
    });
    await db.messages.create({
      data: { thread_id: t.id, mailbox_id: MAILBOX_ID, external_message_id: `<imp-more-${i}@e2e.test>`, direction: 'incoming', from_name: '続き', from_email: `more${i}@client.example`, to_raw: 'sales@e2e.test', subject, text_body: '本文', sent_at: at, received_at: at },
    });
  }
  await openImportanceView(page);
  await expect(page.getByTestId('importance-count-normal')).toHaveText('23 件');
  await expect(panel(page, 'normal').getByText('重要度 続き 19').filter({ visible: true })).toBeVisible();
  await expect(panel(page, 'normal').getByText('重要度 続き 20')).toHaveCount(0);
  await panel(page, 'normal').getByRole('button', { name: 'さらに表示（残り 3 件）' }).click();
  await expect(panel(page, 'normal').getByText('重要度 続き 22').filter({ visible: true })).toBeVisible();
  await expect(panel(page, 'normal').getByText('重要度 続き 00').filter({ visible: true })).toBeVisible();
  await expect(panel(page, 'normal').getByRole('button', { name: /さらに表示/ })).toHaveCount(0);
});
