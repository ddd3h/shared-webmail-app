import { test, expect } from './fixtures';
import { AUTH } from './helpers/constants';

// The list of screens on the left of 管理 has to stay where it is while the screens beside it change.
test.use({ storageState: AUTH.admin });

for (const [label, viewport] of [['広い画面（左に並ぶ）', { width: 1440, height: 900 }], ['狭い画面（上に並ぶ）', { width: 1100, height: 800 }]] as const) {
  test(`管理のメニューをクリックしても、メニューは上下に動かない: ${label}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    // slow answers: the screen is short while it loads and grows when the answer is there
    await page.route('**/api/**', async r => { await new Promise(done => setTimeout(done, 250)); await r.continue().catch(() => {}); });
    await page.goto('/admin/settings');
    const menu = page.getByRole('navigation', { name: '管理メニュー' });
    await expect(menu).toBeVisible();
    const names = await menu.getByRole('link').allTextContents();
    for (const name of names) { await menu.getByRole('link', { name }).click(); await expect(menu.getByRole('link', { name })).toHaveAttribute('aria-current', 'page'); await page.waitForTimeout(400); } // once round, so that every screen is compiled

    await page.evaluate(() => {
      const w = window as unknown as { seen: { path: string; top: number; scroll: number; page: number }[] };
      w.seen = [];
      const look = () => {
        const top = Math.round(document.querySelector('nav[aria-label="管理メニュー"]')!.getBoundingClientRect().top * 10) / 10;
        const now = { path: location.pathname, top, scroll: Math.round(scrollY), page: document.documentElement.scrollHeight }, last = w.seen.at(-1);
        if (!last || JSON.stringify(last) !== JSON.stringify(now)) w.seen.push(now);
        requestAnimationFrame(look);
      };
      look();
    });
    for (const name of names) {
      await menu.getByRole('link', { name }).click();
      await expect(menu.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
      await page.waitForTimeout(700);
    }
    const seen = await page.evaluate(() => (window as unknown as { seen: { path: string; top: number; scroll: number; page: number }[] }).seen);
    expect([...new Set(seen.map(s => s.top))], seen.map(s => `${s.path} top=${s.top} scroll=${s.scroll} page=${s.page}`).join('\n')).toHaveLength(1);
  });
}
