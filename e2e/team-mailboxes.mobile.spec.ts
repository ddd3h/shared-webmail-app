import { test, expect } from './fixtures';
import { AUTH } from './helpers/constants';
import { BOX_NAMES, GENERAL, SUBJECT, SUPPORT, cleanup, seed } from './helpers/team-mailboxes';
import { hasHorizontalOverflow } from './helpers/ui';

test.describe.configure({ mode: 'serial' });
test.use({ storageState: AUTH.sato });
test.beforeEach(seed);
test.afterAll(cleanup);

test.describe('スマホ: 共有メールのメールボックス', () => {
  test('メールボックスのメニューは画面からはみ出さず、選ぶと絞られる。「表示を選ぶ」は下から出るシートで、外すとメニューから消える', async ({ page }) => {
    await page.goto('/threads');
    await page.locator('button', { hasText: '共有メール' }).first().click();
    const menu = page.getByTestId('team-mailbox-menu');
    const entry = (name: string | RegExp) => page.getByRole('dialog').getByRole('button', { name }).last(); // the menu comes up from the bottom
    await menu.click();
    for (const name of Object.values(BOX_NAMES)) {
      const b = (await entry(new RegExp(name)).boundingBox())!;
      expect(b.x + b.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      expect(b.height).toBeGreaterThanOrEqual(40);
    }
    expect(await hasHorizontalOverflow(page)).toBe(false);
    await entry(/サポート共有/).click();
    await expect(page.getByText(SUBJECT[SUPPORT]).locator('visible=true').first()).toBeVisible();
    await expect(page.getByText(SUBJECT[GENERAL])).toHaveCount(0);

    await menu.click();
    await entry('表示を選ぶ').click();
    const sheet = page.getByRole('dialog', { name: '共有メールに表示するメールボックス' });
    await expect(sheet).toBeVisible();
    const box = await sheet.boundingBox();
    expect(box!.y + box!.height).toBeGreaterThan(page.viewportSize()!.height - 2);   // it sits at the bottom of the screen
    await sheet.getByLabel(/サポート共有/).uncheck();
    await sheet.getByRole('button', { name: '保存' }).click();
    await expect(sheet).toHaveCount(0);
    // the mailbox that was chosen is gone, so the list is back to everything that is shown
    await expect(menu).toHaveText('すべてのメールボックス');
    await expect(page.getByText(SUBJECT[GENERAL]).locator('visible=true').first()).toBeVisible();
    await menu.click();
    await expect(page.getByTestId('mail-list').getByRole('button', { name: /サポート共有/ })).toHaveCount(0);
    expect(await hasHorizontalOverflow(page)).toBe(false);
  });
});
