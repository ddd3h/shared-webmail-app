import type { APIRequestContext } from '@playwright/test';
import { test, expect } from './fixtures';
import { AUTH, USERS, type Role } from './helpers/constants';
import { db } from './helpers/db';
import { jstDate, resetTransfers } from './helpers/seed';
import { makeClaim, makePayslip, verifyBankAccount } from './helpers/factories';

// 全銀データの合算: transfers to the same account become one line of the file (one transfer fee), chosen when the file
// is made; files not paid yet can be made again as one merged file.
test.describe.configure({ mode: 'serial' });

const HEADER = { client_code: '1234567890', client_name: 'ｶ)ｻﾝﾌﾟﾙ', bank_code: '0001', bank_name: 'ﾐｽﾞﾎ', branch_code: '123', branch_name: 'ﾎﾝﾃﾝ', account_type: 'ordinary', account_number: '7654321' };
const kana: Record<string, string> = { sato: 'サトウ タロウ', tanaka: 'タナカ ハナコ' };
const tomorrow = () => jstDate(1);
const today = () => jstDate(0);
// expenses are paid back on the 振込日 of the next month, so the month under test is the next one
const month = () => { const d = new Date(Date.now() + 9 * 3600_000); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 7); };
const dataRecords = (buf: Buffer) => buf.toString('latin1').split('\r\n').filter(r => r.startsWith('2'));
const amountOf = (record: string) => Number(record.slice(80, 90));

test.beforeEach(async () => {
  await resetTransfers();
  await db.pay_schedules.deleteMany({});
  for (const id of [USERS.sato.id, USERS.tanaka.id]) await db.users.update({ where: { id }, data: { worker_type: 'employee' } });
});
test.afterAll(async () => { await resetTransfers(); });

async function readyAccount(as: (r: Role) => Promise<APIRequestContext>, role: 'sato' | 'tanaka', number: string) {
  expect((await (await as(role)).put('/api/bank-accounts/me', { data: { bank_name: 'みずほ銀行', bank_code: '0001', branch_name: '新宿支店', branch_code: '234', account_type: 'ordinary', account_number: number, account_holder: kana[role] } })).status()).toBe(200);
  expect((await verifyBankAccount(await as('keiri'), USERS[role].id)).status()).toBe(200);
}

/** 佐藤: a salary (255,000) and two expense claims (1,200 + 800). 田中: a salary (100,000). */
async function setUp(as: (r: Role) => Promise<APIRequestContext>) {
  expect((await (await as('admin')).put('/api/zengin/settings', { data: HEADER })).status()).toBe(200);
  await readyAccount(as, 'sato', '1000001');
  await readyAccount(as, 'tanaka', '1000004');
  const salary = await makePayslip({ role: 'sato', payDate: today(), items: [{ kind: 'earning', label: '基本給', amount: 300000 }, { kind: 'deduction', label: '社保', amount: 45000 }] });
  const other = await makePayslip({ role: 'tanaka', payDate: today(), items: [{ kind: 'earning', label: '基本給', amount: 100000 }] });
  const c1 = await makeClaim({ role: 'sato', status: 'approved', amount: 1200 });
  const c2 = await makeClaim({ role: 'sato', status: 'approved', amount: 800 });
  return { salary, other, c1, c2 };
}
const items = (s: Awaited<ReturnType<typeof setUp>>) => [{ type: 'payslip', ids: [s.salary.id, s.other.id] }, { type: 'expense', ids: [s.c1.id, s.c2.id] }];

