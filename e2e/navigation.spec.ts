import { test, expect } from './fixtures';
import { AUTH, ROLES, USERS, type Role } from './helpers/constants';
import { resetOrg } from './helpers/seed';
import { hasHorizontalOverflow, openAccountMenu, sidebar } from './helpers/ui';

test.beforeAll(async () => { await resetOrg(); }); // the menu tests assume nobody heads a unit

// In the order they are on screen
const FIRST = ['メール', '予約送信', 'カレンダー', 'ToDo', '連絡帳'];
const WORK = ['勤怠・給与', '経費', '出張', '振込申請'];
const ORG = ['組織', '人事評価'];

const PAGES: { path: string; link: string; heading: string | RegExp }[] = [
  { path: '/calendar', link: 'カレンダー', heading: 'カレンダー' },
  { path: '/work', link: '勤怠・給与', heading: '勤怠・給与' },
  { path: '/expenses', link: '経費', heading: '経費申請' },
  { path: '/trips', link: '出張', heading: '出張申請' },
  { path: '/payments', link: '振込申請', heading: '振込申請' },
  { path: '/contacts', link: '連絡帳', heading: '連絡帳' },
];

type Page = import('@playwright/test').Page;
const entry = (page: Page, name: string) => sidebar(page).getByRole('link', { name, exact: true });

test.describe('PCのナビゲーション（左のメニュー）', () => {
  for (const role of ROLES) {
    const me = USERS[role];
    test.describe(`${me.name}（${me.role === 'admin' ? '管理者' : '一般'}）`, () => {
      test.use({ storageState: AUTH[role] });

      test('すべての項目が、開かなくても見えている。権限が要るものは、ある人にだけ出る', async ({ page }) => {
        await page.goto('/threads');
        const finance = me.role === 'admin' || !!me.is_accounting;
        // nobody has a unit in this test, so only admins can approve (and 役員, who decide each other's requests)
        const approves = me.role === 'admin' || me.worker_type === 'executive';
        const expected = [...FIRST, ...WORK, ...(approves ? ['チームの承認'] : []), ...(finance ? ['振込データ', 'オートフロー'] : []), ...ORG, '通知', ...(me.role === 'admin' ? ['管理'] : [])];
        await expect(entry(page, 'メール')).toBeVisible();
        await expect.poll(() => sidebar(page).getByRole('link').evaluateAll(els => els.map(e => e.getAttribute('aria-label')))).toEqual(expected);
        for (const name of expected) await expect(entry(page, name)).toBeVisible();
        await expect(sidebar(page).getByRole('group', { name: '申請・給与' })).toBeVisible();
        await expect(sidebar(page).getByRole('group', { name: '組織・人事' })).toBeVisible();
      });

      test('自分の名前を押すと、プロフィールとログアウトが出る', async ({ page }) => {
        await page.goto('/threads');
        await expect(entry(page, 'プロフィール')).toHaveCount(0);
        await openAccountMenu(page);
        await expect(entry(page, 'プロフィール')).toBeVisible();
        await expect(sidebar(page).getByRole('button', { name: 'ログアウト' })).toBeVisible();
      });
    });
  }

  test.describe('メニューの動き', () => {
    test.use({ storageState: AUTH.sato });

    for (const p of PAGES) {
      test(`「${p.link}」を開くと ${p.path} に移動し、見出しと現在地の強調が出る`, async ({ page }) => {
        await page.goto('/threads');
        await entry(page, p.link).click();
        await expect(page).toHaveURL(new RegExp(p.path));
        await expect(page.getByRole('heading', { level: 1, name: p.heading })).toBeVisible();
        await expect(entry(page, p.link)).toHaveAttribute('aria-current', 'page');
        await expect(sidebar(page).locator('[aria-current="page"]')).toHaveCount(1); // and nothing else
      });
    }

    test('アカウントメニューは Escape・外側クリック・もう一度のクリックで閉じる', async ({ page }) => {
      await page.goto('/threads');
      const trigger = sidebar(page).getByRole('button', { name: 'アカウントメニュー' });
      const item = entry(page, 'プロフィール');
      await trigger.click(); await expect(item).toBeVisible(); await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('Escape'); await expect(item).toHaveCount(0); await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await trigger.click(); await expect(item).toBeVisible();
      await page.locator('main').click({ position: { x: 5, y: 300 } }); await expect(item).toHaveCount(0);
      await trigger.click(); await expect(item).toBeVisible();
      await trigger.click(); await expect(item).toHaveCount(0);
    });

    test('「通知」「予約送信」「プロフィール」も開ける。移動するとアカウントメニューは閉じる', async ({ page }) => {
      await page.goto('/threads');
      await entry(page, '通知').click();
      await expect(page).toHaveURL(/\/notifications/);
      await entry(page, '予約送信').click();
      await expect(page).toHaveURL(/\/scheduled/);
      await openAccountMenu(page);
      await entry(page, 'プロフィール').click();
      await expect(page).toHaveURL(/\/profile/);
      await expect(entry(page, 'プロフィール')).toHaveCount(0);
    });

    test('自分の名前がメニューに出る', async ({ page }) => {
      await page.goto('/threads');
      await expect(sidebar(page).getByText('佐藤', { exact: true })).toBeVisible();
    });

    test('キーボードだけで、アカウントメニューを開いて中の項目へ進める', async ({ page }) => {
      await page.goto('/threads');
      await sidebar(page).getByRole('button', { name: 'アカウントメニュー' }).focus();
      await page.keyboard.press('Enter');
      await expect(entry(page, 'プロフィール')).toBeVisible();
      await page.keyboard.press('Tab');
      await expect(entry(page, 'プロフィール')).toBeFocused();
    });

    test('幅1024px未満ではアイコンだけになり、名前は読み上げとツールチップに残る。スクロールしても動かない', async ({ page }) => {
      await page.setViewportSize({ width: 900, height: 700 });
      await page.goto('/expenses');
      expect((await sidebar(page).boundingBox())!.width).toBe(56);
      await expect(entry(page, '経費')).toBeVisible();
      await expect(entry(page, 'カレンダー')).toHaveAttribute('title', 'カレンダー');
      await expect(sidebar(page).getByText('カレンダー', { exact: true })).toBeHidden();
      await page.setViewportSize({ width: 1280, height: 700 });
      expect((await sidebar(page).boundingBox())!.width).toBe(216);
      await expect(sidebar(page).getByText('カレンダー', { exact: true })).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, 400));
      expect((await sidebar(page).boundingBox())!.y).toBe(0);
    });
  });
});

test.describe('画面幅ごとにメニューがはみ出さない', () => {
  test.use({ storageState: AUTH.admin });
  for (const width of [768, 800, 900, 1024, 1280, 1536]) {
    for (const path of ['/calendar', '/work', '/expenses', '/trips', '/payments']) {
      test(`幅${width}px の ${path} は横スクロールが出ない`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(path);
        await expect(page.locator('main')).toBeVisible();
        expect(await hasHorizontalOverflow(page)).toBe(false);
      });
    }
  }
});

test.describe('ページの基本表示', () => {
  test.use({ storageState: AUTH.sato });
  for (const p of PAGES) {
    test(`${p.path} は200で表示され、コンソールエラーがない`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      const res = await page.goto(p.path);
      expect(res!.status()).toBe(200);
      await expect(page.getByRole('heading', { level: 1, name: p.heading })).toBeVisible();
      expect(errors).toEqual([]);
    });
  }

  test('存在しないページは404になる', async ({ page }) => {
    const res = await page.goto('/this-page-does-not-exist');
    expect(res!.status()).toBe(404);
  });
});
