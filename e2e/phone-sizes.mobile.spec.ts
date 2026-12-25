import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { AUTH, MAILBOX_ID, USERS } from './helpers/constants';
import { db } from './helpers/db';
import { hasHorizontalOverflow } from './helpers/ui';

// The mail on the phones people here use. The heights are what is left between the browser's own bars.
const PHONES = [{ name: 'Galaxy S24', width: 360, height: 660 }, { name: 'iPhone 18 Pro', width: 402, height: 740 }];

test.use({ storageState: AUTH.admin }); // may reply and choose who is in charge

const LONG = '【ご確認のお願い】導入時期・初期費用・データ移行期間・サポート体制に関するご質問（営業本部より）';
const RULE = '━'.repeat(36);
const NEWS = '<table width="600" style="width:600px"><tr><td width="300" style="width:300px">左の記事です。画面の幅に合わせて折り返します。</td><td width="300" style="width:300px">右の記事です。画面の幅に合わせて折り返します。</td></tr><tr><td colspan="2"><div style="width:552px">お知らせの本文です。画面の幅に合わせて折り返します。</div></td></tr></table>';
const FIGURES = `<p>お見積もりです。</p><table border="1"><tr>${['品名', '数量', '単価（税抜）', '金額（税抜）', '納期の目安', '備考'].map(h => `<th>${h}</th>`).join('')}</tr><tr>${['クラウド移行支援サービス 基本プラン', '1', '480,000円', '480,000円', '2027年1月末', '初期設定を含む'].map(c => `<td>${c}</td>`).join('')}</tr></table>`;
const PIC = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120"><rect width="300" height="120" fill="#0b3d91"/></svg>').toString('base64')}`;
const PICTURES = `<table width="600"><tr><td><img src="${PIC}" width="300" height="120"></td><td><img src="${PIC}" width="300" height="120"></td></tr></table><p>写真の説明です。</p>`;
const ids: Record<string, string> = {};

test.beforeAll(async () => {
  await db.drafts.deleteMany({}); await db.messages.deleteMany({}); await db.threads.deleteMany({});
  const mails = {
    text: { subject: LONG, text_body: `お世話になっております。\n${RULE}\n${Array.from({ length: 60 }, (_, i) => `${i + 1}行目の本文です。`).join('\n')}` },
    news: { subject: '600pxのお知らせ', html_body: NEWS },
    figures: { subject: '表のあるメール', html_body: FIGURES },
    pictures: { subject: '写真が2枚並ぶメール', html_body: PICTURES },
  };
  for (const [key, mail] of Object.entries(mails)) {
    const at = new Date(Date.now() - 3600_000);
    const t = await db.threads.create({ data: { mailbox_id: MAILBOX_ID, subject: mail.subject, normalized_subject: mail.subject, last_message_at: at, last_received_at: at, unread_count: 1, assigned_user_id: USERS.sato.id, status: 'in_progress' } });
    ids[key] = t.id;
    await db.messages.create({ data: { thread_id: t.id, mailbox_id: MAILBOX_ID, external_message_id: `<phone-${key}@e2e.test>`, direction: 'incoming', from_name: '山本', from_email: 'yamamoto.kentaro@client-a.example.jp', to_raw: 'sales@e2e.test', sent_at: at, received_at: at, ...mail } });
  }
});
test.afterAll(async () => { await db.drafts.deleteMany({}); await db.messages.deleteMany({}); await db.threads.deleteMany({}); });

const open = async (page: Page, key: string, subject: string) => { await page.goto(`/threads/${ids[key]}`); await expect(page.getByRole('heading', { level: 1, name: subject })).toBeVisible(); };
const frame = (page: Page) => page.locator('iframe[title="メール本文"]');