test.describe('作るときに合算する（API）', () => {
  test('合算すると、佐藤の給与と経費の立替金が1件の振込になる。内訳が残り、振込済で全部が精算される', async ({ as }) => {
    const s = await setUp(as);
    const keiri = await as('keiri');
    const preview = await (await keiri.post('/api/transfers/batches/preview', { data: { kind: 'monthly', items: items(s), merge: true } })).json();
    expect(preview).toMatchObject({ count: 2, source_count: 3, total: 357000, problems: [] });
    expect(preview.transfers[0]).toMatchObject({ who: '佐藤', amount: 257000, last4: '0001' });
    expect(JSON.stringify(preview)).not.toContain('1000001');

    const res = await keiri.post('/api/transfers/batches', { data: { kind: 'monthly', items: items(s), merge: true, transfer_date: tomorrow() } });
    expect(res.status()).toBe(201);
    const made = await res.json();
    expect(made).toMatchObject({ count: 2, source_count: 3, total: 357000 });
    const recs = dataRecords(await (await keiri.get(`/api/transfers/batches/${made.id}/download`)).body());
    expect(recs.map(amountOf).sort((a, b) => b - a)).toEqual([257000, 100000]);

    const detail = await (await keiri.get(`/api/transfers/batches/${made.id}`)).json();
    const sato = detail.summary.find((t: { who: string }) => t.who === '佐藤');
    expect(sato.items.map((i: { amount: number }) => i.amount)).toEqual([255000, 2000]);

    expect((await keiri.post(`/api/transfers/batches/${made.id}/mark-paid`, { data: { paid_date: today() } })).status()).toBe(200);
    expect(await db.payslips.count({ where: { id: { in: [s.salary.id, s.other.id] }, status: 'paid' } })).toBe(2);
    expect(await db.expense_claims.count({ where: { id: { in: [s.c1.id, s.c2.id] }, status: 'paid' } })).toBe(2);
  });

  test('合算しないと、今までどおり1件ずつ', async ({ as }) => {
    const s = await setUp(as);
    const made = await (await (await as('keiri')).post('/api/transfers/batches', { data: { kind: 'monthly', items: items(s), merge: false, transfer_date: tomorrow() } })).json();
    expect(made).toMatchObject({ count: 3, source_count: 3 });
  });
});

test.describe('作成済みを合算して作り直す（API）', () => {
  test('給与のデータと経費のデータを1つにまとめ、佐藤への振込を1件にする。古いデータは消える', async ({ as }) => {
    const s = await setUp(as);
    const keiri = await as('keiri');
    const pay = await (await keiri.post('/api/transfers/batches', { data: { kind: 'payroll', ids: [s.salary.id, s.other.id], transfer_date: tomorrow() } })).json();
    const exp = await (await keiri.post('/api/transfers/batches', { data: { kind: 'monthly', items: [{ type: 'expense', ids: [s.c1.id, s.c2.id] }], transfer_date: tomorrow() } })).json();

    // without saying the files were not sent, nothing happens
    expect((await keiri.post('/api/transfers/batches/rebuild', { data: { batch_ids: [pay.id, exp.id], merge: true, transfer_date: tomorrow() } })).status()).toBe(400);

    const res = await keiri.post('/api/transfers/batches/rebuild', { data: { batch_ids: [pay.id, exp.id], merge: true, transfer_date: tomorrow(), confirm_not_sent: true } });
    expect(res.status()).toBe(201);
    const made = await res.json();
    expect(made).toMatchObject({ count: 2, source_count: 3, total: 357000 });
    expect(await db.transfer_batches.count({ where: { id: { in: [pay.id, exp.id] } } })).toBe(0);
    expect(await db.transfer_batches.findUnique({ where: { id: made.id } })).toMatchObject({ kind: 'monthly', category_code: '21', item_count: 2, source_count: 3 });
    expect(await db.payslips.count({ where: { batch_id: made.id } })).toBe(2);
    expect(await db.expense_claims.count({ where: { batch_id: made.id } })).toBe(2);
    const recs = dataRecords(await (await keiri.get(`/api/transfers/batches/${made.id}/download`)).body());
    expect(recs.map(amountOf).sort((a, b) => b - a)).toEqual([257000, 100000]);
    expect(await db.audit_logs.count({ where: { action_type: 'transfer_batch_rebuild', target_id: made.id } })).toBe(1);
  });

  test('振込済みのデータは作り直せない。一般ユーザーは作り直せない', async ({ as }) => {
    const s = await setUp(as);
    const keiri = await as('keiri');
    const pay = await (await keiri.post('/api/transfers/batches', { data: { kind: 'payroll', ids: [s.salary.id], transfer_date: tomorrow() } })).json();
    expect((await keiri.post(`/api/transfers/batches/${pay.id}/mark-paid`, { data: { paid_date: today() } })).status()).toBe(200);
    expect((await keiri.post('/api/transfers/batches/rebuild', { data: { batch_ids: [pay.id], merge: true, transfer_date: tomorrow(), confirm_not_sent: true } })).status()).toBe(409);
    expect((await (await as('sato')).post('/api/transfers/batches/rebuild', { data: { batch_ids: [pay.id], merge: true, transfer_date: tomorrow(), confirm_not_sent: true } })).status()).toBe(403);
    expect((await (await as('sato')).post('/api/transfers/batches/preview', { data: { batch_ids: [pay.id], merge: true } })).status()).toBe(403);
  });
});

