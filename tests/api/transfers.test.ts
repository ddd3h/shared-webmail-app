import { describe, it, expect, vi, beforeEach } from 'vitest';

const store = new Map<string, string>();
vi.mock('@/lib/db', () => {
  const tx: any = {
    transfer_batches: { create: vi.fn(), updateMany: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
    payment_requests: { updateMany: vi.fn(), findMany: vi.fn() },
    payslips: { updateMany: vi.fn(), update: vi.fn(), findMany: vi.fn() },
    expense_claims: { updateMany: vi.fn(), findMany: vi.fn() },
  };
  return {
    prisma: {
      user_bank_accounts: { findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
      users: { findMany: vi.fn(), count: vi.fn() },
      payslips: { findMany: vi.fn(), updateMany: vi.fn() },
      payment_requests: { findMany: vi.fn(), updateMany: vi.fn() },
      expense_claims: { findMany: vi.fn() },
      transfer_batches: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), delete: vi.fn() },
      $transaction: vi.fn(async (fn: any) => fn(tx)),
      __tx: tx,
    },
  };
});
// adminActor() reads the role from the session; here the session follows whichever actor a test sets up
vi.mock('@/lib/auth', () => ({ getSession: vi.fn(async () => ({ userId: 'u1', role: (await (await import('@/lib/work-auth')).getActor('u1'))?.role })), requireAuth: vi.fn(), freshLoginRequired: vi.fn(() => null) }));
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn() }));
vi.mock('@/lib/crypto', () => ({ encrypt: vi.fn(async (s: string) => `enc:${s}`), decrypt: vi.fn(async (s: string) => s.replace(/^enc:/, '')) }));
vi.mock('@/lib/settings', () => ({
  getSetting: vi.fn(async (k: string) => store.get(k) ?? null),
  setSetting: vi.fn(async (k: string, v: string) => { store.set(k, v); }),
}));
vi.mock('@/lib/work-auth', () => ({
  getActor: vi.fn(), isAdmin: (a: any) => a.role === 'admin', isFinance: (a: any) => a.role === 'admin' || !!a.is_accounting,
}));
vi.mock('@/lib/work-notify', () => ({
  notifyBankAccountChanged: vi.fn(), notifyBankAccountVerified: vi.fn(), notifyPaymentPaid: vi.fn(), notifyPayslip: vi.fn(), notifyExpenseReimbursed: vi.fn(), notifyBatchConfirmed: vi.fn(),
}));
vi.mock('@/lib/expense-payslip', () => ({ settleClaimsOfPayslip: vi.fn(async () => ({ ids: ['c1'], date: '2026-10-31' })) }));

import { prisma } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { getActor } from '@/lib/work-auth';
import { notifyBankAccountChanged, notifyBankAccountVerified, notifyPayslip, notifyExpenseReimbursed, notifyBatchConfirmed } from '@/lib/work-notify';
import { GET as getMine, PUT as putMine } from '@/app/api/bank-accounts/me/route';
import { GET as listAccounts } from '@/app/api/bank-accounts/route';
import { POST as verify } from '@/app/api/bank-accounts/[userId]/verify/route';
import { GET as getSettings, PUT as putSettings } from '@/app/api/zengin/settings/route';
import { GET as listBatches, POST as createBatch } from '@/app/api/transfers/batches/route';
import { POST as markPaid } from '@/app/api/transfers/batches/[id]/mark-paid/route';
import { DELETE as cancelBatch, GET as getBatch } from '@/app/api/transfers/batches/[id]/route';
import { POST as previewBatch } from '@/app/api/transfers/batches/preview/route';
import { POST as rebuildBatches } from '@/app/api/transfers/batches/rebuild/route';
import { GET as download } from '@/app/api/transfers/batches/[id]/download/route';

const db = prisma as any;
const actor = (o: object = {}) => ({ id: 'u1', name: '経理', role: 'user', worker_type: 'employee', is_accounting: false, ...o });
const finance = () => actor({ is_accounting: true });
const admin = () => actor({ role: 'admin' });
const json = (b: object, method = 'POST') => new Request('http://x', { method, body: JSON.stringify(b) }) as any;
const ctx = (id = 'b1') => ({ params: Promise.resolve({ id }) });
const tomorrow = () => new Date(Date.now() + 9 * 3600_000 + 86400_000).toISOString().slice(0, 10);

const ACCOUNT = { bank_name: 'みずほ銀行', bank_code: '0001', branch_name: '新宿支店', branch_code: '234', account_type: 'ordinary', account_number: '1234567', account_holder: 'サトウ タロウ' };
const SETTINGS = { client_code: '1234567890', client_name: 'カ）サンプル', bank_code: '0001', bank_name: 'みずほ銀行', branch_code: '123', branch_name: '本店', account_type: 'ordinary', account_number: '7654321' };
const acctRow = (o: object = {}) => ({
  id: 'a1', user_id: 'u2', ...ACCOUNT, account_number_enc: 'enc:1234567', account_last4: '4567', verified_at: new Date(), updated_at: new Date('2026-10-01T00:00:00.000Z'), ...o,
});

beforeEach(() => {
  vi.resetAllMocks();
  store.clear();
  db.$transaction.mockImplementation(async (fn: any) => fn(db.__tx));
  (getActor as any).mockResolvedValue(finance());
});