for (const { name, width, height } of PHONES) {
  test.describe(`${name}（${width}×${height}）`, () => {
    test.use({ viewport: { width, height } });

    test('状態・担当・重要度・その他の操作は、画面の下から出て、外にはみ出さない', async ({ page }) => {
      await open(page, 'text', LONG);
      for (const button of [page.getByTitle('ステータスを変更'), page.getByTitle('担当者を変更'), page.getByTestId('importance-chip'), page.getByRole('button', { name: 'その他の操作' })]) {
        const b = (await button.boundingBox())!;
        expect(b.x + b.width).toBeLessThanOrEqual(width);
        await button.tap();
        const sheet = page.getByRole('dialog');
        await expect(sheet).toBeVisible();
        const s = (await sheet.boundingBox())!;
        expect([s.x, s.width]).toEqual([0, width]);
        expect(s.y).toBeGreaterThan(0);
        expect(Math.round(s.y + s.height)).toBe(height);
        for (const row of await sheet.getByRole('button').all()) expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        expect(await hasHorizontalOverflow(page)).toBe(false);
        expect(await page.evaluate(() => innerWidth)).toBe(width); // the page was not widened to make room
        await page.keyboard.press('Escape');
        await expect(sheet).toHaveCount(0);
      }
    });

    test('件名は全部読める。読み進めると1行の見出しだけが残り、丸いボタンは止まると消える', async ({ page }) => {
      await open(page, 'text', LONG);
      const heading = page.getByRole('heading', { level: 1, name: LONG });
      expect(await heading.evaluate(h => h.scrollHeight <= h.clientHeight + 1)).toBe(true);
      const bar = page.getByTestId('mail-bar-title');
      await expect(bar).not.toHaveText(LONG);
      await page.evaluate(() => window.scrollTo(0, 700));
      await expect(bar).toHaveText(LONG);
      expect((await bar.locator('..').boundingBox())!.height).toBeLessThanOrEqual(60);
      await expect(page.getByRole('button', { name: 'ページ先頭へ' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'ページ先頭へ' })).toBeHidden();
    });

    test('文字で引いた長い線は、折り返さず1行に収まる', async ({ page }) => {
      await open(page, 'text', LONG);
      const line = page.getByText(RULE, { exact: true });
      expect((await line.boundingBox())!.height).toBeLessThan(40);
      expect(await hasHorizontalOverflow(page)).toBe(false);
    });

    test('幅600pxのHTMLメールは、画面の幅で折り返す', async ({ page }) => {
      await open(page, 'news', '600pxのお知らせ');
      await expect.poll(() => frame(page).evaluate((f: HTMLIFrameElement) => f.contentDocument!.documentElement.scrollWidth - f.clientWidth)).toBeLessThanOrEqual(1);
      expect(await frame(page).evaluate((f: HTMLIFrameElement) => f.contentDocument!.body.style.zoom)).toBe(''); // by wrapping, not with smaller letters
    });

    test('横に並んだ写真も、画面の幅に収まる', async ({ page }) => {
      await open(page, 'pictures', '写真が2枚並ぶメール');
      const right = () => frame(page).evaluate((f: HTMLIFrameElement) => { const i = Array.from(f.contentDocument!.images); return i.length === 2 && i.every(x => x.complete && x.offsetWidth > 60) ? Math.max(...i.map(x => x.getBoundingClientRect().right)) - f.clientWidth : 999; });
      await expect.poll(right).toBeLessThanOrEqual(1);
    });

    test('列の多い表は、文字を読める幅のまま、表だけが横に動く', async ({ page }) => {
      await open(page, 'figures', '表のあるメール');
      const sizes = () => frame(page).evaluate((f: HTMLIFrameElement) => {
        const box = f.contentDocument!.querySelector('.fit-scroll');
        return { page: f.contentDocument!.documentElement.scrollWidth <= f.clientWidth + 1, scrolls: !!box && box.scrollWidth > box.clientWidth, name: f.contentDocument!.querySelector('td')!.offsetWidth };
      });
      await expect.poll(async () => (await sizes()).scrolls).toBe(true);
      const s = await sizes();
      expect(s.page).toBe(true);
      expect(s.name).toBeGreaterThan(100);
    });

    test('返信の宛先は全部読め、BCCのボタンに重ならない', async ({ page }) => {
      await open(page, 'text', LONG);
      await page.getByRole('button', { name: '返信', exact: true }).first().tap();
      const address = page.getByText('yamamoto.kentaro@client-a.example.jp', { exact: true }).last();
      await expect(address).toBeVisible();
      expect(await address.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
      const chip = (await address.locator('..').boundingBox())!, bcc = (await page.getByRole('button', { name: 'BCC', exact: true }).boundingBox())!;
      expect(chip.x + chip.width).toBeLessThanOrEqual(bcc.x);
      expect(await hasHorizontalOverflow(page)).toBe(false);
    });
  });
}

test('幅の狭いパソコンの窓（800px）では、ボタンの下に開き、窓の外に出ない', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 700 });
  await open(page, 'text', LONG);
  await page.getByTestId('importance-chip').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const b = (await page.getByTestId('importance-set-low').boundingBox())!;
  expect(b.x + b.width).toBeLessThanOrEqual(800);
  expect(await hasHorizontalOverflow(page)).toBe(false);
});
