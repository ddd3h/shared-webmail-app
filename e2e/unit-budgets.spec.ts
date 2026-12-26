import type { APIRequestContext } from '@playwright/test';
import { request as pwRequest } from '@playwright/test';
import { test, expect } from './fixtures';
import { AUTH, BASE_URL, USERS, type Role } from './helpers/constants';
import { db } from './helpers/db';
import { PDF, postClaim } from './helpers/factories';
import { mm } from './helpers/mattermost-mock';
import { buildBudgetOrg, type BudgetOrg } from './helpers/org';
import { clearNotifications, resetOrg } from './helpers/seed';
import { fakeIp } from './helpers/ui';

// 部署ごとの経費の予算（docs/19「部署の予算」）: 上の部署の人が決め、超える申請を 拒否・上位承認・警告 のどれかにする。組織は buildBudgetOrg の図のとおり。
test.describe.configure({ mode: 'serial' });
let org: BudgetOrg;
test.beforeEach(async ({ as }) => { await resetOrg(); await clearNotifications(); org = await buildBudgetOrg(as); });
test.afterAll(async () => { await resetOrg(); });

const JAN = { start_date: '2027-01-01', end_date: '2027-01-31' };
type As = (r: Role) => Promise<APIRequestContext>;
type Input = { amount: number; action: 'reject' | 'escalate' | 'warn'; start_date?: string; end_date?: string; note?: string };
const post = async (as: As, who: Role, unit_id: string, o: Input) => (await as(who)).post('/api/org/budgets', { data: { unit_id, ...JAN, ...o } });
/** Sets a budget as an admin; its id. */
const budget = async (as: As, unit: string, o: Input) => { const r = await post(as, 'admin', unit, o); expect(r.status()).toBe(201); return (await r.json()).id as string; };
const claim = async (as: As, who: Role, amount: number, o: Record<string, string> = {}, files: (typeof PDF)[] = []) => postClaim(await as(who), { expense_date: '2027-01-15', amount: String(amount), ...o }, files);
const claimId = async (as: As, who: Role, amount: number, o: Record<string, string> = {}, files: (typeof PDF)[] = []) => { const r = await claim(as, who, amount, o, files); expect(r.status()).toBe(201); return (await r.json()).id as string; };
const change = async (as: As, who: Role, id: string, o: Record<string, unknown> = {}) => (await as(who)).patch(`/api/expenses/${id}`, { data: { expense_date: '2027-01-15', category: '交通費', title: '直した件名', payment_method: 'personal', ...o } });
const review = async (as: As, who: Role, id: string, action = 'approve') => (await (await as(who)).post(`/api/expenses/${id}/review`, { data: { action, comment: 'ok' } })).status();
const waiting = async (as: As, who: Role) => ((await (await (await as(who)).get('/api/approvals')).json()).expenses as { id: string; budget: { action: string; over: { unit_name: string; over_by: number }[] } | null }[]);
const row = (id: string) => db.expense_claims.findUniqueOrThrow({ where: { id } });