describe('受取口座（本人）', () => {
  it('登録すると暗号化して保存し、確認は未済・監査ログと通知を出す', async () => {
    db.user_bank_accounts.findUnique.mockResolvedValue(null);
    db.user_bank_accounts.upsert.mockImplementation(async (a: any) => ({ ...a.create, id: 'a1', updated_at: new Date() }));
    const res = await putMine(json(ACCOUNT, 'PUT'));
    expect(res.status).toBe(200);
    const data = db.user_bank_accounts.upsert.mock.calls[0][0].create;
    expect(data.account_number_enc).toBe('enc:1234567');
    expect(data.account_last4).toBe('4567');
    expect(data.verified_at).toBeNull();
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ actionType: 'bank_account_change' }));
    expect(notifyBankAccountChanged).toHaveBeenCalledWith('u1');
  });

  it('同じ内容の保存では確認済を外さず、通知もしない', async () => {
    db.user_bank_accounts.findUnique.mockResolvedValue(acctRow({ user_id: 'u1' }));
    db.user_bank_accounts.upsert.mockImplementation(async (a: any) => ({ ...acctRow({ user_id: 'u1' }), ...a.update }));
    await putMine(json(ACCOUNT, 'PUT'));
    expect(db.user_bank_accounts.upsert.mock.calls[0][0].update).not.toHaveProperty('verified_at');
    expect(notifyBankAccountChanged).not.toHaveBeenCalled();
  });

  it('番号を変えると確認済が外れ、確認が外れたことを返す', async () => {
    db.user_bank_accounts.findUnique.mockResolvedValue(acctRow({ user_id: 'u1' }));
    db.user_bank_accounts.upsert.mockImplementation(async (a: any) => ({ ...acctRow({ user_id: 'u1' }), ...a.update }));
    const res = await putMine(json({ ...ACCOUNT, account_number: '7654321' }, 'PUT'));
    expect(db.user_bank_accounts.upsert.mock.calls[0][0].update).toMatchObject({ verified_at: null, verified_by_id: null });
    expect((await res.json()).verification_cleared).toBe(true);
  });

  const bad: [string, object][] = [
    ['銀行コード3桁', { bank_code: '001' }], ['支店コード4桁', { branch_code: '1234' }], ['番号3桁', { account_number: '123' }], ['番号8桁', { account_number: '12345678' }],
    ['番号に英字', { account_number: '12a4567' }], ['名義が漢字', { account_holder: '佐藤太郎' }], ['種目が不正', { account_type: 'x' }], ['銀行名が空', { bank_name: ' ' }],
  ];
  for (const [label, over] of bad) {
    it(`不正な入力は400: ${label}`, async () => {
      const res = await putMine(json({ ...ACCOUNT, ...over }, 'PUT'));
      expect(res.status).toBe(400);
      expect(db.user_bank_accounts.upsert).not.toHaveBeenCalled();
    });
  }

  it('銀行名・支店名は漢字のままでよい', async () => {
    db.user_bank_accounts.findUnique.mockResolvedValue(null);
    db.user_bank_accounts.upsert.mockImplementation(async (a: any) => ({ ...a.create, id: 'a1', updated_at: new Date() }));
    expect((await putMine(json(ACCOUNT, 'PUT'))).status).toBe(200);
  });

  it('GET: 本人には口座番号まで返す。未登録ならnull', async () => {
    db.user_bank_accounts.findUnique.mockResolvedValue(acctRow({ user_id: 'u1' }));
    expect((await (await getMine()).json()).account.account_number).toBe('1234567');
    db.user_bank_accounts.findUnique.mockResolvedValue(null);
    expect((await (await getMine()).json()).account).toBeNull();
  });
});

describe('受取口座の一覧・確認（経理担当）', () => {
  it('一般ユーザーは一覧を見られない', async () => {
    (getActor as any).mockResolvedValue(actor());
    expect((await listAccounts()).status).toBe(403);
  });
  it('経理担当は全員分を口座番号つきで見られる', async () => {
    db.users.findMany.mockResolvedValue([{ id: 'u2', name: '佐藤', worker_type: 'employee', bank_account: acctRow() }, { id: 'u3', name: '鈴木', worker_type: 'contractor', bank_account: null }]);
    const body = await (await listAccounts()).json();
    expect(body.items[0].account.account_number).toBe('1234567');
    expect(body.items[1].account).toBeNull();
  });
  const REV = '2026-10-01T00:00:00.000Z';
  const verifyCall = (userId = 'u2', body: object = { revision: REV }) => verify(json(body), { params: Promise.resolve({ userId }) });

  it('確認すると確認者・日時を記録し、本人に通知する。見た時点の revision を条件にする', async () => {
    db.user_bank_accounts.findUnique.mockResolvedValue(acctRow());
    db.user_bank_accounts.updateMany.mockResolvedValue({ count: 1 });
    expect((await verifyCall()).status).toBe(200);
    const call = db.user_bank_accounts.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({ user_id: 'u2', updated_at: new Date(REV) });
    expect(call.data).toMatchObject({ verified_by_id: 'u1' });
    expect(notifyBankAccountVerified).toHaveBeenCalledWith('u2');
  });
  it('見てから確認するまでに本人が変更していたら409で、確認済にならない（通知もしない）', async () => {
    db.user_bank_accounts.findUnique.mockResolvedValue(acctRow());
    db.user_bank_accounts.updateMany.mockResolvedValue({ count: 0 });
    const res = await verifyCall();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('changed');
    expect(notifyBankAccountVerified).not.toHaveBeenCalled();
  });
  it('revision がない・日付でないときは400/409', async () => {
    expect((await verifyCall('u2', {})).status).toBe(400);
    db.user_bank_accounts.findUnique.mockResolvedValue(acctRow());
    db.user_bank_accounts.updateMany.mockResolvedValue({ count: 0 });
    expect((await verifyCall('u2', { revision: 'x' })).status).toBe(409);
    expect(db.user_bank_accounts.updateMany.mock.calls[0][0].where.updated_at).toEqual(new Date(0));
  });
  it('一般ユーザーは確認できない', async () => {
    (getActor as any).mockResolvedValue(actor());
    expect((await verifyCall()).status).toBe(403);
  });
  it('他に確認できる人がいれば、自分の口座は自分で確認できない', async () => {
    db.user_bank_accounts.findUnique.mockResolvedValue(acctRow({ user_id: 'u1' }));
    db.users.count.mockResolvedValue(1);
    expect((await verifyCall('u1')).status).toBe(403);
    expect(db.user_bank_accounts.updateMany).not.toHaveBeenCalled();
  });
  it('確認できる人が自分しかいなければ、自分の口座も確認できる', async () => {
    db.user_bank_accounts.findUnique.mockResolvedValue(acctRow({ user_id: 'u1' }));
    db.users.count.mockResolvedValue(0);
    db.user_bank_accounts.updateMany.mockResolvedValue({ count: 1 });
    expect((await verifyCall('u1')).status).toBe(200);
  });
  it('口座がなければ404', async () => {
    db.user_bank_accounts.findUnique.mockResolvedValue(null);
    expect((await verifyCall('u9')).status).toBe(404);
  });
  it('一覧を開くと監査ログに残る', async () => {
    db.users.findMany.mockResolvedValue([]);
    await listAccounts();
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ actionType: 'bank_account_list_view' }));
  });
});

