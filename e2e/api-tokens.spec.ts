import { createHash } from 'crypto';
import fs from 'fs';
import { request as pwRequest, type APIRequestContext } from '@playwright/test';
import { test, expect } from './fixtures';
import { AUTH, BASE_URL, PASSWORD, RATE_IDS as R, USERS } from './helpers/constants';
import { refreshSavedLogins } from './helpers/auth';
import { db } from './helpers/db';
import { makeClaim } from './helpers/factories';
import { resetExpenses, resetTrips } from './helpers/seed';
import { addDays, fakeIp, today } from './helpers/ui';

// APIトークン（docs/36）: プロフィールで許可するアクセス（スコープ）を選んで発行し、そのスコープの専用API（/api/token/<scope>/）だけを Bearer で呼べる。1週間使わないと失効する。
test.describe.configure({ mode: 'serial' });
test.beforeEach(async () => { await resetTrips(); await resetExpenses(); await db.api_tokens.deleteMany({}); });
test.afterAll(async () => {
  await db.api_tokens.deleteMany({});
  await db.users.updateMany({ where: { id: USERS.guest.id }, data: { locked_at: null } });
  await refreshSavedLogins(); // the lock / reset-all tests end guest's sessions
});

const made: APIRequestContext[] = [];
test.afterEach(async () => { await Promise.all(made.splice(0).map(c => c.dispose())); });

/** A client with no cookie, from its own address (so the per-address failure limit of one test does not touch another). */
async function bearer(token: string | null, o: { ip?: string; ua?: string } = {}) {
  const c = await pwRequest.newContext({
    baseURL: BASE_URL, storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { 'x-forwarded-for': o.ip ?? fakeIp(), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(o.ua !== undefined ? { 'user-agent': o.ua } : {}) },
  });
  made.push(c);
  return c;
}

async function issue(as: (r: any) => Promise<APIRequestContext>, role: keyof typeof USERS, body: Record<string, unknown> = {}) {
  const c = await as(role);
  const res = await c.post('/api/profile/api-tokens', { data: { scopes: ['expenses'], name: 'テスト', ...body } });
  expect(res.status()).toBe(201);
  return (await res.json()) as { token: string; item: { id: string; prefix: string; scopes: string[] } };
}

const tripBody = (o: Record<string, unknown> = {}) => ({
  destination: '名古屋（A社 本社）', purpose: 'A社 システム導入の立ち会い',
  start_date: addDays(today(), 30), end_date: addDays(today(), 32),
  daily_type_id: R.domestic, addon_type_ids: [], ...o,
});