test.describe('予算を決める人', () => {
  test('権限のある役職は、自分の部署より下だけを決められる。自分の部署・上・よその部署は403', async ({ as }) => {
    const o: Input = { amount: 1000, action: 'warn' };
    expect((await post(as, 'sato', org.team, o)).status()).toBe(201);
    for (const unit of [org.sales, org.headquarters, org.dev, 'nope']) expect((await post(as, 'sato', unit, o)).status()).toBe(403);
    expect((await post(as, 'guest', org.sales, o)).status()).toBe(201);
    expect((await post(as, 'guest', org.headquarters, o)).status()).toBe(403);
    // 承認の権限だけの課長、メンバー、経理は決められない
    for (const who of ['suzuki', 'tanaka', 'keiri'] as const) expect((await post(as, who, org.team, o)).status()).toBe(403);
    expect((await post(as, 'admin', org.headquarters, o)).status()).toBe(201); // 一番上は管理者だけ
  });

  test('見えるのは、権限のある部署とその下だけ。経理と管理者は全部署。ほかの人には出ない', async ({ as }) => {
    for (const unit of [org.headquarters, org.sales, org.team, org.dev]) await budget(as, unit, { amount: 1000, action: 'warn' });
    const seen = async (who: Role) => { const d = await (await (await as(who)).get('/api/org/budgets')).json(); return { items: d.items.map((b: { unit_name: string }) => b.unit_name).sort(), editable: d.editable.length }; };
    expect(await seen('sato')).toEqual({ items: ['営業1課', '営業部'].sort(), editable: 1 });
    expect(await seen('guest')).toEqual({ items: ['営業1課', '営業部', '本社', '開発部'].sort(), editable: 3 });
    expect(await seen('keiri')).toEqual({ items: ['営業1課', '営業部', '本社', '開発部'].sort(), editable: 0 });
    expect((await seen('admin')).editable).toBe(4);
    for (const who of ['suzuki', 'tanaka'] as const) {
      expect((await (await as(who)).get('/api/org/budgets')).status()).toBe(403);
      expect((await (await (await as(who)).get('/api/org')).json()).me.can_see_budgets).toBe(false);
    }
    expect((await (await (await as('keiri')).get('/api/org')).json()).me.can_see_budgets).toBe(true);
  });

  test('変更と削除も同じ範囲。見えない予算は404。変更はすべて監査ログに残る', async ({ as, anon }) => {
    const top = await budget(as, org.headquarters, { amount: 1000, action: 'warn' });
    const own = await budget(as, org.sales, { amount: 1000, action: 'warn' });
    const below = await budget(as, org.team, { amount: 1000, action: 'warn' });
    const data = { ...JAN, amount: 2000, action: 'reject', note: '展示会' };
    const sato = await as('sato');
    expect((await sato.put(`/api/org/budgets/${top}`, { data })).status()).toBe(404);
    expect((await sato.put(`/api/org/budgets/${own}`, { data })).status()).toBe(403);
    expect((await sato.delete(`/api/org/budgets/${own}`)).status()).toBe(403);
    expect((await sato.put(`/api/org/budgets/${below}`, { data })).status()).toBe(200);
    expect(await db.org_budgets.findUniqueOrThrow({ where: { id: below } })).toMatchObject({ amount: 2000, over_action: 'reject', note: '展示会', unit_id: org.team });
    expect((await sato.delete(`/api/org/budgets/${below}`)).status()).toBe(200);
    expect((await sato.delete(`/api/org/budgets/${below}`)).status()).toBe(404);
    expect((await (await as('keiri')).delete(`/api/org/budgets/${own}`)).status()).toBe(403);
    expect((await anon.get('/api/org/budgets')).status()).toBe(401);
    const logs = await db.audit_logs.findMany({ where: { target_id: below }, orderBy: { created_at: 'asc' } });
    expect(logs.map(l => [l.action_type, l.actor_user_id])).toEqual([['org_budget_create', USERS.admin.id], ['org_budget_update', USERS.sato.id], ['org_budget_delete', USERS.sato.id]]);
    expect(JSON.parse(logs[1].metadata_json)).toMatchObject({ from: { amount: 1000, action: 'warn' }, to: { amount: 2000, action: 'reject' } });
  });

  test('入力の確認: 逆の期間・マイナス・小数・大きすぎる額・知らない動きは400。同じ期間は2つ作れないが、重なる期間は作れる', async ({ as }) => {
    const ok: Input = { amount: 1000, action: 'warn' };
    for (const bad of [{ start_date: '2027-02-01' }, { end_date: '2027-02-30' }, { amount: -1 }, { amount: 1.5 }, { amount: 2_000_000_001 }, { amount: '1000' }, { action: 'stop' }]) {
      expect((await post(as, 'admin', org.team, { ...ok, ...bad } as Input)).status(), JSON.stringify(bad)).toBe(400);
    }
    const id = await budget(as, org.team, ok);
    const again = await post(as, 'admin', org.team, ok);
    expect(again.status()).toBe(409);
    expect((await again.json()).error).toBe('duplicate_period');
    const day = await budget(as, org.team, { amount: 0, action: 'reject', start_date: '2027-01-10', end_date: '2027-01-10' }); // 1日だけ・0円
    expect((await (await as('admin')).put(`/api/org/budgets/${day}`, { data: { ...JAN, amount: 5, action: 'warn' } })).status()).toBe(409);
    expect(id).toBeTruthy();
  });

  test('使った額・承認待ち・残りの元になる額が、下の部署の分も入れて出る。却下は入らない。終わった期間は別に出る', async ({ as }) => {
    await budget(as, org.sales, { amount: 100_000, action: 'warn' });
    await budget(as, org.sales, { amount: 1, action: 'warn', start_date: '2026-01-01', end_date: '2026-01-31' });
    const a = await claimId(as, 'tanaka', 1000); await claimId(as, 'tanaka', 200); const c = await claimId(as, 'sato', 30, { payment_method: 'company' }); const no = await claimId(as, 'tanaka', 5000);
    await claimId(as, 'tanaka', 7000, { expense_date: '2027-02-01' }); await claimId(as, 'yamada', 8000);
    expect(await review(as, 'suzuki', a)).toBe(200); expect(await review(as, 'admin', c)).toBe(200); expect(await review(as, 'suzuki', no, 'reject')).toBe(200);
    const list = async (q = '') => (await (await (await as('guest')).get(`/api/org/budgets${q}`)).json()).items;
    expect(await list()).toMatchObject([{ unit_name: '営業部', amount: 100_000, spent: 1030, pending: 200 }]);
    expect(await list('?ended=1')).toMatchObject([{ start_date: '2026-01-01', amount: 1, spent: 0, pending: 0 }]);
  });

  test('部署を削除すると、その予算も消える', async ({ as }) => {
    await budget(as, org.dev, { amount: 1, action: 'reject' });
    expect((await (await as('admin')).delete(`/api/org/units/${org.dev}`)).status()).toBe(200);
    expect(await db.org_budgets.count()).toBe(0);
  });
});