describe('全銀の設定', () => {
  it('管理者だけが保存でき、委託者コードと口座番号は暗号化される', async () => {
    (getActor as any).mockResolvedValue(finance());
    expect((await putSettings(json(SETTINGS, 'PUT'))).status).toBe(403);
    (getActor as any).mockResolvedValue(admin());
    expect((await putSettings(json(SETTINGS, 'PUT'))).status).toBe(200);
    expect(store.get('ZENGIN_CLIENT_CODE')).toBe('enc:1234567890');
    expect(store.get('ZENGIN_ACCOUNT_NUMBER')).toBe('enc:7654321');
    expect(store.get('ZENGIN_BANK_CODE')).toBe('0001');
  });
  it('口座番号は7桁にゼロ埋めされる', async () => {
    (getActor as any).mockResolvedValue(admin());
    await putSettings(json({ ...SETTINGS, account_number: '4321' }, 'PUT'));
    expect(store.get('ZENGIN_ACCOUNT_NUMBER')).toBe('enc:0004321');
  });
  it('経理担当には値を返さず、設定済みかどうかだけ', async () => {
    (getActor as any).mockResolvedValue(admin());
    await putSettings(json(SETTINGS, 'PUT'));
    (getActor as any).mockResolvedValue(finance());
    const body = await (await getSettings()).json();
    expect(body.configured).toBe(true);
    expect(body.settings.client_code).toBeUndefined();
    expect(body.settings.account_number).toBeUndefined();
  });
  it('一般ユーザーは見られない', async () => {
    (getActor as any).mockResolvedValue(actor());
    expect((await getSettings()).status).toBe(403);
  });
  for (const [label, over] of [['委託者コード9桁', { client_code: '123456789' }], ['委託者名が漢字', { client_name: '会社' }], ['銀行コード5桁', { bank_code: '00012' }], ['支店コード2桁', { branch_code: '12' }]] as [string, object][]) {
    it(`不正な設定は400: ${label}`, async () => {
      (getActor as any).mockResolvedValue(admin());
      expect((await putSettings(json({ ...SETTINGS, ...over }, 'PUT'))).status).toBe(400);
    });
  }
});

const configure = async () => {
  (getActor as any).mockResolvedValue(admin());
  await putSettings(json(SETTINGS, 'PUT'));
  (getActor as any).mockResolvedValue(finance());
};
const slip = (o: object = {}) => ({
  id: 's1', pay_month: '2026-10', title: '給与', status: 'planned', batch_id: null, user: { name: '佐藤', bank_account: acctRow() },
  items: [{ kind: 'earning', label: '基本給', amount: 300000, system_key: null }, { kind: 'deduction', label: '社保', amount: 45000, system_key: null }], ...o,
});

