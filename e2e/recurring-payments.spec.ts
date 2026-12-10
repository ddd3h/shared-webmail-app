import { test, expect, uniq } from './fixtures';
import { USERS } from './helpers/constants';
import { db } from './helpers/db';
import { makeVendor } from './helpers/factories';
import { jstDate, resetPayments } from './helpers/seed';
import { field } from './helpers/ui';

test.describe.configure({ mode: 'serial' });
test.beforeEach(async () => {
  await resetPayments();
  await db.autoflow_notices.deleteMany({ where: { rule: 'recurring_payment' } });
});

const today = () => jstDate(0);
const planBody = (vendorId: string, over: Record<string, unknown> = {}) => ({
  vendor_id: vendorId, title: uniq('定期家賃'), amount: 200000, deduction_amount: 0, fee: 0, fee_bearer: 'us',
  due_day: Number(today().slice(8, 10)), starts_month: today().slice(0, 7), ends_month: null, description: null, ...over,
});

test.describe('定期登録の API', () => {
  test('本人だけが自分の定期登録を作成・変更・削除でき、一覧には次回の支払期日が出る', async ({ as }) => {
    const v = await makeVendor();
    const sato = await as('sato');
    const body = planBody(v.id);
    const created = await sato.post('/api/payments/recurring', { data: body });
    expect(created.status()).toBe(201);
    const id = (await created.json()).id;
    expect(await db.recurring_payment_plans.findUnique({ where: { id } })).toMatchObject({ user_id: USERS.sato.id, title: body.title, active: true });

    const mine = await (await sato.get('/api/payments/recurring')).json();
    expect(mine.items).toHaveLength(1);
    expect(mine.items[0]).toMatchObject({ id, title: body.title, next_due_date: today() });

    const tanaka = await as('tanaka');
    expect((await (await tanaka.get('/api/payments/recurring')).json()).items).toHaveLength(0);
    expect((await tanaka.put(`/api/payments/recurring/${id}`, { data: { ...body, title: '横取り' } })).status()).toBe(403);
    expect((await tanaka.delete(`/api/payments/recurring/${id}`)).status()).toBe(403);

    expect((await sato.put(`/api/payments/recurring/${id}`, { data: { ...body, title: '変更後', active: false } })).status()).toBe(200);
    expect(await db.recurring_payment_plans.findUnique({ where: { id } })).toMatchObject({ title: '変更後', active: false });
    expect((await sato.delete(`/api/payments/recurring/${id}`)).status()).toBe(200);
    expect(await db.recurring_payment_plans.count()).toBe(0);
  });

  test('不正な入力・無効な取引先・期間の重なりは受け付けない', async ({ as }) => {
    const v = await makeVendor();
    const inactive = await makeVendor({ active: false });
    const sato = await as('sato');
    const bad: [string, Record<string, unknown>][] = [
      ['金額が0', { amount: 0 }], ['期日が範囲外', { due_day: 32 }], ['開始月が不正', { starts_month: '2026-13' }],
      ['終了月が開始月より前', { starts_month: '2027-01', ends_month: '2026-12' }],
      ['控除が請求額を超える', { amount: 1000, deduction_amount: 1001 }],
      ['先方負担の手数料が請求額を超える', { amount: 1000, deduction_amount: 800, fee: 300, fee_bearer: 'vendor' }],
    ];
    for (const [label, over] of bad) {
      expect((await sato.post('/api/payments/recurring', { data: planBody(v.id, over) })).status(), label).toBe(400);
    }
    expect((await sato.post('/api/payments/recurring', { data: planBody(inactive.id) })).status()).toBe(400);
    expect((await sato.post('/api/payments/recurring', { data: planBody('nope') })).status()).toBe(400);

    const body = planBody(v.id, { title: '同じ件名' });
    expect((await sato.post('/api/payments/recurring', { data: body })).status()).toBe(201);
    expect((await sato.post('/api/payments/recurring', { data: { ...body, amount: 300000 } })).status()).toBe(409);
  });

  test('定期登録のある取引先は、削除ではなく無効になる（登録は残る）', async ({ as }) => {
    const v = await makeVendor();
    expect((await (await as('sato')).post('/api/payments/recurring', { data: planBody(v.id) })).status()).toBe(201);
    const res = await (await as('admin')).delete(`/api/payments/vendors/${v.id}`);
    expect(res.status()).toBe(200);
    expect((await res.json()).deactivated).toBe(true);
    expect((await db.payment_vendors.findUnique({ where: { id: v.id } }))!.is_active).toBe(false);
    expect(await db.recurring_payment_plans.count({ where: { vendor_id: v.id } })).toBe(1);
  });
});