test.describe('拒否', () => {
  test('ちょうど上限までは申請でき、超えると申請できない。領収書も残らない。却下されると、その分が空く', async ({ as }) => {
    await budget(as, org.team, { amount: 10_000, action: 'reject' });
    const first = await claimId(as, 'tanaka', 7000);
    await claimId(as, 'suzuki', 3000, { payment_method: 'company' }); // 会社負担も、同じ部署のほかの人の分も数える
    const files = await db.expense_receipts.count();
    const res = await claim(as, 'tanaka', 1, {}, [PDF]);
    expect(res.status()).toBe(409);
    expect(await res.json()).toEqual({ error: 'budget_exceeded', budget: { action: 'reject', over: [{ unit_name: '営業1課', ...JAN, over_by: 1, action: 'reject' }] } });
    expect([await db.expense_receipts.count(), await db.expense_claims.count()]).toEqual([files, 2]);
    await claimId(as, 'tanaka', 50_000, { expense_date: '2027-02-01' }); // 期間の外
    await claimId(as, 'yamada', 50_000);                                 // よその部署
    expect(await review(as, 'admin', first, 'reject')).toBe(200);
    await claimId(as, 'tanaka', 7000);
    expect((await change(as, 'tanaka', first, { amount: 7000 })).status()).toBe(409); // 却下の出し直しも、新しい申請と同じ
    expect((await row(first)).status).toBe('rejected');
  });

  test('管理者の申請も止まる。下の部署の経費は、上の部署の予算からも引く', async ({ as }) => {
    await budget(as, org.sales, { amount: 10_000, action: 'reject' });
    await claimId(as, 'tanaka', 6000);
    const over = await claim(as, 'sato', 5000);
    expect((await over.json()).budget.over).toMatchObject([{ unit_name: '営業部', over_by: 1000 }]);
    await budget(as, org.headquarters, { amount: 6000, action: 'reject' });
    expect((await claim(as, 'admin', 1)).status()).toBe(409);
    expect((await claim(as, 'yamada', 1)).status()).toBe(409); // 役員も同じ
  });

  test('変更: 金額が増えなければ通り、増えると止まって元のまま。別の月へ移すのも確かめる', async ({ as }) => {
    const id = await claimId(as, 'tanaka', 5000);
    await budget(as, org.team, { amount: 1000, action: 'reject' });
    expect((await change(as, 'tanaka', id, { amount: 5000 })).status()).toBe(200);
    expect((await change(as, 'tanaka', id, { amount: 4000 })).status()).toBe(200);
    expect((await change(as, 'tanaka', id, { amount: 4001 })).status()).toBe(409);
    expect(await row(id)).toMatchObject({ amount: 4000, budget_over: null });
    expect((await change(as, 'tanaka', id, { amount: 4000, expense_date: '2027-02-10' })).status()).toBe(200);
    expect((await change(as, 'tanaka', id, { amount: 4000 })).status()).toBe(409); // 戻すのは、新しく入るのと同じ
  });

  test('同時に申請しても、残りを超えて通らない', async ({ as }) => {
    await budget(as, org.team, { amount: 10_000, action: 'reject' });
    const codes = (await Promise.all(Array.from({ length: 6 }, (_, i) => claim(as, i % 2 ? 'tanaka' : 'suzuki', 6000)))).map(r => r.status());
    expect(codes.sort()).toEqual([201, 409, 409, 409, 409, 409]);
  });
});