describe('全銀データの作成', () => {
  it('一般ユーザーは作れない', async () => {
    (getActor as any).mockResolvedValue(actor());
    expect((await createBatch(json({ kind: 'payroll', ids: ['s1'], transfer_date: tomorrow() }))).status).toBe(403);
    expect((await listBatches()).status).toBe(403);
  });

  it('設定が未完了なら422（zengin_settings）', async () => {
    const res = await createBatch(json({ kind: 'payroll', ids: ['s1'], transfer_date: tomorrow() }));
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe('zengin_settings');
  });

  it('給与: 実額（総支給−控除）で、120バイト×CRLFのファイルを保存し、明細にbatch_idを付ける', async () => {
    await configure();
    db.payslips.findMany.mockResolvedValue([slip()]);
    db.__tx.transfer_batches.create.mockImplementation(async (a: any) => ({ id: 'b1', ...a.data }));
    db.__tx.payslips.updateMany.mockResolvedValue({ count: 1 });
    const res = await createBatch(json({ kind: 'payroll', ids: ['s1'], transfer_date: tomorrow() }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ id: 'b1', count: 1, total: 255000 });
    const saved = db.__tx.transfer_batches.create.mock.calls[0][0].data;
    expect(saved).toMatchObject({ kind: 'payroll', category_code: '11', item_count: 1, total_amount: 255000, created_by_id: 'u1' });
    const bytes = Buffer.from(saved.content_b64, 'base64');
    expect(bytes.length).toBe(122 * 4); // header, data, trailer, end
    expect(bytes.toString('latin1').split('\r\n')[1].slice(80, 90)).toBe('0000255000');
    // only items that are still free are claimed (the guard against two people creating at once)
    expect(db.__tx.payslips.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['s1'] }, status: 'planned', batch_id: null }, data: { batch_id: 'b1' } });
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ actionType: 'transfer_batch_create' }));
  });

  it('1件でも問題があれば、全件の問題を返して何も作らない', async () => {
    await configure();
    db.payslips.findMany.mockResolvedValue([
      slip({ id: 's1' }),
      slip({ id: 's2', user: { name: '鈴木', bank_account: null } }),
      slip({ id: 's3', user: { name: '田中', bank_account: acctRow({ verified_at: null }) } }),
      slip({ id: 's4', status: 'paid' }),
      slip({ id: 's5', batch_id: 'old' }),
    ]);
    const res = await createBatch(json({ kind: 'payroll', ids: ['s1', 's2', 's3', 's4', 's5', 's6'], transfer_date: tomorrow() }));
    expect(res.status).toBe(422);
    const { problems } = await res.json();
    expect(problems.map((p: any) => p.id)).toEqual(['s2', 's3', 's4', 's5', 's6']);
    expect(problems[0].reason).toContain('登録されていません');
    expect(problems[1].reason).toContain('未確認');
    expect(problems[3].reason).toContain('二重振込');
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('force を付けると作成済みの明細も含められる', async () => {
    await configure();
    db.payslips.findMany.mockResolvedValue([slip({ batch_id: 'old' })]);
    db.__tx.transfer_batches.create.mockImplementation(async (a: any) => ({ id: 'b2', ...a.data }));
    db.__tx.payslips.updateMany.mockResolvedValue({ count: 1 });
    expect((await createBatch(json({ kind: 'payroll', ids: ['s1'], transfer_date: tomorrow(), force: true }))).status).toBe(201);
    expect(db.__tx.payslips.updateMany.mock.calls[0][0].where).toEqual({ id: { in: ['s1'] }, status: 'planned' });
  });

  describe('承認して確定したときの通知（オートフローの「振込の確定の通知」）', () => {
    const make = async (extra: object = {}) => {
      await configure();
      db.payslips.findMany.mockResolvedValue([slip()]);
      db.__tx.transfer_batches.create.mockImplementation(async (a: any) => ({ id: 'b9', ...a.data }));
      db.__tx.payslips.updateMany.mockResolvedValue({ count: 1 });
      return createBatch(json({ kind: 'monthly', items: [{ type: 'payslip', ids: ['s1'] }], transfer_date: tomorrow(), ...extra }));
    };
    it('初期設定（OFF）では、知らせない', async () => {
      expect((await make()).status).toBe(201);
      expect(notifyBatchConfirmed).not.toHaveBeenCalled();
    });
    it('ON なら、作ったファイルの id で知らせる', async () => {
      store.set('AUTOFLOW_CONFIG', JSON.stringify({ confirm: { enabled: true } }));
      expect((await make()).status).toBe(201);
      expect(notifyBatchConfirmed).toHaveBeenCalledWith('b9');
    });
    it('「作成済みも含める」で作り直したときは、送り直さない', async () => {
      store.set('AUTOFLOW_CONFIG', JSON.stringify({ confirm: { enabled: true } }));
      expect((await make({ force: true })).status).toBe(201);
      expect(notifyBatchConfirmed).not.toHaveBeenCalled();
    });
    it('月次まとめ以外（給与の振込・支払のタブ）で作ったファイルでは、知らせない', async () => {
      store.set('AUTOFLOW_CONFIG', JSON.stringify({ confirm: { enabled: true } }));
      await configure();
      db.payslips.findMany.mockResolvedValue([slip()]);
      db.__tx.transfer_batches.create.mockImplementation(async (a: any) => ({ id: 'b8', ...a.data }));
      db.__tx.payslips.updateMany.mockResolvedValue({ count: 1 });
      expect((await createBatch(json({ kind: 'payroll', ids: ['s1'], transfer_date: tomorrow() }))).status).toBe(201);
      expect(notifyBatchConfirmed).not.toHaveBeenCalled();
    });
    it('作れなかったとき（問題あり）は、知らせない', async () => {
      store.set('AUTOFLOW_CONFIG', JSON.stringify({ confirm: { enabled: true } }));
      await configure();
      db.payslips.findMany.mockResolvedValue([slip({ batch_id: 'old' })]);
      expect((await createBatch(json({ kind: 'monthly', items: [{ type: 'payslip', ids: ['s1'] }], transfer_date: tomorrow() }))).status).toBe(422);
      expect(notifyBatchConfirmed).not.toHaveBeenCalled();
    });
  });

  it('作る直前に他の人が同じ明細を取った（更新件数が足りない）ときは409で、何も残さない', async () => {
    await configure();
    db.payslips.findMany.mockResolvedValue([slip()]);
    db.__tx.transfer_batches.create.mockImplementation(async (a: any) => ({ id: 'b1', ...a.data }));
    db.__tx.payslips.updateMany.mockResolvedValue({ count: 0 });
    (logAudit as any).mockClear();
    const res = await createBatch(json({ kind: 'payroll', ids: ['s1'], transfer_date: tomorrow() }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('items_changed');
    expect(logAudit).not.toHaveBeenCalled();
  });

  it('同じIDは1件に数える', async () => {
    await configure();
    db.payslips.findMany.mockResolvedValue([slip()]);
    db.__tx.transfer_batches.create.mockImplementation(async (a: any) => ({ id: 'b1', ...a.data }));
    db.__tx.payslips.updateMany.mockResolvedValue({ count: 1 });
    expect((await (await createBatch(json({ kind: 'payroll', ids: ['s1', 's1'], transfer_date: tomorrow() }))).json()).count).toBe(1);
  });

  it('振込指定日が過去・不正なら400', async () => {
    for (const d of ['2020-01-01', '2026-02-30', 'x', '']) {
      expect((await createBatch(json({ kind: 'payroll', ids: ['s1'], transfer_date: d }))).status, d).toBe(400);
    }
  });

  it('賞与は種別12、給与の画面から総合(21)は選べるが支払は常に21', async () => {
    await configure();
    db.payslips.findMany.mockResolvedValue([slip()]);
    db.__tx.transfer_batches.create.mockImplementation(async (a: any) => ({ id: 'b1', ...a.data }));
    db.__tx.payslips.updateMany.mockResolvedValue({ count: 1 });
    db.__tx.payment_requests.updateMany.mockResolvedValue({ count: 1 });
    await createBatch(json({ kind: 'payroll', ids: ['s1'], category: '12', transfer_date: tomorrow() }));
    expect(db.__tx.transfer_batches.create.mock.calls[0][0].data.category_code).toBe('12');
    db.payment_requests.findMany.mockResolvedValue([{
      id: 'p1', title: '外注費', status: 'approved', batch_id: null, amount: 110000, deduction_amount: 0, fee: 0, fee_bearer: 'us',
      vendor: { name: 'A社', verified_at: new Date(), bank_code: '0001', bank_name: 'みずほ銀行', branch_code: '123', branch_name: '新宿支店', account_type: 'ordinary', account_number_enc: 'enc:3141592', account_holder: 'カ）エー' },
    }]);
    db.__tx.transfer_batches.create.mockClear();
    db.__tx.transfer_batches.create.mockImplementation(async (a: any) => ({ id: 'b3', ...a.data }));
    const res = await createBatch(json({ kind: 'payment', ids: ['p1'], category: '11', transfer_date: tomorrow() }));
    expect(res.status).toBe(201);
    expect(db.__tx.transfer_batches.create.mock.calls[0][0].data.category_code).toBe('21');
    expect(db.__tx.payment_requests.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['p1'] }, status: 'approved', batch_id: null }, data: { batch_id: 'b3' } });
  });

  it('支払: 口座未確認・未承認・名義が使えない文字の申請を問題として返す', async () => {
    await configure();
    const vendor = (o: object = {}) => ({ name: 'A社', verified_at: new Date(), bank_code: '0001', bank_name: 'x', branch_code: '123', branch_name: 'y', account_type: 'ordinary', account_number_enc: 'enc:3141592', account_holder: 'カ）エー', ...o });
    const r = (id: string, o: object = {}, v: object = {}) => ({ id, title: 't', status: 'approved', batch_id: null, amount: 1000, deduction_amount: 0, fee: 0, fee_bearer: 'us', vendor: vendor(v), ...o });
    db.payment_requests.findMany.mockResolvedValue([r('p1', {}, { verified_at: null }), r('p2', { status: 'pending' }), r('p3', {}, { account_holder: '株式会社' }), r('p4', { amount: 0 })]);
    const res = await createBatch(json({ kind: 'payment', ids: ['p1', 'p2', 'p3', 'p4'], transfer_date: tomorrow() }));
    expect(res.status).toBe(422);
    expect((await res.json()).problems.map((p: any) => p.id)).toEqual(['p1', 'p2', 'p3', 'p4']);
  });
});