test.describe('画面', () => {
  test.use({ storageState: AUTH.keiri });

  test('作成画面で、合算した振込額と内訳を見てから作る。履歴に「合算」と内訳が出る', async ({ page, as }) => {
    await setUp(as);
    await page.goto('/transfers');
    await page.getByLabel('次の月').click();
    await page.getByRole('button', { name: '作成できるものをすべて選択' }).click();
    await page.getByRole('button', { name: '承認して確定…' }).click();
    await expect(page.getByTestId('merge-transfers')).toBeChecked();
    await expect(page.getByTestId('transfer-preview-count')).toContainText('明細 3件を、振込 2件にまとめます');
    const sato = page.getByTestId('transfer-row').filter({ hasText: '佐藤' });
    await expect(sato.getByTestId('transfer-amount')).toHaveText('¥257,000');
    await expect(sato).toContainText('経費の立替金（2件）');
    // turning it off shows one transfer per line
    await page.getByTestId('merge-transfers').uncheck();
    await expect(page.getByTestId('transfer-preview-count')).toContainText('振込 3件');
    await page.getByTestId('merge-transfers').check();
    await expect(page.getByTestId('transfer-preview-count')).toContainText('振込 2件にまとめます');
    await page.getByRole('button', { name: '承認して確定', exact: true }).click();
    await expect(page.getByText('全銀データを作成しました')).toBeVisible();

    await page.getByRole('button', { name: '作成履歴' }).click();
    await expect(page.getByTestId('batch-count')).toHaveText('月次まとめ 振込 2件（明細 3件を合算）');
    await page.getByRole('button', { name: '内訳' }).click();
    await expect(page.getByRole('dialog', { name: '振込の内訳' }).getByTestId('transfer-row')).toHaveCount(2);
    await expect(page.getByRole('dialog', { name: '振込の内訳' }).getByTestId('transfer-row').filter({ hasText: '佐藤' })).toContainText('¥257,000');
  });

  test('作成履歴で2つのデータを選び、合算して作り直す（銀行に送っていない確認が要る）', async ({ page, as }) => {
    const s = await setUp(as);
    const keiri = await as('keiri');
    expect((await keiri.post('/api/transfers/batches', { data: { kind: 'payroll', ids: [s.salary.id, s.other.id], transfer_date: tomorrow() } })).status()).toBe(201);
    expect((await keiri.post('/api/transfers/batches', { data: { kind: 'monthly', items: [{ type: 'expense', ids: [s.c1.id, s.c2.id] }], transfer_date: tomorrow() } })).status()).toBe(201);
    await page.goto('/transfers');
    await page.getByRole('button', { name: '作成履歴' }).click();
    await expect(page.getByTestId('batch-row')).toHaveCount(2);
    for (const box of await page.getByTestId('batch-row').getByRole('checkbox').all()) await box.check();
    await page.getByTestId('rebuild-open').click();
    const dialog = page.getByRole('dialog', { name: '合算して作り直す' });
    await expect(dialog.getByTestId('transfer-preview-count')).toContainText('明細 3件を、振込 2件にまとめます');
    await expect(dialog.getByTestId('transfer-row').filter({ hasText: '佐藤' }).getByTestId('transfer-amount')).toHaveText('¥257,000');
    await expect(dialog.getByRole('button', { name: '作り直す', exact: true })).toBeDisabled();
    await dialog.getByTestId('rebuild-not-sent').check();
    await dialog.getByRole('button', { name: '作り直す', exact: true }).click();
    await expect(page.getByText(/作り直しました/)).toBeVisible();
    await expect(page.getByTestId('batch-row')).toHaveCount(1);
    await expect(page.getByTestId('batch-count')).toHaveText('月次まとめ 振込 2件（明細 3件を合算）');
  });
});