test.describe('警告', () => {
  test('申請でき、承認する人は今までどおり。承認の一覧と通知に、超えることが出る', async ({ as }) => {
    await budget(as, org.team, { amount: 1000, action: 'warn' });
    const res = await claim(as, 'tanaka', 3500, { title: '警告の申請' });
    expect(res.status()).toBe(201);
    const { id, budget: told } = await res.json();
    expect(told).toMatchObject({ action: 'warn', over: [{ unit_name: '営業1課', over_by: 2500 }] });
    expect((await waiting(as, 'suzuki')).find(c => c.id === id)!.budget).toMatchObject({ action: 'warn', over: [{ over_by: 2500 }] });
    const posts = await mm.waitFor(p => p.message.includes('警告の申請'));
    expect(posts[0].message).toContain('営業1課の予算（2027/1/1〜1/31）を ¥2,500 超える申請です');
    expect(posts[0].message).not.toContain('上位の部署');
    expect(await review(as, 'suzuki', id)).toBe(200);
    const log = await db.audit_logs.findFirstOrThrow({ where: { action_type: 'expense_approve', target_id: id } });
    expect(JSON.parse(log.metadata_json).over_budget).toMatchObject([{ over_by: 2500 }]);
  });
});

test.describe('上位承認', () => {
  test('承認できるのは、超えた部署の予算を決められる人と管理者だけ。領収書・一覧・通知も同じ', async ({ as }) => {
    await budget(as, org.team, { amount: 1000, action: 'escalate' });
    const inside = await claimId(as, 'tanaka', 1000);
    const id = await claimId(as, 'tanaka', 500, { title: '上位承認の申請' }, [PDF]);
    expect(await row(id)).toMatchObject({ escalated_unit_id: org.team, status: 'pending' });
    expect((await waiting(as, 'suzuki')).map(c => c.id)).toEqual([inside]);
    expect((await waiting(as, 'sato')).find(c => c.id === id)!.budget).toMatchObject({ action: 'escalate' });
    expect((await waiting(as, 'guest')).map(c => c.id)).toEqual([id]); // 本社の統括も、この部署の予算を決められる
    const receipt = (await db.expense_receipts.findFirstOrThrow({ where: { claim_id: id } })).id;
    expect((await (await as('suzuki')).get(`/api/expenses/receipts/${receipt}`)).status()).toBe(403);
    expect((await (await as('sato')).get(`/api/expenses/receipts/${receipt}`)).status()).toBe(200);
    const posts = await mm.waitFor(p => p.message.includes('上位承認の申請'));
    expect(posts.map(p => p.to).sort()).toEqual(['mm-admin', 'mm-admin2', 'mm-guest', 'mm-sato']);
    expect(posts[0].message).toContain('上位の部署の承認が必要です');
    expect(await review(as, 'suzuki', id)).toBe(403);
    expect(await review(as, 'tanaka', id)).toBe(403);
    expect(await review(as, 'sato', id)).toBe(200);
    expect(await review(as, 'suzuki', inside)).toBe(200);
  });

  test('部署が指定した承認者より優先する', async ({ as }) => {
    await (await as('admin')).put(`/api/org/units/${org.team}/designations`, { data: { kind: 'expense', user_ids: [USERS.keiri.id] } });
    await budget(as, org.team, { amount: 0, action: 'escalate' });
    const id = await claimId(as, 'tanaka', 500);
    expect(await review(as, 'keiri', id)).toBe(403);
    expect(await review(as, 'sato', id)).toBe(200);
  });

  test('上の部署の予算も超えたら、さらに上の人だけ。予算を決める本人の申請も、さらに上の人', async ({ as }) => {
    await budget(as, org.team, { amount: 100, action: 'escalate' }); await budget(as, org.sales, { amount: 1000, action: 'escalate' });
    const both = await claimId(as, 'tanaka', 1500);
    expect((await row(both)).escalated_unit_id).toBe(org.sales);
    expect(await review(as, 'sato', both)).toBe(403);
    expect(await review(as, 'guest', both)).toBe(200);
    const mine = await claimId(as, 'sato', 10);
    expect(await review(as, 'sato', mine)).toBe(403);
    expect(await review(as, 'guest', mine)).toBe(200);
  });

  test('上に決める人がいなければ、管理者だけ', async ({ as }) => {
    await budget(as, org.headquarters, { amount: 0, action: 'escalate' });
    const id = await claimId(as, 'tanaka', 10);
    for (const who of ['suzuki', 'sato', 'guest'] as const) expect(await review(as, who, id)).toBe(403);
    expect(await review(as, 'admin', id)).toBe(200);
  });

  test('役員の申請は、今までどおりほかの役員が承認する（超えることは伝わる）', async ({ as }) => {
    await budget(as, org.dev, { amount: 0, action: 'escalate' });
    const res = await claim(as, 'yamada', 700);
    expect((await res.json()).budget).toMatchObject({ action: 'warn', over: [{ unit_name: '開発部', over_by: 700 }] });
    expect((await db.expense_claims.findFirstOrThrow({ where: { user_id: USERS.yamada.id } })).escalated_unit_id).toBeNull();
  });

  test('出した申請の扱いは、予算を変えても変わらない。申請を直して収まれば、ふつうの承認に戻る', async ({ as }) => {
    const b = await budget(as, org.team, { amount: 1000, action: 'escalate' });
    const id = await claimId(as, 'tanaka', 3000);
    expect((await (await as('sato')).put(`/api/org/budgets/${b}`, { data: { ...JAN, amount: 9000, action: 'reject' } })).status()).toBe(200);
    expect(await review(as, 'suzuki', id)).toBe(403);
    expect((await change(as, 'tanaka', id, { amount: 2500 })).status()).toBe(200);
    expect(await row(id)).toMatchObject({ escalated_unit_id: null, budget_over: null });
    expect(await review(as, 'suzuki', id)).toBe(200);
  });
});