describe('ダウンロード・記録・取り消し', () => {
  const batch = (o: object = {}) => ({ id: 'b1', kind: 'payroll', file_name: 'f.txt', content_b64: Buffer.from('abc').toString('base64'), item_count: 1, total_amount: 255000, paid_at: null, ...o });

  it('ダウンロードは保存したバイト列そのもの。一般ユーザーは403。ログが残る', async () => {
    db.transfer_batches.findUnique.mockResolvedValue(batch());
    const res = await download(new Request('http://x') as any, ctx());
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('abc');
    expect(res.headers.get('content-disposition')).toContain('f.txt');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ actionType: 'transfer_batch_download' }));
    // the first download is kept on the file (a warning before making it again)
    expect(db.transfer_batches.updateMany).toHaveBeenCalledWith({ where: { id: 'b1', downloaded_at: null }, data: { downloaded_at: expect.any(Date) } });
    (getActor as any).mockResolvedValue(actor());
    expect((await download(new Request('http://x') as any, ctx())).status).toBe(403);
  });

  it('給与の記録: 明細を支払済にし、合算した経費も精算して通知する（すべて1つのトランザクション内）', async () => {
    db.transfer_batches.findUnique.mockResolvedValue(batch());
    db.__tx.transfer_batches.updateMany.mockResolvedValue({ count: 1 });
    db.__tx.payslips.findMany.mockResolvedValue([{ id: 's1' }]);
    db.__tx.payslips.update.mockResolvedValue({ id: 's1', pay_date: null });
    const res = await markPaid(json({ paid_date: '2026-10-31' }), ctx());
    expect(res.status).toBe(200);
    expect((await res.json()).paid).toBe(1);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.__tx.payslips.update.mock.calls[0][0].data.status).toBe('paid');
    expect(notifyPayslip).toHaveBeenCalledWith('s1', 'paid');
    expect(notifyExpenseReimbursed).toHaveBeenCalledWith(['c1'], '2026-10-31', '給与明細に合算');
  });

  it('途中で失敗したら、バッチを記録済みにしたまま残さずエラーを返す（再実行できる）', async () => {
    db.transfer_batches.findUnique.mockResolvedValue(batch());
    db.$transaction.mockRejectedValue(new Error('db down'));
    await expect(markPaid(json({}), ctx())).rejects.toThrow('db down');
    expect(notifyPayslip).not.toHaveBeenCalled();
    expect(logAudit).not.toHaveBeenCalled();
  });

  it('支払の記録: 申請を振込済にする', async () => {
    db.transfer_batches.findUnique.mockResolvedValue(batch({ kind: 'payment' }));
    db.__tx.transfer_batches.updateMany.mockResolvedValue({ count: 1 });
    db.__tx.payment_requests.findMany.mockResolvedValue([{ id: 'p1' }, { id: 'p2' }]);
    const res = await markPaid(json({}), ctx());
    expect((await res.json()).paid).toBe(2);
    expect(db.__tx.payment_requests.updateMany.mock.calls[0][0].data.status).toBe('paid');
  });

  it('すでに記録済み・同時の2回目は409で何もしない', async () => {
    db.transfer_batches.findUnique.mockResolvedValue(batch({ paid_at: new Date() }));
    expect((await markPaid(json({}), ctx())).status).toBe(409);
    db.transfer_batches.findUnique.mockResolvedValue(batch());
    db.__tx.transfer_batches.updateMany.mockResolvedValue({ count: 0 }); // somebody else claimed it first
    expect((await markPaid(json({}), ctx())).status).toBe(409);
    expect(db.__tx.payslips.findMany).not.toHaveBeenCalled();
  });

  it('不正な日付は400、存在しない・一般ユーザーは404/403', async () => {
    expect((await markPaid(json({ paid_date: '2026-13-40' }), ctx())).status).toBe(400);
    db.transfer_batches.findUnique.mockResolvedValue(null);
    expect((await markPaid(json({}), ctx())).status).toBe(404);
    (getActor as any).mockResolvedValue(actor());
    expect((await markPaid(json({}), ctx())).status).toBe(403);
  });

  it('取り消し: 未記録なら削除、記録済みなら409、一般ユーザーは403', async () => {
    db.transfer_batches.findUnique.mockResolvedValue(batch());
    expect((await cancelBatch(json({}, 'DELETE'), ctx())).status).toBe(200);
    expect(db.transfer_batches.delete).toHaveBeenCalledWith({ where: { id: 'b1' } });
    db.transfer_batches.findUnique.mockResolvedValue(batch({ paid_at: new Date() }));
    expect((await cancelBatch(json({}, 'DELETE'), ctx())).status).toBe(409);
    (getActor as any).mockResolvedValue(actor());
    expect((await cancelBatch(json({}, 'DELETE'), ctx())).status).toBe(403);
  });
});