test.describe('毎月の自動作成', () => {
  test('支払期日の分が承認待ちの申請として1件だけ作られ、取り下げた月は作り直さない', async ({ as }) => {
    const v = await makeVendor();
    const sato = await as('sato');
    const body = planBody(v.id, { title: uniq('定期の事務所家賃') });
    expect((await sato.post('/api/payments/recurring', { data: body })).status()).toBe(201);
    const plan = await db.recurring_payment_plans.findFirstOrThrow({ where: { title: body.title } });

    const admin = await as('admin');
    expect((await admin.post('/api/autoflow/run', { data: { dry: false } })).status()).toBe(200);
    const made = await db.payment_requests.findMany({ where: { recurring_plan_id: plan.id } });
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ user_id: USERS.sato.id, vendor_id: v.id, title: body.title, amount: 200000, status: 'pending' });
    expect(made[0].auto_key).toBe(`recurring:${plan.id}:${today().slice(0, 7)}`);
    expect(made[0].due_date.toISOString().slice(0, 10)).toBe(today());

    // 二度目は増えない
    expect((await admin.post('/api/autoflow/run', { data: { dry: false } })).status()).toBe(200);
    expect(await db.payment_requests.count({ where: { recurring_plan_id: plan.id } })).toBe(1);

    // 申請者が取り下げても、その月は作り直さない
    expect((await sato.delete(`/api/payments/${made[0].id}`)).status()).toBe(200);
    expect((await admin.post('/api/autoflow/run', { data: { dry: false } })).status()).toBe(200);
    expect(await db.payment_requests.count({ where: { recurring_plan_id: plan.id } })).toBe(0);
  });

  test('停止中・期間外の登録からは作らない。管理者の一覧には「定期」が付く', async ({ as }) => {
    const v = await makeVendor();
    const sato = await as('sato');
    const stopped = planBody(v.id, { title: uniq('停止中'), active: false });
    const future = planBody(v.id, { title: uniq('来月から'), starts_month: jstDate(40).slice(0, 7) });
    expect((await sato.post('/api/payments/recurring', { data: stopped })).status()).toBe(201);
    expect((await sato.post('/api/payments/recurring', { data: future })).status()).toBe(201);

    const admin = await as('admin');
    expect((await admin.post('/api/autoflow/run', { data: { dry: false } })).status()).toBe(200);
    expect(await db.payment_requests.count()).toBe(0);

    // 有効な登録から作った申請には、定期の印が付く
    expect((await sato.post('/api/payments/recurring', { data: planBody(v.id, { title: uniq('有効') }) })).status()).toBe(201);
    expect((await admin.post('/api/autoflow/run', { data: { dry: false } })).status()).toBe(200);
    const all = await (await admin.get('/api/payments?scope=all')).json();
    expect(all.items).toHaveLength(1);
    expect(all.items[0]).toMatchObject({ recurring: true, status: 'pending' });
  });
});

test.describe('画面', () => {
  test.use({ storageState: 'e2e/.auth/sato.json' });
  test('定期登録を追加すると一覧に出て、変更・停止できる', async ({ page }) => {
    const v = await makeVendor({ name: '定期テスト商事' });
    const title = uniq('毎月の事務所家賃');
    await page.goto('/payments');
    await page.getByRole('button', { name: '＋ 定期登録を追加' }).click();
    await field(page, '振込先（取引先）').selectOption(v.id);
    await field(page, '件名・内容').fill(title);
    await field(page, '請求金額').fill('200000');
    await field(page, '毎月の支払期日').selectOption('25');
    await field(page, '控除').fill('0');
    await page.getByRole('button', { name: '登録する' }).click();
    await expect(page.getByText('定期登録しました', { exact: false })).toBeVisible();
    await expect(page.getByText(title)).toBeVisible();
    await expect(page.getByText('毎月25日')).toBeVisible();

    await page.getByRole('button', { name: '止める' }).click();
    await expect(page.getByText('停止中')).toBeVisible();
  });
});
