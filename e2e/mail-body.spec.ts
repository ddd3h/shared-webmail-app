import type { Browser, Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { AUTH, MAILBOX_ID } from './helpers/constants';
import { db } from './helpers/db';

test.describe.configure({ mode: 'serial' });
test.use({ storageState: AUTH.sato });

const threads: string[] = [];

async function createThread(subject: string, text: string | null, html: string | null) {
  const at = new Date(Date.now() - 3600_000);
  const t = await db.threads.create({
    data: { mailbox_id: MAILBOX_ID, subject, normalized_subject: subject, last_message_at: at, last_received_at: at, unread_count: 1 },
  });
  threads.push(t.id);
  await db.messages.create({
    data: {
      thread_id: t.id, mailbox_id: MAILBOX_ID, external_message_id: `<${t.id}@e2e.test>`, direction: 'incoming',
      from_name: '送信者', from_email: 'x@example.com', to_raw: 'a@e2e.test', subject, text_body: text, html_body: html, sent_at: at, received_at: at,
    },
  });
  return t.id;
}

// The HTML body lives in an iframe whose height is set from the mail's own content.
async function bodyMetrics(page: Page) {
  return page.evaluate(() => {
    const frame = document.querySelector('iframe[title="メール本文"]') as HTMLIFrameElement | null;
    if (!frame) return null;
    const doc = frame.contentDocument!;
    const last = doc.body.lastElementChild as HTMLElement | null;
    return {
      height: Math.round(frame.getBoundingClientRect().height),
      rootScrollHeight: doc.documentElement.scrollHeight,
      lastBottom: last ? Math.round(last.getBoundingClientRect().bottom) : null,
      clientHeight: doc.documentElement.clientHeight,
    };
  });
}

async function openThread(page: Page, id: string, subject: string) {
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.goto(`/threads/${id}`);
  await expect(page.getByRole('heading', { name: subject })).toBeVisible();
  await expect.poll(async () => (await bodyMetrics(page))?.height ?? 0).toBeGreaterThan(0);
}

// The same page/component, but with the phone viewport and the mobile layout (dates move, header collapses).
async function openMobileThread(browser: Browser, id: string, subject: string) {
  const ctx = await browser.newContext({
    storageState: AUTH.sato,
    viewport: { width: 393, height: 851 },
    isMobile: true,
    hasTouch: true,
    locale: 'ja-JP',
  });
  const page = await ctx.newPage();
  await page.goto(`/threads/${id}`);
  await expect(page.getByRole('heading', { name: subject })).toBeVisible();
  await expect.poll(async () => (await bodyMetrics(page))?.height ?? 0).toBeGreaterThan(0);
  return { ctx, page };
}

test.beforeAll(async () => {
  await db.messages.deleteMany({}); await db.threads.deleteMany({});
});
test.afterAll(async () => {
  if (threads.length) {
    await db.messages.deleteMany({ where: { thread_id: { in: threads } } });
    await db.threads.deleteMany({ where: { id: { in: threads } } });
  }
});

test('短いHTMLメールでも、本文の下に大きな空白を残さない', async ({ page }) => {
  const subject = '短いHTMLメール';
  const id = await createThread(subject, null, '<div>一行目です。</div><div>二行目です。</div>');
  await openThread(page, id, subject);
  const m = (await bodyMetrics(page))!;
  // 2行 = 36px ほど。iframe の既定高さ 150px のままになっていないこと。
  expect(m.height, JSON.stringify(m)).toBeLessThan(100);
  expect(m.height).toBeGreaterThanOrEqual(m.rootScrollHeight);
});

test('p の下マージンがあるメールでも、最後の行を切らない', async ({ page }) => {
  const subject = '段落のHTMLメール';
  const id = await createThread(subject, null, '<p>一行目です。</p><p>二行目です。</p>');
  await openThread(page, id, subject);
  const m = (await bodyMetrics(page))!;
  expect(m.height, JSON.stringify(m)).toBeLessThan(120);
  expect(m.height).toBeGreaterThanOrEqual(m.rootScrollHeight);
  expect(m.lastBottom!).toBeLessThanOrEqual(m.clientHeight);
});

test('長いHTMLメールは今までどおり全文の高さになる', async ({ page }) => {
  const subject = '長いHTMLメール';
  const html = Array.from({ length: 30 }, (_, i) => `<div>${i + 1}行目です。</div>`).join('');
  const id = await createThread(subject, null, html);
  await openThread(page, id, subject);
  const m = (await bodyMetrics(page))!;
  expect(m.height).toBeGreaterThan(500);
  expect(m.height).toBeGreaterThanOrEqual(m.rootScrollHeight);
});

test('スマホ幅でも、短いHTMLメールの下に大きな空白を残さない', async ({ browser }) => {
  const subject = 'スマホ幅の短いHTMLメール';
  const id = await createThread(subject, null, '<div>一行目です。</div><div>二行目です。</div>');
  const { ctx, page } = await openMobileThread(browser, id, subject);
  try {
    const m = (await bodyMetrics(page))!;
    // iframe の既定高さ 150px のままにならず、本文の高さに合っていること
    expect(m.height, JSON.stringify(m)).toBeLessThan(120);
    expect(m.height).toBeGreaterThanOrEqual(m.rootScrollHeight);
  } finally {
    await ctx.close();
  }
});

test('スマホ幅でも、p の下マージンがあるメールで最後の行を切らない', async ({ browser }) => {
  const subject = 'スマホ幅の段落HTMLメール';
  const id = await createThread(subject, null, '<p>一行目です。</p><p>二行目です。</p>');
  const { ctx, page } = await openMobileThread(browser, id, subject);
  try {
    const m = (await bodyMetrics(page))!;
    expect(m.height, JSON.stringify(m)).toBeLessThan(150);
    expect(m.height).toBeGreaterThanOrEqual(m.rootScrollHeight);
    expect(m.lastBottom!).toBeLessThanOrEqual(m.clientHeight);
  } finally {
    await ctx.close();
  }
});