// ---- 同じ口座への振込の合算 ----
const SUZUKI = acctRow({ user_id: 'u3', account_number_enc: 'enc:7654321', account_holder: 'スズキ ハナコ' });
const claim = (id: string, amount: number, o: object = {}) => ({
  id, user_id: 'u2', amount, status: 'approved', payment_method: 'personal', payslip_id: null, batch_id: null, user: { name: '佐藤', bank_account: acctRow() }, ...o,
});
const dataRecords = (content_b64: string) => Buffer.from(content_b64, 'base64').toString('latin1').split('\r\n').filter(r => r.startsWith('2'));
const MONTHLY = { kind: 'monthly', items: [{ type: 'payslip', ids: ['s1', 's2'] }, { type: 'expense', ids: ['c1', 'c2'] }] };
const monthlyData = () => {
  db.payslips.findMany.mockResolvedValue([slip({ id: 's1' }), slip({ id: 's2', title: '業務委託費', user: { name: '鈴木', bank_account: SUZUKI } })]);
  db.expense_claims.findMany.mockResolvedValue([claim('c1', 5000), claim('c2', 7000)]);
  db.__tx.transfer_batches.create.mockImplementation(async (a: any) => ({ id: 'b5', ...a.data }));
  db.__tx.payslips.updateMany.mockResolvedValue({ count: 2 });
  db.__tx.expense_claims.updateMany.mockResolvedValue({ count: 2 });
};