test.describe('申請の前の確認とAPIトークン', () => {
  test('確認のAPIは、自分の部門と自分の申請だけ。超える額だけを返し、予算の額は返さない', async ({ as }) => {
    await budget(as, org.team, { amount: 1000, action: 'reject' });
    const tanaka = await as('tanaka');
    const ask = (data: object) => tanaka.post('/api/expenses/budget-check', { data: { expense_date: '2027-01-15', amount: 1500, ...data } });
    expect(await (await ask({})).json()).toEqual({ action: 'reject', over: [{ unit_name: '営業1課', ...JAN, over_by: 500, action: 'reject' }] });
    expect(await (await ask({ amount: 1000, unit_id: org.team })).json()).toEqual({ action: null, over: [] });
    expect((await ask({ unit_id: org.dev })).status()).toBe(400);
    for (const bad of [{ amount: 0 }, { expense_date: '2027-13-01' }]) expect((await ask(bad)).status()).toBe(400);
    const other = await claimId(as, 'suzuki', 900);
    expect((await ask({ claim_id: other })).status()).toBe(404);
    const mine = await claimId(as, 'tanaka', 100);
    expect((await (await ask({ claim_id: mine, amount: 100 })).json()).action).toBeNull(); // 自分の今の申請の分は、二重に数えない
    expect((await (await ask({ claim_id: mine, amount: 101 })).json()).over[0].over_by).toBe(1);
  });

  test('APIトークンからの申請も、同じように止まる・知らせる', async ({ as }) => {
    const made = await (await as('tanaka')).post('/api/profile/api-tokens', { data: { scopes: ['expenses'], name: '予算' } });
    expect(made.status()).toBe(201);
    const api = await pwRequest.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': fakeIp(), authorization: `Bearer ${(await made.json()).token}` } });
    try {
      const send = (amount: string) => api.post('/api/token/expenses', { multipart: { expense_date: '2027-01-15', category: '交通費', title: 'APIから', amount, payment_method: 'personal' } });
      const b = await budget(as, org.team, { amount: 1000, action: 'reject' });
      const refused = await send('1200');
      expect(refused.status()).toBe(409);
      expect(await refused.json()).toMatchObject({ error: 'budget_exceeded', budget: { over: [{ over_by: 200 }] } });
      await (await as('admin')).put(`/api/org/budgets/${b}`, { data: { ...JAN, amount: 1000, action: 'escalate' } });
      const sent = await send('1200');
      expect(sent.status()).toBe(201);
      const { id, budget: told } = await sent.json();
      expect(told.action).toBe('escalate');
      expect((await (await api.get(`/api/token/expenses/${id}`)).json()).item.budget).toMatchObject({ action: 'escalate' });
    } finally { await api.dispose(); await db.api_tokens.deleteMany({ where: { user_id: USERS.tanaka.id } }); }
  });
});

