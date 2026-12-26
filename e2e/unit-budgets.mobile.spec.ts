import { test, expect } from './fixtures';
import { AUTH } from './helpers/constants';
import { buildBudgetOrg, type BudgetOrg } from './helpers/org';
import { resetOrg } from './helpers/seed';
import { hasHorizontalOverflow } from './helpers/ui';

// 部署の予算を、スマホの幅で決めて使えること（大きさは phone-sizes.mobile.spec.ts と同じ）
test.describe.configure({ mode: 'serial' });
let org: BudgetOrg;
test.beforeEach(async ({ as }) => { await resetOrg(); org = await buildBudgetOrg(as); });
test.afterAll(async () => { await resetOrg(); });

for (const [name, width, height] of [['Galaxy S24', 360, 660], ['iPhone 18 Pro', 402, 740]] as const) {
  test(`${name}: 予算の一覧と入力、申請の知らせが、画面からはみ出さない`, async ({ as, browser }) => {
    const admin = await as('admin');
    for (const [unit_id, amount] of [[org.headquarters, 1_999_999_999], [org.sales, 120_000_000], [org.team, 1000]] as const) {
      expect((await admin.post('/api/org/budgets', { data: { unit_id, start_date: '2026-04-01', end_date: '2027-03-31', amount, action: 'reject', note: '展示会とお客様向けの説明会の費用を含みます' } })).status()).toBe(201);
    }
    const view = { viewport: { width, height }, isMobile: true, hasTouch: true };
    const a = await browser.newContext({ ...view, storageState: AUTH.admin });
    const p = await a.newPage();
    await p.goto('/org');
    await p.getByRole('button', { name: '予算', exact: true }).tap();
    await expect(p.getByTestId('budget-row')).toHaveCount(3);
    expect(await hasHorizontalOverflow(p)).toBe(false);
    for (const b of await p.getByTestId('budget-row').first().getByRole('button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(40);
    await p.getByRole('button', { name: '営業1課の予算を追加' }).tap();
    const dialog = p.getByRole('dialog');
    await expect(dialog).toBeVisible();
    for (const field of [dialog.getByLabel('開始日'), dialog.getByLabel('終了日'), dialog.getByLabel('金額（円）')]) {
      const box = (await field.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    expect(await p.evaluate(() => innerWidth)).toBe(width);
    await a.close();

    const t = await browser.newContext({ ...view, storageState: AUTH.tanaka });
    const q = await t.newPage();
    await q.goto('/expenses');
    await q.getByRole('button', { name: /経費を申請/ }).first().tap();
    const form = q.getByRole('dialog', { name: '経費を申請' });
    await form.getByLabel('利用日').fill('2027-01-15'); await form.getByLabel('件名・用途').fill('備品'); await form.getByLabel('金額（円）').fill('5000');
    // the reason stands next to the button it blocks, in view without scrolling
    const note = form.getByTestId('budget-over');
    await expect(note).toContainText('¥4,000 超えます');
    await expect(note).toBeInViewport({ ratio: 1 });
    expect(await hasHorizontalOverflow(q)).toBe(false);
    await t.close();
  });
}