describe('同じ口座への振込の合算（作成時に選ぶ）', () => {
  it('合算すると、佐藤の給与と経費の立替金が1件の振込になり、内訳と元の件数を保存する', async () => {
    await configure();
    monthlyData();
    const res = await createBatch(json({ ...MONTHLY, merge: true, transfer_date: tomorrow() }));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ count: 2, source_count: 3, total: 255000 * 2 + 12000 });
    const saved = db.__tx.transfer_batches.create.mock.calls[0][0].data;
    expect(saved).toMatchObject({ item_count: 2, source_count: 3, total_amount: 522000 });
    const records = dataRecords(saved.content_b64);
    expect(records).toHaveLength(2);
    expect(records[0].slice(80, 90)).toBe('0000267000'); // 255,000 + 5,000 + 7,000
    expect(records[1].slice(80, 90)).toBe('0000255000');
    expect(saved.summary[0]).toEqual({
      who: '佐藤', bank: 'みずほ銀行 新宿支店', last4: '4567', amount: 267000,
      items: [{ what: '2026-10 給与', amount: 255000 }, { what: '経費の立替金（2件）', amount: 12000 }],
    });
    // the items are still claimed one by one, so 振込済 and 取り消し work as before
    expect(db.__tx.payslips.updateMany.mock.calls[0][0].where.id).toEqual({ in: ['s1', 's2'] });
    expect(db.__tx.expense_claims.updateMany.mock.calls[0][0].where.id).toEqual({ in: ['c1', 'c2'] });
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ actionType: 'transfer_batch_create', metadata: expect.objectContaining({ merge: true, count: 2, source_count: 3 }) }));
  });

  it('合算しないと、今までどおり1件ずつ（内訳は1件ずつ保存）', async () => {
    await configure();
    monthlyData();
    const res = await createBatch(json({ ...MONTHLY, merge: false, transfer_date: tomorrow() }));
    expect(await res.json()).toMatchObject({ count: 3, source_count: 3 });
    const saved = db.__tx.transfer_batches.create.mock.calls[0][0].data;
    expect(dataRecords(saved.content_b64)).toHaveLength(3);
    expect(saved.summary).toHaveLength(3);
  });

  it('merge を省くと合算しない（API の今までの動き）', async () => {
    await configure();
    monthlyData();
    expect((await (await createBatch(json({ ...MONTHLY, transfer_date: tomorrow() }))).json()).count).toBe(3);
  });

  it('給与の振込のタブでも、同じ人の明細2枚を1件にまとめる', async () => {
    await configure();
    db.payslips.findMany.mockResolvedValue([slip({ id: 's1' }), slip({ id: 's2', title: '賞与' })]);
    db.__tx.transfer_batches.create.mockImplementation(async (a: any) => ({ id: 'b6', ...a.data }));
    db.__tx.payslips.updateMany.mockResolvedValue({ count: 2 });
    const res = await createBatch(json({ kind: 'payroll', ids: ['s1', 's2'], merge: true, transfer_date: tomorrow() }));
    expect(await res.json()).toMatchObject({ count: 1, source_count: 2, total: 510000 });
  });
});

describe('取引先が手数料を負担する振込申請は合算しない', () => {
  it('同じ取引先への申請3件のうち、先方負担の手数料を引く1件は別の振込のまま。残りの2件だけを合算する', async () => {
    await configure();
    const vendor = { name: 'A社', verified_at: new Date(), bank_code: '0001', bank_name: 'みずほ銀行', branch_code: '123', branch_name: '新宿支店', account_type: 'ordinary', account_number_enc: 'enc:3141592', account_holder: 'カ）エー' };
    const req = (id: string, o: object = {}) => ({ id, title: id, status: 'approved', batch_id: null, amount: 110000, deduction_amount: 0, fee: 0, fee_bearer: 'us', vendor, ...o });
    // the fee is taken off each request that the vendor bears it for; merged, the bank would charge it once but two would be taken off
    db.payment_requests.findMany.mockResolvedValue([req('p1', { fee: 660, fee_bearer: 'vendor' }), req('p2'), req('p3')]);
    db.__tx.transfer_batches.create.mockImplementation(async (a: any) => ({ id: 'b4', ...a.data }));
    db.__tx.payment_requests.updateMany.mockResolvedValue({ count: 3 });
    const res = await createBatch(json({ kind: 'payment', ids: ['p1', 'p2', 'p3'], merge: true, transfer_date: tomorrow() }));
    expect(await res.json()).toMatchObject({ count: 2, source_count: 3, total: 109340 + 220000 });
    const amounts = dataRecords(db.__tx.transfer_batches.create.mock.calls[0][0].data.content_b64).map(r => Number(r.slice(80, 90)));
    expect(amounts).toEqual([109340, 220000]);
  });
});