test.describe('APIトークン', () => {
  test('発行したトークンで、自分の経費の一覧・申請・詳細・取り下げができる。DB にはハッシュしかない', async ({ as }) => {
    const { token, item } = await issue(as, 'sato');
    expect(token).toMatch(/^swa_[A-Za-z0-9_-]{43}$/);
    const row = await db.api_tokens.findUniqueOrThrow({ where: { id: item.id } });
    expect(row.token_hash).not.toContain(token);
    expect(row.token_hash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(row.prefix).toBe(token.slice(0, 12));
    expect(row.scopes).toEqual(['expenses']);
    expect(item.scopes).toEqual(['expenses']);

    const api = await bearer(token, { ua: 'curl/8.5.0' });
    const created = await api.post('/api/token/expenses', { multipart: { expense_date: today(), category: '交通費', title: 'APIからの申請', amount: '980', payment_method: 'personal' } });
    expect(created.status()).toBe(201);
    const { id } = await created.json();
    expect(await db.expense_claims.findUniqueOrThrow({ where: { id } })).toMatchObject({ user_id: USERS.sato.id, amount: 980, status: 'pending' });

    const list = await (await api.get('/api/token/expenses')).json();
    expect(list.items.map((c: any) => c.id)).toContain(id);
    expect((await api.get(`/api/token/expenses/${id}`)).status()).toBe(200);
    expect((await api.get('/api/token/expenses/categories')).status()).toBe(200);

    const audit = await db.audit_logs.findFirst({ where: { action_type: 'expense_create', target_id: id } });
    expect(audit).not.toBeNull();
    expect(JSON.parse(audit!.metadata_json)).toMatchObject({ via: 'api_token', token_id: item.id });

    expect((await api.delete(`/api/token/expenses/${id}`)).status()).toBe(200);
    expect(await db.expense_claims.findUnique({ where: { id } })).toBeNull();
    expect((await db.api_tokens.findUniqueOrThrow({ where: { id: item.id } })).last_used_at).not.toBeNull();
  });

  test('複数のアクセスを1本のトークンに許可できる。許可していないアクセスは 403', async ({ as }) => {
    const { token } = await issue(as, 'sato', { scopes: ['expenses', 'trips'] });
    const api = await bearer(token);
    expect((await api.get('/api/token/expenses')).status()).toBe(200);
    expect((await api.get('/api/token/trips')).status()).toBe(200);
    expect((await api.get('/api/token/expenses/categories')).status()).toBe(200);

    const onlyExp = await issue(as, 'sato', { scopes: ['expenses'], name: '経費だけ' });
    const expApi = await bearer(onlyExp.token);
    expect((await expApi.get('/api/token/expenses')).status()).toBe(200);
    const denied = await expApi.get('/api/token/trips');
    expect(denied.status()).toBe(403);
    expect(await denied.json()).toEqual({ error: 'scope_not_allowed' });

    const onlyTrip = await issue(as, 'sato', { scopes: ['trips'], name: '出張だけ' });
    const tripApi = await bearer(onlyTrip.token);
    expect((await tripApi.get('/api/token/trips')).status()).toBe(200);
    expect((await tripApi.get('/api/token/expenses')).status()).toBe(403);
  });

  test('発行したトークンの許可するアクセスをあとから変更できる。他人・失効・期限切れは変更できない', async ({ as }) => {
    const { token, item } = await issue(as, 'sato', { scopes: ['expenses'], name: 'あとから変更' });
    const sato = await as('sato');
    const api = await bearer(token);
    expect((await api.get('/api/token/expenses')).status()).toBe(200);
    expect((await api.get('/api/token/trips')).status()).toBe(403);

    const changed = await sato.patch(`/api/profile/api-tokens/${item.id}`, { data: { scopes: ['trips'] } });
    expect(changed.status()).toBe(200);
    expect((await changed.json()).item.scopes).toEqual(['trips']);
    expect((await db.api_tokens.findUniqueOrThrow({ where: { id: item.id } })).scopes).toEqual(['trips']);
    expect((await api.get('/api/token/expenses')).status()).toBe(403);
    expect((await api.get('/api/token/trips')).status()).toBe(200);
    const audit = await db.audit_logs.findFirst({ where: { action_type: 'api_token_scopes_update', target_id: item.id } });
    expect(JSON.parse(audit!.metadata_json)).toMatchObject({ scopes: ['trips'], previous_scopes: ['expenses'], name: 'あとから変更' });

    // back to both scopes
    const both = await sato.patch(`/api/profile/api-tokens/${item.id}`, { data: { scopes: ['expenses', 'trips'] } });
    expect(both.status()).toBe(200);
    expect((await api.get('/api/token/expenses')).status()).toBe(200);
    expect((await api.get('/api/token/trips')).status()).toBe(200);

    // invalid scopes and other people's tokens
    expect((await sato.patch(`/api/profile/api-tokens/${item.id}`, { data: { scopes: [] } })).status()).toBe(400);
    expect((await sato.patch(`/api/profile/api-tokens/${item.id}`, { data: { scopes: ['evaluations'] } })).status()).toBe(400);
    expect((await (await as('tanaka')).patch(`/api/profile/api-tokens/${item.id}`, { data: { scopes: ['expenses'] } })).status()).toBe(404);

    // revoked and expired tokens cannot be changed
    const revoked = await issue(as, 'sato', { name: '失効済み' });
    await sato.delete(`/api/profile/api-tokens/${revoked.item.id}`);
    const rev = await sato.patch(`/api/profile/api-tokens/${revoked.item.id}`, { data: { scopes: ['trips'] } });
    expect(rev.status()).toBe(409);
    expect(await rev.json()).toEqual({ error: 'not_active' });

    const expired = await issue(as, 'sato', { name: '期限切れ' });
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await db.api_tokens.update({ where: { id: expired.item.id }, data: { created_at: old, last_used_at: old } });
    expect((await sato.patch(`/api/profile/api-tokens/${expired.item.id}`, { data: { scopes: ['trips'] } })).status()).toBe(409);
  });

  test('出張申請の一覧・申請・詳細・修正・取り下げ・取消ができる。監査ログに via が残る', async ({ as }) => {
    const { token, item } = await issue(as, 'sato', { scopes: ['trips'], name: '出張エージェント' });
    const api = await bearer(token);

    const options = await api.get('/api/token/trips/options');
    expect(options.status()).toBe(200);
    const opt = await options.json();
    expect(opt.allowance_types.map((t: any) => t.id)).toContain(R.domestic);
    expect(Array.isArray(opt.units)).toBe(true);

    const invalid = await api.post('/api/token/trips', { data: tripBody({ start_date: addDays(today(), 10), end_date: addDays(today(), 5) }) });
    expect(invalid.status()).toBe(400);
    expect(await invalid.json()).toEqual({ error: 'invalid_dates' });

    const created = await api.post('/api/token/trips', { data: tripBody() });
    expect(created.status()).toBe(201);
    const { id } = await created.json();
    const overlap = await api.post('/api/token/trips', { data: tripBody() });
    expect(overlap.status()).toBe(409);
    expect(await overlap.json()).toEqual({ error: 'overlap', destination: '名古屋（A社 本社）' });
    expect(await db.business_trips.findUniqueOrThrow({ where: { id } })).toMatchObject({ user_id: USERS.sato.id, destination: '名古屋（A社 本社）', status: 'pending' });
    const lines = await db.trip_allowance_lines.findMany({ where: { trip_id: id } });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ name: '国内出張日当', quantity: 3, amount: 9000 });
    const audit = await db.audit_logs.findFirst({ where: { action_type: 'trip_create', target_id: id } });
    expect(JSON.parse(audit!.metadata_json)).toMatchObject({ via: 'api_token', token_id: item.id });

    const list = await (await api.get('/api/token/trips')).json();
    expect(list.items.map((t: any) => t.id)).toContain(id);
    const detail = await api.get(`/api/token/trips/${id}`);
    expect(detail.status()).toBe(200);
    expect((await detail.json()).item.allowances).toHaveLength(1);

    const patch = await api.patch(`/api/token/trips/${id}`, { data: tripBody({ destination: '大阪（B社）', end_date: addDays(today(), 31) }) });
    expect(patch.status()).toBe(200);
    expect(await db.business_trips.findUniqueOrThrow({ where: { id } })).toMatchObject({ destination: '大阪（B社）', status: 'pending' });
    const auditUpdate = await db.audit_logs.findFirst({ where: { action_type: 'trip_update', target_id: id } });
    expect(JSON.parse(auditUpdate!.metadata_json)).toMatchObject({ via: 'api_token', token_id: item.id });

    // another person's token cannot see or touch it
    const other = await issue(as, 'tanaka', { scopes: ['trips'], name: '他人' });
    const otherApi = await bearer(other.token);
    expect((await otherApi.get(`/api/token/trips/${id}`)).status()).toBe(404);
    expect((await otherApi.patch(`/api/token/trips/${id}`, { data: tripBody() })).status()).toBe(404);
    expect((await otherApi.delete(`/api/token/trips/${id}`)).status()).toBe(404);

    const removed = await api.delete(`/api/token/trips/${id}`);
    expect(removed.status()).toBe(200);
    expect(await db.business_trips.findUnique({ where: { id } })).toBeNull();
    const auditWithdraw = await db.audit_logs.findFirst({ where: { action_type: 'trip_withdraw', target_id: id } });
    expect(JSON.parse(auditWithdraw!.metadata_json)).toMatchObject({ via: 'api_token', token_id: item.id });

    const second = await (await api.post('/api/token/trips', { data: tripBody({ start_date: addDays(today(), 40), end_date: addDays(today(), 41) }) })).json();
    expect((await api.post(`/api/token/trips/${second.id}/cancel`)).status()).toBe(409); // only approved trips can be cancelled
  });

  test('出張の承認・却下・承認取消ができ、承認済みは本人が取り消せる', async ({ as }) => {
    const sato = await issue(as, 'sato', { scopes: ['trips'], name: '申請' });
    const satoApi = await bearer(sato.token);
    const { id } = await (await satoApi.post('/api/token/trips', { data: tripBody() })).json();

    const admin = await issue(as, 'admin', { scopes: ['trips'], name: '承認' });
    const adminApi = await bearer(admin.token);
    const waiting = await (await adminApi.get('/api/token/trips/reviews')).json();
    expect(waiting.items.map((t: any) => t.id)).toContain(id);

    expect((await adminApi.post(`/api/token/trips/${id}/review`, { data: { action: 'reject' } })).status()).toBe(400); // a rejection needs a comment
    expect((await adminApi.post(`/api/token/trips/${id}/review`, { data: { action: 'approve' } })).status()).toBe(200);
    expect((await db.business_trips.findUniqueOrThrow({ where: { id } })).status).toBe('approved');
    const audit = await db.audit_logs.findFirst({ where: { action_type: 'trip_approve', target_id: id } });
    expect(JSON.parse(audit!.metadata_json)).toMatchObject({ via: 'api_token', token_id: admin.item.id });

    // an approver can take the approval back by rejecting an approved request
    expect((await adminApi.post(`/api/token/trips/${id}/review`, { data: { action: 'reject', comment: '日程を調整してください' } })).status()).toBe(200);
    expect(await db.business_trips.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'rejected', review_comment: '日程を調整してください' });
    // rejected trips can be edited and resubmitted, then approved and cancelled by the owner
    expect((await satoApi.patch(`/api/token/trips/${id}`, { data: tripBody({ destination: '再申請先' }) })).status()).toBe(200);
    expect((await adminApi.post(`/api/token/trips/${id}/review`, { data: { action: 'approve' } })).status()).toBe(200);
    expect((await satoApi.post(`/api/token/trips/${id}/cancel`)).status()).toBe(200);
    expect((await db.business_trips.findUniqueOrThrow({ where: { id } })).status).toBe('cancelled');
    const cancelAudit = await db.audit_logs.findFirst({ where: { action_type: 'trip_cancel', target_id: id } });
    expect(JSON.parse(cancelAudit!.metadata_json)).toMatchObject({ via: 'api_token', token_id: sato.item.id });

    // an admin's token cannot change or cancel another person's trip through the token API (own-only)
    const third = await (await satoApi.post('/api/token/trips', { data: tripBody({ start_date: addDays(today(), 50), end_date: addDays(today(), 51) }) })).json();
    expect((await adminApi.delete(`/api/token/trips/${third.id}`)).status()).toBe(404);
    expect((await adminApi.post(`/api/token/trips/${third.id}/cancel`)).status()).toBe(404);
  });

  test('承認済みの出張も、締め日を過ぎていなければトークンから変更して再承認待ちにできる', async ({ as }) => {
    const sato = await issue(as, 'sato', { scopes: ['trips'], name: '出張変更' });
    const tripApi = await bearer(sato.token);
    const admin = await issue(as, 'admin', { scopes: ['trips'], name: '出張承認' });
    const adminApi = await bearer(admin.token);

    const { id } = await (await tripApi.post('/api/token/trips', { data: tripBody() })).json();
    expect((await adminApi.post(`/api/token/trips/${id}/review`, { data: { action: 'approve' } })).status()).toBe(200);
    const changed = await tripApi.patch(`/api/token/trips/${id}`, { data: tripBody({ destination: '承認後の出張（更新）' }) });
    expect(changed.status()).toBe(200);
    expect(await db.business_trips.findUniqueOrThrow({ where: { id } })).toMatchObject({
      destination: '承認後の出張（更新）', status: 'pending', reviewed_by_id: null, reviewed_at: null, review_comment: null,
    });
    const audit = await db.audit_logs.findFirst({ where: { action_type: 'trip_update', target_id: id } });
    expect(JSON.parse(audit!.metadata_json)).toMatchObject({ via: 'api_token', token_id: sato.item.id });

    const oldBody = tripBody({ start_date: '2020-05-10', end_date: '2020-05-11' });
    const closedId = (await (await tripApi.post('/api/token/trips', { data: oldBody })).json()).id;
    await adminApi.post(`/api/token/trips/${closedId}/review`, { data: { action: 'approve' } });
    expect((await tripApi.patch(`/api/token/trips/${closedId}`, { data: oldBody })).status()).toBe(409);
  });

  test('承認者でない人のトークンでは出張を承認できない', async ({ as }) => {
    const sato = await issue(as, 'sato', { scopes: ['trips'] });
    const satoApi = await bearer(sato.token);
    const { id } = await (await satoApi.post('/api/token/trips', { data: tripBody() })).json();
    const suzuki = await issue(as, 'suzuki', { scopes: ['trips'] });
    const suzukiApi = await bearer(suzuki.token);
    expect((await suzukiApi.post(`/api/token/trips/${id}/review`, { data: { action: 'approve' } })).status()).toBe(403);
    expect((await (await suzukiApi.get('/api/token/trips/reviews')).json()).items).toEqual([]);
  });

  test('経費申請から、承認済みの自分の出張に紐付けられる（一覧で選べる）', async ({ as }) => {
    const satoTrips = await issue(as, 'sato', { scopes: ['trips'], name: '出張' });
    const tripApi = await bearer(satoTrips.token);
    const { id: tripId } = await (await tripApi.post('/api/token/trips', { data: tripBody() })).json();
    const admin = await issue(as, 'admin', { scopes: ['trips'], name: '承認' });
    await (await bearer(admin.token)).post(`/api/token/trips/${tripId}/review`, { data: { action: 'approve' } });

    const satoExp = await issue(as, 'sato', { scopes: ['expenses'], name: '経費' });
    const expApi = await bearer(satoExp.token);
    const cats = await (await expApi.get('/api/token/expenses/categories')).json();
    expect(cats.trips).toContainEqual(expect.objectContaining({ id: tripId, destination: '名古屋（A社 本社）' }));

    const created = await expApi.post('/api/token/expenses', { multipart: {
      expense_date: today(), category: '交通費', title: '出張の新幹線', amount: '12000', payment_method: 'personal', trip_id: tripId,
    } });
    expect(created.status()).toBe(201);
    const { id } = await created.json();
    const claim = await db.expense_claims.findUniqueOrThrow({ where: { id } });
    expect(claim.trip_id).toBe(tripId);
    const detail = await (await expApi.get(`/api/token/expenses/${id}`)).json();
    expect(detail.item.trip).toMatchObject({ id: tripId, destination: '名古屋（A社 本社）' });
    // approvers see the linked trip in the review queue too
    const adminExp = await issue(as, 'admin', { scopes: ['expenses'], name: '承認経費' });
    const waiting = await (await bearer(adminExp.token)).get('/api/token/expenses/reviews');
    const waitingItem = (await waiting.json()).items.find((c: any) => c.id === id);
    expect(waitingItem.trip).toMatchObject({ id: tripId, destination: '名古屋（A社 本社）' });
    // editing can detach it (null)
    const patch = await expApi.patch(`/api/token/expenses/${id}`, { data: {
      expense_date: today(), category: '交通費', title: '出張の新幹線', amount: 12000, payment_method: 'personal', trip_id: null,
    } });
    expect(patch.status()).toBe(200);
    expect((await db.expense_claims.findUniqueOrThrow({ where: { id } })).trip_id).toBeNull();
  });

  test('承認後に却下へ戻された出張を、経費が残ったまま取り下げると取消になり、紐付けは保たれる。経費合計は却下分を除く', async ({ as }) => {
    const satoTrips = await issue(as, 'sato', { scopes: ['trips'], name: '出張' });
    const tripApi = await bearer(satoTrips.token);
    const { id: tripId } = await (await tripApi.post('/api/token/trips', { data: tripBody() })).json();
    const admin = await issue(as, 'admin', { scopes: ['trips'], name: '承認' });
    const adminApi = await bearer(admin.token);
    await adminApi.post(`/api/token/trips/${tripId}/review`, { data: { action: 'approve' } });

    const satoExp = await issue(as, 'sato', { scopes: ['expenses'], name: '経費' });
    const expApi = await bearer(satoExp.token);
    const claimId = (await (await expApi.post('/api/token/expenses', { multipart: {
      expense_date: today(), category: '交通費', title: '承認済み出張の経費', amount: '5000', payment_method: 'personal', trip_id: tripId,
    } })).json()).id;
    const rejected = await makeClaim({ role: 'sato', status: 'rejected', amount: 9999, title: '却下された経費', tripId });
    const detailBefore = (await (await tripApi.get(`/api/token/trips/${tripId}`)).json()).item;
    expect(detailBefore.expenses_total).toBe(5000);
    expect(detailBefore.expenses.map((e: any) => e.id)).toEqual(expect.arrayContaining([claimId, rejected.id]));

    // the approver takes the approval back, then the applicant withdraws the rejected trip
    await adminApi.post(`/api/token/trips/${tripId}/review`, { data: { action: 'reject', comment: '出張を取りやめます' } });
    expect((await tripApi.delete(`/api/token/trips/${tripId}`)).status()).toBe(200);
    expect(await db.business_trips.findUniqueOrThrow({ where: { id: tripId } })).toMatchObject({ status: 'cancelled' });
    expect((await db.expense_claims.findUniqueOrThrow({ where: { id: claimId } })).trip_id).toBe(tripId);
  });

  test('承認済みの経費も、締め日を過ぎていなければトークンから変更して再承認待ちにできる', async ({ as }) => {
    const { token, item } = await issue(as, 'sato');
    const api = await bearer(token);
    const open = await makeClaim({ role: 'sato', status: 'approved', title: '承認済みを修正', amount: 1000 });
    const res = await api.patch(`/api/token/expenses/${open.id}`, { data: {
      expense_date: today(), category: '交通費', title: '承認済みを修正（更新）', amount: 1400, payment_method: 'personal',
    } });
    expect(res.status()).toBe(200);
    expect(await db.expense_claims.findUniqueOrThrow({ where: { id: open.id } })).toMatchObject({
      title: '承認済みを修正（更新）', amount: 1400, status: 'pending', reviewed_by_id: null, reviewed_at: null, review_comment: null,
    });
    const audit = await db.audit_logs.findFirst({ where: { action_type: 'expense_update', target_id: open.id } });
    expect(JSON.parse(audit!.metadata_json)).toMatchObject({ via: 'api_token', token_id: item.id });

    const closed = await makeClaim({ role: 'sato', status: 'approved', date: '2020-05-10' });
    expect((await api.patch(`/api/token/expenses/${closed.id}`, { data: {
      expense_date: '2020-05-10', category: '交通費', title: '締め日後', amount: 500, payment_method: 'personal',
    } })).status()).toBe(409);
  });

  test('他人の経費は、見えないし、取り下げられない（404）', async ({ as }) => {
    const { token } = await issue(as, 'sato');
    const other = await makeClaim({ role: 'tanaka' });
    const api = await bearer(token);
    expect((await api.get(`/api/token/expenses/${other.id}`)).status()).toBe(404);
    expect((await api.delete(`/api/token/expenses/${other.id}`)).status()).toBe(404);
    expect((await api.patch(`/api/token/expenses/${other.id}`, { data: {} })).status()).toBe(404);
    expect(await db.expense_claims.findUnique({ where: { id: other.id } })).not.toBeNull();
  });

  test('承認者のトークンで承認・却下できる。自分の申請は承認できない', async ({ as }) => {
    const { token } = await issue(as, 'admin');
    const api = await bearer(token);
    const theirs = await makeClaim({ role: 'sato' });
    const mine = await makeClaim({ role: 'admin' });

    const waiting = await (await api.get('/api/token/expenses/reviews')).json();
    expect(waiting.items.map((c: any) => c.id)).toContain(theirs.id);

    expect((await api.post(`/api/token/expenses/${theirs.id}/review`, { data: { action: 'reject' } })).status()).toBe(400); // a rejection needs a comment
    expect((await api.post(`/api/token/expenses/${theirs.id}/review`, { data: { action: 'approve' } })).status()).toBe(200);
    expect((await db.expense_claims.findUniqueOrThrow({ where: { id: theirs.id } })).status).toBe('approved');
    const audit = await db.audit_logs.findFirst({ where: { action_type: 'expense_approve', target_id: theirs.id } });
    expect(audit).not.toBeNull();
    expect(JSON.parse(audit!.metadata_json)).toMatchObject({ via: 'api_token' });

    const self = await api.post(`/api/token/expenses/${mine.id}/review`, { data: { action: 'approve' } });
    expect(self.status()).toBe(403);
    expect(await self.json()).toEqual({ error: 'self_approval' });
  });

  test('承認者でない人のトークンでは、承認できない', async ({ as }) => {
    const { token } = await issue(as, 'suzuki');
    const claim = await makeClaim({ role: 'sato' });
    const api = await bearer(token);
    expect((await api.post(`/api/token/expenses/${claim.id}/review`, { data: { action: 'approve' } })).status()).toBe(403);
    expect((await (await api.get('/api/token/expenses/reviews')).json()).items).toEqual([]);
  });

  test('専用: 許可していないアクセスや知らないパスは 403。Cookie だけではトークンの道を通れず、Bearer だけでは画面用のAPIを通れない', async ({ as }) => {
    const { token } = await issue(as, 'sato');
    const api = await bearer(token);
    expect((await api.get('/api/token/evaluations')).status()).toBe(403);
    expect(await (await api.get('/api/token/evaluations')).json()).toEqual({ error: 'scope_not_allowed' });
    expect((await api.get('/api/token/trips')).status()).toBe(403);
    expect((await api.get('/api/expenses')).status()).toBe(401);
    expect((await api.get('/api/approvals')).status()).toBe(401);

    const session = await as('sato');
    const from = { 'x-forwarded-for': fakeIp() };
    expect((await session.get('/api/token/expenses', { headers: from })).status()).toBe(401);
    // the screen API with a cookie still works, and a Bearer next to it changes nothing
    // (no x-forwarded-for here: the session is held for its own address, and a made-up one gets 403 address_changed)
    expect((await session.get('/api/expenses', { headers: { authorization: `Bearer ${token}` } })).status()).toBe(200);

    // a token and someone else's cookie together: the token decides, and the route never sees the cookie
    const tanaka = await as('tanaka');
    const both = await tanaka.post('/api/token/expenses', {
      headers: { ...from, authorization: `Bearer ${token}` },
      multipart: { expense_date: today(), category: '交通費', title: 'Cookieと一緒', amount: '500', payment_method: 'personal' },
    });
    expect(both.status()).toBe(201);
    expect((await db.expense_claims.findUniqueOrThrow({ where: { id: (await both.json()).id } })).user_id).toBe(USERS.sato.id);
    // a wrong token next to a valid cookie is still refused: the cookie is not a fallback
    expect((await tanaka.get('/api/token/expenses', { headers: { ...from, authorization: `Bearer swa_${'A'.repeat(43)}` } })).status()).toBe(401);
  });

  test('Authorization の形がおかしいものは 401（500 にならない）', async () => {
    for (const h of ['Bearer', 'Bearer ', 'Basic abc', 'Bearer swa_short', 'Bearer  swa_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa']) {
      const c = await pwRequest.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': fakeIp(), authorization: h } });
      made.push(c);
      const res = await c.get('/api/token/expenses');
      expect(res.status(), h).toBe(401);
    }
  });

  test('1週間使わないと失効する。失効したトークンを使っても、最終使用日時は変わらない', async ({ as }) => {
    const { token, item } = await issue(as, 'sato');
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await db.api_tokens.update({ where: { id: item.id }, data: { created_at: eightDaysAgo, last_used_at: eightDaysAgo } });
    const res = await (await bearer(token)).get('/api/token/expenses');
    expect(res.status()).toBe(401);
    expect(await res.json()).toEqual({ error: 'invalid_token', reason: 'expired' });
    expect((await db.api_tokens.findUniqueOrThrow({ where: { id: item.id } })).last_used_at).toEqual(eightDaysAgo);

    const list = await (await (await as('sato')).get('/api/profile/api-tokens')).json();
    expect(list.items.find((t: any) => t.id === item.id).status).toBe('expired');
  });

  test('6日前に使ったものは、まだ使える', async ({ as }) => {
    const { token, item } = await issue(as, 'sato');
    const sixDaysAgo = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000);
    await db.api_tokens.update({ where: { id: item.id }, data: { created_at: sixDaysAgo, last_used_at: sixDaysAgo } });
    expect((await (await bearer(token)).get('/api/token/expenses')).status()).toBe(200);
  });

  test('取り消したトークンと、ロックされた人のトークンは 401', async ({ as }) => {
    const a = await issue(as, 'sato');
    expect((await (await as('sato')).delete(`/api/profile/api-tokens/${a.item.id}`)).status()).toBe(200);
    expect((await (await bearer(a.token)).get('/api/token/expenses')).status()).toBe(401);
    // another person cannot revoke it
    const b = await issue(as, 'sato');
    expect((await (await as('tanaka')).delete(`/api/profile/api-tokens/${b.item.id}`)).status()).toBe(404);
    expect((await (await bearer(b.token)).get('/api/token/expenses')).status()).toBe(200);

    const g = await issue(as, 'guest');
    expect((await (await bearer(g.token)).get('/api/token/expenses')).status()).toBe(200);
    await db.users.update({ where: { id: USERS.guest.id }, data: { locked_at: new Date() } });
    expect((await (await bearer(g.token)).get('/api/token/expenses')).status()).toBe(401);
  });

  test('接続元を決めたトークンは、ほかのアドレスから使えない', async ({ as }) => {
    const { token } = await issue(as, 'sato', { allowed_ips: ['10.250.0.0/24'] });
    expect((await (await bearer(token, { ip: '10.250.0.7' })).get('/api/token/expenses')).status()).toBe(200);
    const away = await (await bearer(token, { ip: '10.251.0.7' })).get('/api/token/expenses');
    expect(away.status()).toBe(403);
    expect(await away.json()).toEqual({ error: 'ip_not_allowed' });
    const bad = await (await as('sato')).post('/api/profile/api-tokens', { data: { scopes: ['expenses'], name: 'x', allowed_ips: ['example.com'] } });
    expect(bad.status()).toBe(400);
  });

  test('発行: スコープが空・不明なら400。1人5本まで', async ({ as }) => {
    const sato = await as('sato');
    expect((await sato.post('/api/profile/api-tokens', { data: { scopes: [], name: 'x' } })).status()).toBe(400);
    expect((await sato.post('/api/profile/api-tokens', { data: { scopes: ['evaluations'], name: 'x' } })).status()).toBe(400);
    for (let i = 0; i < 5; i++) await issue(as, 'sato', { name: `t${i}`, scopes: [i % 2 ? 'trips' : 'expenses'] });
    const sixth = await sato.post('/api/profile/api-tokens', { data: { scopes: ['trips'], name: 't5' } });
    expect(sixth.status()).toBe(409);
    expect(await sixth.json()).toEqual({ error: 'too_many_tokens' });
  });

  test('スクリプトやAIの User-Agent でも、トークンの道では断られず、アドレスもブロックされない', async ({ as }) => {
    const { token } = await issue(as, 'sato');
    const ip = fakeIp();
    for (const ua of ['curl/8.5.0', 'python-requests/2.31.0', 'Claude-User/1.0', '']) {
      expect((await (await bearer(token, { ip, ua })).get('/api/token/expenses')).status(), JSON.stringify(ua)).toBe(200);
    }
    // wrong tokens from a script: 401, then 429 after 20 a minute, never an address block
    const wrong = await bearer('swa_' + 'A'.repeat(43), { ip, ua: 'curl/8.5.0' });
    const codes: number[] = [];
    for (let i = 0; i < 22; i++) codes.push((await wrong.get('/api/token/expenses')).status());
    expect(codes.slice(0, 20).every(c => c === 401)).toBe(true);
    expect(codes.slice(20)).toEqual([429, 429]);
    expect(await db.ip_blocks.findUnique({ where: { ip } })).toBeNull();
  });

  test('プロフィール画面でアクセスを選んで発行し、一覧に出て、取り消せる', async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: AUTH.sato, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
    try {
      const page = await ctx.newPage();
      await page.goto('/profile');
      await page.getByRole('tab', { name: 'APIトークン' }).click();
      await expect(page.getByRole('region', { name: 'APIトークン' })).toBeVisible();
      await page.getByRole('checkbox', { name: '経費申請' }).check();
      await page.getByRole('checkbox', { name: '出張申請' }).check();
      await page.getByLabel('名前').fill('画面から');
      await page.getByRole('button', { name: '発行する' }).click();
      await expect(page.getByText('二度と表示できません')).toBeVisible();
      const token = (await page.getByTestId('issued-token').textContent())!.trim();
      expect(token).toMatch(/^swa_[A-Za-z0-9_-]{43}$/);
      expect((await (await bearer(token)).get('/api/token/expenses')).status()).toBe(200);
      expect((await (await bearer(token)).get('/api/token/trips')).status()).toBe(200);

      // exact: the list row shows the bare prefix; the curl example below it also contains it
      await expect(page.getByText(token.slice(0, 12) + '…', { exact: true })).toBeVisible();
      // change the scopes later from the row: expenses -> trips only
      const row = page.locator('li', { hasText: '画面から' });
      await row.getByRole('button', { name: 'アクセスを変更' }).click();
      const editGroup = row.getByRole('group', { name: '画面からの許可するアクセス' });
      await expect(editGroup).toBeVisible();
      await editGroup.getByRole('checkbox', { name: '経費申請' }).uncheck();
      await row.getByRole('button', { name: '変更を保存' }).click();
      await expect(page.getByText('「画面から」の許可するアクセスを変更しました')).toBeVisible();
      await expect(row.getByText('経費申請', { exact: true })).toHaveCount(0);
      await expect(row.getByText('出張申請', { exact: true })).toBeVisible();
      expect((await (await bearer(token)).get('/api/token/expenses')).status()).toBe(403);
      expect((await (await bearer(token)).get('/api/token/trips')).status()).toBe(200);

      page.once('dialog', d => d.accept());
      await page.getByRole('button', { name: '取り消す' }).click();
      await expect(page.getByText('取り消し済み')).toBeVisible();
      expect((await (await bearer(token)).get('/api/token/trips')).status()).toBe(401);
    } finally {
      await ctx.close();
    }
  });
  test('プロフィールの i マークから、APIドキュメントに行ける。ログインしていないと見られない', async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: AUTH.sato, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
    try {
      const page = await ctx.newPage();
      await page.goto('/profile');
      await page.getByRole('tab', { name: 'APIトークン' }).click();
      await page.getByRole('link', { name: 'APIドキュメントを開く' }).click();
      await expect(page).toHaveURL(/\/profile\/api-docs$/);
      await expect(page.getByRole('heading', { name: 'APIドキュメント' })).toBeVisible();
      await expect(page.getByText('/api/token/expenses/:id/review')).toBeVisible();
      await expect(page.getByText('/api/token/trips/:id/review')).toBeVisible();
      // handed to an AI: a Markdown file with this site's address and no token
      const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Markdown で保存' }).click()]);
      expect(file.suggestedFilename()).toBe('api-docs.md');
      const md = fs.readFileSync((await file.path())!, 'utf8');
      expect(md).toContain(`ベースURL: ${BASE_URL}`);
      expect(md).toContain('### POST /api/token/expenses/:id/review');
      expect(md).toContain('### POST /api/token/trips/:id/review');
      expect(md).not.toMatch(/swa_[A-Za-z0-9_-]{10,}/);
      await page.getByRole('link', { name: '← プロフィールに戻る' }).click();
      await expect(page).toHaveURL(/\/profile\?tab=tokens$/);
      await expect(page.getByRole('tab', { name: 'APIトークン' })).toHaveAttribute('aria-selected', 'true');
    } finally {
      await ctx.close();
    }
    // no session: sent to the login page, nothing of the document in the answer
    const anon = await pwRequest.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': fakeIp() } });
    made.push(anon);
    const res = await anon.get('/profile/api-docs', { maxRedirects: 0 });
    expect([301, 302, 303, 307, 308]).toContain(res.status());
    expect(res.headers()['location']).toContain('/login');
    expect(await res.text()).not.toContain('APIドキュメント');
  });

  test.describe('アカウントを取り戻す操作で、トークンも取り消される', () => {
    /** guest, logged in just now from its own address (the saved login may have been ended by an earlier test) */
    async function guestToken() {
      await db.users.update({ where: { id: USERS.guest.id }, data: { locked_at: null } }); // an earlier test here locks guest in the database
      const ip = fakeIp();
      const c = await pwRequest.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': ip } });
      made.push(c);
      expect((await c.post('/api/auth/login', { data: { email: USERS.guest.email, password: PASSWORD } })).status()).toBe(200);
      const res = await c.post('/api/profile/api-tokens', { data: { scopes: ['expenses'], name: '取り戻し' } });
      expect(res.status()).toBe(201);
      const r = (await res.json()) as { token: string; item: { id: string } };
      expect((await (await bearer(r.token)).get('/api/token/expenses')).status()).toBe(200);
      return r;
    }

    test('管理者がロックすると 401。ロックを解いても 401 のまま', async ({ as }) => {
      const { token, item } = await guestToken();
      const admin = await as('admin');
      try {
        expect((await admin.post(`/api/admin/security/users/${USERS.guest.id}/lock`, { data: { locked: true } })).status()).toBe(200);
        expect((await (await bearer(token)).get('/api/token/expenses')).status()).toBe(401);
        expect((await db.api_tokens.findUniqueOrThrow({ where: { id: item.id } })).revoked_at).not.toBeNull();
        expect((await admin.post(`/api/admin/security/users/${USERS.guest.id}/lock`, { data: { locked: false } })).status()).toBe(200);
        expect((await (await bearer(token)).get('/api/token/expenses')).status()).toBe(401);
      } finally {
        await db.users.update({ where: { id: USERS.guest.id }, data: { locked_at: null } });
      }
    });

    test('管理者が全リセットすると 401', async ({ as }) => {
      const { token, item } = await guestToken();
      try {
        expect((await (await as('admin')).post(`/api/admin/security/users/${USERS.guest.id}/reset-all`)).status()).toBe(200);
        expect((await (await bearer(token)).get('/api/token/expenses')).status()).toBe(401);
        expect((await db.api_tokens.findUniqueOrThrow({ where: { id: item.id } })).revoked_at).not.toBeNull();
      } finally {
        // put the password back for the other specs (reset-all removed it)
        const { hashPassword } = await import('../src/lib/password');
        await db.users.update({ where: { id: USERS.guest.id }, data: { password_hash: await hashPassword(PASSWORD, { N: 1024 }) } });
        await db.password_reset_tokens.deleteMany({ where: { user_id: USERS.guest.id } }).catch(() => {});
      }
    });
  });
});