test.describe('画面', () => {
  test('管理者が予算を決め、続きの期間を作り、消す。経理は見るだけ', async ({ page, browser }) => {
    const ctx = await browser.newContext({ storageState: AUTH.admin });
    const p = await ctx.newPage();
    await p.goto('/org');
    await p.getByRole('button', { name: '予算', exact: true }).click();
    const team = p.getByRole('listitem', { name: '営業1課', exact: true });
    await expect(team).toContainText('予算なし');
    await p.getByRole('button', { name: '営業1課の予算を追加' }).click();
    const dialog = p.getByRole('dialog', { name: '営業1課の予算を追加' });
    await dialog.getByLabel('開始日').fill('2027-01-01'); await dialog.getByLabel('終了日').fill('2026-12-31');
    await dialog.getByLabel('金額（円）').fill('10000');
    await expect(dialog.getByRole('alert')).toContainText('終了日は');
    await expect(dialog.getByRole('button', { name: '保存' })).toBeDisabled();
    await dialog.getByLabel('終了日').fill('2027-01-31');
    await dialog.getByRole('radio', { name: /拒否/ }).check();
    await dialog.getByRole('button', { name: '保存' }).click();
    await expect(dialog).toHaveCount(0);
    const rows = team.getByTestId('budget-row');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('2027/1/1〜1/31');
    await expect(rows.first()).toContainText('超えたら拒否');
    await expect(rows.first()).toContainText('残り ¥10,000');
    await rows.first().getByRole('button', { name: '次の期間を作る' }).click();
    const next = p.getByRole('dialog');
    await expect(next.getByLabel('開始日')).toHaveValue('2027-02-01');
    await expect(next.getByLabel('終了日')).toHaveValue('2027-02-28');
    await next.getByRole('button', { name: '保存' }).click();
    await expect(rows).toHaveCount(2);
    await rows.first().getByRole('button', { name: '次の期間を作る' }).click();
    await next.getByRole('button', { name: '保存' }).click();
    await expect(next.getByRole('alert')).toContainText('同じ期間の予算がもうあります');
    await next.getByRole('button', { name: '閉じる' }).click();
    p.once('dialog', d => d.accept());
    await rows.last().getByRole('button', { name: '削除' }).click();
    await expect(rows).toHaveCount(1);
    await ctx.close();

    const keiri = await browser.newContext({ storageState: AUTH.keiri });
    const k = await keiri.newPage();
    await k.goto('/org');
    await k.getByRole('button', { name: '予算', exact: true }).click();
    await expect(k.getByTestId('budget-row')).toHaveCount(1);
    await expect(k.getByRole('button', { name: /予算を追加|編集|削除|次の期間/ })).toHaveCount(0);
    await keiri.close();
    await page.close();
  });

  test('申請の画面: 超えると理由が出てボタンが押せず、収まると申請できる。上位承認は、承認の画面まで伝わる', async ({ as, browser }) => {
    const b = await budget(as, org.team, { amount: 10_000, action: 'reject' });
    const ctx = await browser.newContext({ storageState: AUTH.tanaka });
    const p = await ctx.newPage();
    await p.goto('/expenses');
    await p.getByRole('button', { name: '＋ 経費を申請' }).click();
    const form = p.getByRole('dialog', { name: '経費を申請' });
    await form.getByLabel('利用日').fill('2027-01-15'); await form.getByLabel('件名・用途').fill('展示会の備品'); await form.getByLabel('金額（円）').fill('12000');
    const note = form.getByTestId('budget-over');
    await expect(note).toContainText('営業1課の予算（2027/1/1〜1/31）を ¥2,000 超えます');
    await expect(note).toContainText('申請できません');
    await expect(form.getByRole('button', { name: '申請する' })).toBeDisabled();
    await form.getByLabel('金額（円）').fill('9000');
    await expect(note).toHaveCount(0);
    await expect(form.getByRole('button', { name: '申請する' })).toBeEnabled();
    await (await as('admin')).put(`/api/org/budgets/${b}`, { data: { ...JAN, amount: 10_000, action: 'escalate' } });
    await form.getByLabel('金額（円）').fill('12500');
    await expect(note).toContainText('上位の部署の人の承認が必要');
    await form.getByRole('button', { name: '申請する' }).click();
    await expect(p.getByText('申請しました。予算を超えているため、上位の部署の人が承認します')).toBeVisible();
    await expect(p.getByText('予算超過')).toBeVisible();
    await p.getByText('展示会の備品').click();
    await expect(p.getByText('部門: 営業1課（予算を超えているため、上位の部署の人が承認します）')).toBeVisible();
    await ctx.close();

    const boss = await browser.newContext({ storageState: AUTH.sato });
    const s = await boss.newPage();
    await s.goto('/approvals');
    await expect(s.getByTestId('budget-over')).toContainText('営業1課の予算（2027/1/1〜1/31）を ¥2,500 超える申請です');
    await s.getByRole('button', { name: '承認', exact: true }).click();
    await expect(s.getByText('承認待ちの申請はありません')).toBeVisible();
    await s.goto('/org');
    await s.getByRole('button', { name: '予算', exact: true }).click();
    await expect(s.getByTestId('budget-row')).toContainText('¥2,500 超過');
    await expect(s.getByRole('listitem', { name: '営業部', exact: true })).toContainText('見るだけ');
    await boss.close();
  });
});