describe('作成前の確認（POST /api/transfers/batches/preview）', () => {
  it('振込ごとの金額と内訳を返す。口座番号は返さず、ファイルも作らない', async () => {
    monthlyData();
    const res = await previewBatch(json({ ...MONTHLY, merge: true }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ count: 2, source_count: 3, total: 522000 });
    expect(body.transfers[0]).toMatchObject({ who: '佐藤', amount: 267000, last4: '4567' });
    expect(JSON.stringify(body)).not.toContain('1234567');
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('作れないものがあれば、問題を返す', async () => {
    db.payslips.findMany.mockResolvedValue([slip({ id: 's1', user: { name: '鈴木', bank_account: null } })]);
    const res = await previewBatch(json({ kind: 'payroll', ids: ['s1'], merge: true }));
    expect(res.status).toBe(200);
    expect((await res.json()).problems[0].reason).toContain('登録されていません');
  });

  it('一般ユーザーは403', async () => {
    (getActor as any).mockResolvedValue(actor());
    expect((await previewBatch(json({ ...MONTHLY, merge: true }))).status).toBe(403);
  });
});

describe('作成済みのデータを合算して作り直す（POST /api/transfers/batches/rebuild）', () => {
  const oldBatches = [
    { id: 'b1', kind: 'payroll', category_code: '11', transfer_date: new Date(`${tomorrow()}T00:00:00Z`), paid_at: null },
    { id: 'b2', kind: 'monthly', category_code: '21', transfer_date: new Date(`${tomorrow()}T00:00:00Z`), paid_at: null },
  ];
  const setup = (batches = oldBatches) => {
    db.transfer_batches.findMany.mockResolvedValue(batches);
    // first the ids in the old files, then the full rows
    db.payslips.findMany.mockImplementation(async (a: any) => (a.where.batch_id ? [{ id: 's1' }] : [slip({ id: 's1', batch_id: 'b1' })]));
    db.payment_requests.findMany.mockResolvedValue([]);
    db.expense_claims.findMany.mockImplementation(async (a: any) => (a.where.batch_id ? [{ id: 'c1' }, { id: 'c2' }] : [claim('c1', 5000, { batch_id: 'b2' }), claim('c2', 7000, { batch_id: 'b2' })]));
    db.__tx.transfer_batches.findMany.mockResolvedValue(batches.map(b => ({ id: b.id })));
    db.__tx.transfer_batches.create.mockImplementation(async (a: any) => ({ id: 'b7', ...a.data }));
    db.__tx.payslips.updateMany.mockResolvedValue({ count: 1 });
    db.__tx.expense_claims.updateMany.mockResolvedValue({ count: 2 });
    db.__tx.payment_requests.updateMany.mockResolvedValue({ count: 0 });
    db.__tx.transfer_batches.deleteMany.mockResolvedValue({ count: batches.length });
  };
  const body = (o: object = {}) => ({ batch_ids: ['b1', 'b2'], merge: true, transfer_date: tomorrow(), confirm_not_sent: true, ...o });

  it('2つのファイルを1つにまとめ、佐藤への振込を1件にする。明細と経費は新しいファイルに移り、古いファイルは消える', async () => {
    await configure();
    setup();
    const res = await rebuildBatches(json(body()));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ id: 'b7', count: 1, source_count: 2, total: 267000 });
    const saved = db.__tx.transfer_batches.create.mock.calls[0][0].data;
    // a file that mixes kinds is a 月次まとめ (総合振込)
    expect(saved).toMatchObject({ kind: 'monthly', category_code: '21', item_count: 1, source_count: 2, total_amount: 267000 });
    expect(db.__tx.payslips.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['s1'] }, batch_id: { in: ['b1', 'b2'] } }, data: { batch_id: 'b7' } });
    expect(db.__tx.expense_claims.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['c1', 'c2'] }, batch_id: { in: ['b1', 'b2'] } }, data: { batch_id: 'b7' } });
    expect(db.__tx.transfer_batches.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['b1', 'b2'] }, paid_at: null } });
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ actionType: 'transfer_batch_rebuild', targetId: 'b7', metadata: expect.objectContaining({ from: ['b1', 'b2'], merge: true }) }));
  });

  it('1つだけ選べば、そのファイルを合算版に作り直す。種類と種別はそのまま', async () => {
    await configure();
    setup([oldBatches[0]]);
    db.payslips.findMany.mockImplementation(async (a: any) => (a.where.batch_id ? [{ id: 's1' }, { id: 's2' }] : [slip({ id: 's1', batch_id: 'b1' }), slip({ id: 's2', title: '賞与', batch_id: 'b1' })]));
    db.expense_claims.findMany.mockResolvedValue([]);
    db.__tx.payslips.updateMany.mockResolvedValue({ count: 2 });
    const res = await rebuildBatches(json(body({ batch_ids: ['b1'] })));
    expect(res.status).toBe(201);
    expect(db.__tx.transfer_batches.create.mock.calls[0][0].data).toMatchObject({ kind: 'payroll', category_code: '11', item_count: 1, source_count: 2 });
  });

  it('振込済みのファイルは作り直せない（409）。何も変えない', async () => {
    await configure();
    setup([{ ...oldBatches[0], paid_at: new Date() } as any, oldBatches[1]]);
    const res = await rebuildBatches(json(body()));
    expect(res.status).toBe(409);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('見つからないファイルがあれば404', async () => {
    await configure();
    setup([oldBatches[0]]);
    expect((await rebuildBatches(json(body()))).status).toBe(404);
  });

  it('「銀行にまだ送っていない」の確認がなければ400', async () => {
    await configure();
    setup();
    expect((await rebuildBatches(json(body({ confirm_not_sent: false })))).status).toBe(400);
    expect((await rebuildBatches(json({ batch_ids: ['b1'], merge: true, transfer_date: tomorrow() }))).status).toBe(400);
  });

  it('作り直す途中で、誰かが振込済にした（消せた件数が足りない）なら409で、何も残さない', async () => {
    await configure();
    setup();
    db.__tx.transfer_batches.deleteMany.mockResolvedValue({ count: 1 });
    expect((await rebuildBatches(json(body()))).status).toBe(409);
  });

  it('口座が未確認になった人がいれば、問題を返して作り直さない', async () => {
    await configure();
    setup();
    db.payslips.findMany.mockImplementation(async (a: any) => (a.where.batch_id ? [{ id: 's1' }] : [slip({ id: 's1', batch_id: 'b1', user: { name: '佐藤', bank_account: acctRow({ verified_at: null }) } })]));
    const res = await rebuildBatches(json(body()));
    expect(res.status).toBe(422);
    expect((await res.json()).problems[0].reason).toContain('未確認');
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('一般ユーザーは403', async () => {
    (getActor as any).mockResolvedValue(actor());
    expect((await rebuildBatches(json(body()))).status).toBe(403);
  });
});

describe('作成履歴の内訳（GET /api/transfers/batches/:id）', () => {
  it('保存した内訳を返す。ファイルの中身は返さない', async () => {
    const summary = [{ who: '佐藤', bank: 'みずほ銀行 新宿支店', last4: '4567', amount: 267000, items: [] }];
    db.transfer_batches.findUnique.mockResolvedValue({ id: 'b1', item_count: 1, source_count: 2, total_amount: 267000, summary, content_b64: 'secret' });
    const res = await getBatch(new Request('http://x') as any, ctx());
    expect(res.status).toBe(200);
    const b = await res.json();
    expect(b).toMatchObject({ id: 'b1', count: 1, source_count: 2, summary });
    expect(JSON.stringify(b)).not.toContain('secret');
  });
  it('一般ユーザーは403', async () => {
    (getActor as any).mockResolvedValue(actor());
    expect((await getBatch(new Request('http://x') as any, ctx())).status).toBe(403);
  });
});
