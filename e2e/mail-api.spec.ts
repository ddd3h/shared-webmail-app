import { request as pwRequest, type APIRequestContext } from '@playwright/test';
import { test, expect } from './fixtures';
import { AUTH, BASE_URL, ENCRYPTION_KEY_HEX, MAILBOX_ID, USERS } from './helpers/constants';
import { deleteAccountsWithPrefix, newAccount } from './helpers/accounts';
import { db } from './helpers/db';
import { partOf, startSmtp } from './helpers/smtp-mock';
import { fakeIp } from './helpers/ui';
import { generateToken } from '../src/lib/api-token';
import { encrypt } from '../src/lib/crypto';

// メールのAPI（docs/36）: トークンの持ち主が画面で見られるメールだけを読め、下書きと送信は別々に許可する。署名は、本人のものをアプリが付ける。
test.describe.configure({ mode: 'serial' });

const SIG = '----------\n株式会社サンプル 営業部\n佐藤 花子\nTEL: 03-1234-5678\n----------';
let smtp: Awaited<ReturnType<typeof startSmtp>>;
let me: { id: string; email: string };
let other: { id: string };
let mine: string; // my own mailbox
let theirs: string;
const made: APIRequestContext[] = [];

async function tokenOf(userId: string, scopes: string[]) {
  const g = generateToken();
  const row = await db.api_tokens.create({ data: { user_id: userId, scopes, name: 'メールの試験', token_hash: g.hash, prefix: g.prefix, allowed_ips: [] } });
  const api = await pwRequest.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { authorization: `Bearer ${g.token}`, 'x-forwarded-for': fakeIp() } });
  made.push(api);
  return { api, id: row.id };
}

async function box(owner: string | null, name: string, email: string) {
  const b = await db.mailboxes.create({ data: { type: owner ? 'personal' : 'team', display_name: name, sender_name: name, email_address: email, owner_user_id: owner } });
  await credentials(b.id);
  return b.id;
}
async function credentials(mailbox_id: string) {
  process.env.ENCRYPTION_KEY_HEX = ENCRYPTION_KEY_HEX; // (read when it is used: the same key as the server's)
  const encrypted_password = await encrypt('mock');
  await db.mailbox_credentials.create({ data: { mailbox_id, username: 'mock', encrypted_password, encryption_key_version: 'v1', imap_host: '127.0.0.1', imap_port: 9, imap_secure: false, smtp_host: '127.0.0.1', smtp_port: smtp.port, smtp_secure: false } });
}

let n = 0;
async function mail(mailbox_id: string, subject: string, o: { text?: string | null; html?: string; cc?: string; spam?: boolean; from?: string } = {}) {
  const at = new Date(Date.now() - 60_000 + n++ * 1000); // the later one is the newer one
  const t = await db.threads.create({ data: { mailbox_id, subject, normalized_subject: subject, last_message_at: at, last_received_at: at, unread_count: 1, status: 'open', is_spam: !!o.spam } });
  await db.messages.create({ data: { thread_id: t.id, mailbox_id, external_message_id: `<api-${n}-${t.id}@x.test>`, direction: 'incoming', from_name: '田中 <様>', from_email: o.from ?? 'tanaka@x.test', to_raw: 'me@e2e.test', cc_raw: o.cc ?? null, subject, text_body: o.text === undefined ? `${subject}の本文` : o.text, html_body: o.html ?? null, sent_at: at, received_at: at } });
  return t.id;
}
const clean = async () => {
  await db.drafts.deleteMany({}); await db.message_sends.deleteMany({}); await db.thread_reads.deleteMany({});
  await db.attachments.deleteMany({}); await db.messages.deleteMany({}); await db.threads.deleteMany({});
};

test.beforeAll(async () => {
  smtp = await startSmtp();
  await clean();
  me = await newAccount('mapi'); other = await newAccount('mapi');
  await db.users.update({ where: { id: me.id }, data: { signature: SIG } });
  mine = await box(me.id, '佐藤 花子', 'hanako@e2e.test'); theirs = await box(other.id, '別の人', 'other@e2e.test');
  await credentials(MAILBOX_ID);
});
test.beforeEach(async () => { await clean(); smtp.mails.length = 0; smtp.state.refuse = false; });
test.afterEach(async () => { await Promise.all(made.splice(0).map(c => c.dispose())); });
test.afterAll(async () => {
  await clean();
  await db.mailbox_credentials.deleteMany({ where: { mailbox_id: { in: [mine, theirs, MAILBOX_ID] } } });
  await db.mailbox_permissions.deleteMany({ where: { user_id: me.id } });
  await db.mailbox_sync_states.deleteMany({ where: { mailbox_id: { in: [mine, theirs, MAILBOX_ID] } } }); // (the server's own sync noticed the new mailboxes)
  await db.mailboxes.deleteMany({ where: { id: { in: [mine, theirs] } } });
  await db.api_tokens.deleteMany({});
  await deleteAccountsWithPrefix('mapi');
  await smtp.stop();
});

test('閲覧と送信は、別々の許可。許可していない方は 403 で、何も起きない', async ({ as }) => {
  const id = await mail(mine, '許可の確認');
  const reader = (await tokenOf(me.id, ['mail'])).api;
  const sender = (await tokenOf(me.id, ['mail_send'])).api;
  const expenses = (await tokenOf(me.id, ['expenses'])).api;
  for (const [c, path, data] of [
    [reader, '/api/token/mail_send', { to: ['a@x.test'], subject: 'x', body: 'x' }], [reader, `/api/token/mail_send/${id}/reply`, { body: 'x' }],
    [sender, '/api/token/mail/drafts', { subject: 'x', body: 'x' }], [expenses, `/api/token/mail/${id}/read`, {}],
  ] as const) {
    const r = await c.post(path, { data });
    expect(r.status(), path).toBe(403);
    expect(await r.json()).toEqual({ error: 'scope_not_allowed' });
  }
  for (const c of [sender, expenses]) expect((await c.get('/api/token/mail')).status()).toBe(403);
  expect((await reader.get('/api/token/mail')).status()).toBe(200);
  expect((await (await as('sato')).get('/api/token/mail')).status()).toBe(401); // a browser's login is not a token
  expect(smtp.mails).toHaveLength(0);
  expect(await db.drafts.count()).toBe(0);
});

test('未読の一覧: 個人と共有の両方。迷惑メールと、ほかの人のメールは出ない。読んでも既読にならず、既読にすると消える', async () => {
  await db.mailbox_permissions.create({ data: { mailbox_id: MAILBOX_ID, user_id: me.id, can_view: true, can_reply: false, can_assign: false } });
  const own = await mail(mine, '個人あて', { text: null, html: '<style>p{}</style><p>1行目<br>2行目</p><p>A &amp; B</p>' });
  const team = await mail(MAILBOX_ID, '共有あて');
  const junk = await mail(mine, '迷惑', { spam: true });
  const foreign = await mail(theirs, 'ほかの人あて');
  const m = await db.messages.findFirstOrThrow({ where: { thread_id: own } });
  await db.attachments.create({ data: { message_id: m.id, filename: '見積書.pdf', content_type: 'application/pdf', size: 1234, storage_key: 'none' } });
  const { api, id: tokenId } = await tokenOf(me.id, ['mail']);

  const list = async (q = '?unread=1') => (await (await api.get(`/api/token/mail${q}`)).json());
  const first = await list();
  expect(first.items.map((i: any) => i.id)).toEqual([team, own]);
  expect(first.unread_counts).toEqual({ personal: 1, team: 1 });
  expect(first.items[1]).toMatchObject({ subject: '個人あて', unread: true, mailbox: { id: mine, type: 'personal' }, latest: { from: { email: 'tanaka@x.test' }, preview: '1行目 2行目 A & B' } });

  const res = await api.get(`/api/token/mail/${own}`);
  expect(res.headers()['cache-control']).toContain('no-store');
  const one = await res.json();
  expect(one).toMatchObject({ can_reply: true, unread: true, signature: SIG, reply_defaults: { to: ['tanaka@x.test'], cc: [] }, older_messages: 0 });
  expect(one.messages[0]).toMatchObject({ text: '1行目\n2行目\nA & B', truncated: false, attachments: [{ filename: '見積書.pdf', size: 1234, content_type: 'application/pdf' }] });
  expect((await list()).items).toHaveLength(2); // looking did not mark it

  for (const id of [own, team]) expect((await api.post(`/api/token/mail/${id}/read`)).status()).toBe(200);
  expect((await list()).items).toEqual([]);
  expect((await list('')).items).toHaveLength(2);
  expect((await db.threads.findUniqueOrThrow({ where: { id: own } })).unread_count).toBe(0);
  expect(JSON.parse((await db.audit_logs.findFirstOrThrow({ where: { action_type: 'mail_mark_read', target_id: own } })).metadata_json)).toEqual({ via: 'api_token', token_id: tokenId });

  expect((await api.get(`/api/token/mail/${team}`)).status()).toBe(200);
  for (const id of [foreign, 'nope']) {
    expect((await api.get(`/api/token/mail/${id}`)).status()).toBe(404);
    expect((await api.post(`/api/token/mail/${id}/read`)).status()).toBe(404);
    expect((await api.post('/api/token/mail/drafts', { data: { thread_id: id, body: '返信' } })).status()).toBe(404);
  }
  expect((await list(`?mailbox_id=${theirs}`)).items).toEqual([]);
  expect((await list('?q=迷惑')).items).toEqual([]);
  expect((await list(`?cursor=${foreign}`)).error).toBe('invalid_query');
  expect(junk).toBeTruthy();
});

test('検索とページ送り。知らない絞り込みは 400', async () => {
  for (let i = 0; i < 5; i++) await mail(mine, `連番 ${i}`);
  await mail(mine, '別件');
  const { api } = await tokenOf(me.id, ['mail']);
  const page = async (cursor?: string) => (await (await api.get('/api/token/mail', { params: { q: '連番', limit: 2, ...(cursor ? { cursor } : {}) } })).json());
  const seen: string[] = [];
  for (let cursor: string | undefined, i = 0; i < 5; i++) {
    const p = await page(cursor);
    seen.push(...p.items.map((x: any) => x.subject));
    if (!p.next_cursor) break;
    cursor = p.next_cursor;
  }
  expect(seen).toEqual(['連番 4', '連番 3', '連番 2', '連番 1', '連番 0']);
  const bad = await api.get('/api/token/mail?unred=1&limit=500');
  expect(bad.status()).toBe(400);
  expect((await bad.json()).fields.sort()).toEqual(['limit', 'unred']);
});

test('下書き: 本文だけを保存し、署名は入れない。送信はされず、ほかの人には見えない', async () => {
  const id = await mail(mine, '見積もりの件', { cc: '"山田, 太郎" <yamada@x.test>, hanako@e2e.test' });
  const { api, id: tokenId } = await tokenOf(me.id, ['mail']);
  const res = await api.post('/api/token/mail/drafts', { data: { thread_id: id, body: `承知しました。\n\nよろしくお願いいたします。\n\n${SIG}` } });
  expect(res.status()).toBe(201);
  const d = await res.json();
  expect(d).toMatchObject({ thread_id: id, to: ['tanaka@x.test'], cc: ['yamada@x.test'], body: '承知しました。\n\nよろしくお願いいたします。', signature: SIG, url: `${BASE_URL}/threads/${id}?draft=${d.id}` });
  expect(await db.drafts.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ user_id: me.id, mailbox_id: mine, is_shared: false, html_body: '<p>承知しました。</p><p>よろしくお願いいたします。</p>' });
  expect(JSON.parse((await db.audit_logs.findFirstOrThrow({ where: { action_type: 'mail_draft_create', target_id: d.id } })).metadata_json)).toMatchObject({ via: 'api_token', token_id: tokenId });

  const fresh = await api.post('/api/token/mail/drafts', { data: { subject: '新しい件', body: '本文' } }); // one mailbox to write from: it need not be named
  expect((await fresh.json())).toMatchObject({ thread_id: null, to: [], url: `${BASE_URL}/threads?tab=drafts` });

  const mixed = await api.post('/api/token/mail/drafts', { data: { thread_id: id, body: '承知しました。\n\n佐藤 花子' } });
  expect(mixed.status()).toBe(400);
  expect(await mixed.json()).toEqual({ error: 'signature_in_body', signature: SIG });
  for (const extra of [{ html: '<b>x</b>' }, { attachments: [] }, { signature: '社長' }]) {
    const r = await api.post('/api/token/mail/drafts', { data: { thread_id: id, body: 'x', ...extra } });
    expect(await r.json()).toEqual({ error: 'invalid_body', fields: Object.keys(extra) });
  }
  expect(await db.drafts.count()).toBe(2);
  expect(smtp.mails).toHaveLength(0);
});

test('新規メール: 署名が1つだけ付いて届く。監査ログにトークン経由と残る', async () => {
  const { api, id: tokenId } = await tokenOf(me.id, ['mail_send']);
  const res = await api.post('/api/token/mail_send', { data: { to: ['a@x.test'], cc: ['b@x.test'], bcc: ['c@x.test'], subject: 'お見積もりの件', body: `田中様\n\n<b>お見積もり</b>をお送りします。\n\n${SIG}\n` } });
  expect(res.status()).toBe(201);
  const r = await res.json();
  const text = `田中様\n\n<b>お見積もり</b>をお送りします。\n\n${SIG}`;
  expect(r.sent).toMatchObject({ from: { name: '佐藤 花子', email: 'hanako@e2e.test' }, to: 'a@x.test', subject: 'お見積もりの件', text, signature: true, quoted: false });

  expect(smtp.mails).toHaveLength(1);
  expect(smtp.mails[0].to.sort()).toEqual(['a@x.test', 'b@x.test', 'c@x.test']);
  expect(smtp.mails[0].raw).not.toMatch(/c@x\.test/); // bcc is not told
  expect(partOf(smtp.mails[0].raw, 'text/plain').replace(/\r\n/g, '\n').trim()).toBe(text);
  const html = partOf(smtp.mails[0].raw, 'text/html');
  expect(html).toContain('&lt;b&gt;お見積もり&lt;/b&gt;');
  expect(html.split('株式会社サンプル')).toHaveLength(2);
  expect(JSON.parse((await db.audit_logs.findFirstOrThrow({ where: { action_type: 'compose_sent', target_id: r.thread_id } })).metadata_json)).toMatchObject({ via: 'api_token', token_id: tokenId });
  expect(await db.message_sends.findFirstOrThrow({ where: { message_id: r.message_id } })).toMatchObject({ status: 'success', sent_by_user_id: me.id });
});

test('返信: 本文、署名、引用の順。署名なしも選べる。署名の一部が混ざっていれば送らない', async () => {
  const id = await mail(mine, '納期の件', { cc: 'yamada@x.test' });
  const { api } = await tokenOf(me.id, ['mail_send']);
  const refused = await api.post(`/api/token/mail_send/${id}/reply`, { data: { body: '承知しました。\n\n株式会社サンプル 営業部\n佐藤 花子' } });
  expect(refused.status()).toBe(400);
  expect((await refused.json()).error).toBe('signature_in_body');
  expect(smtp.mails).toHaveLength(0);

  const r = await (await api.post(`/api/token/mail_send/${id}/reply`, { data: { body: '承知しました。' } })).json();
  expect(r.sent).toMatchObject({ to: 'tanaka@x.test', cc: 'yamada@x.test', subject: 'Re: 納期の件', signature: true, quoted: true });
  const raw = smtp.mails[0].raw;
  const orig = await db.messages.findFirstOrThrow({ where: { thread_id: id, direction: 'incoming' } });
  expect(raw).toContain(`In-Reply-To: ${orig.external_message_id}`);
  const html = partOf(raw, 'text/html');
  const at = ['承知しました。', '株式会社サンプル', '田中 &lt;様&gt;:', '納期の件の本文'].map(s => html.indexOf(s));
  expect(at.every(i => i >= 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);

  const plain = await (await api.post(`/api/token/mail_send/${id}/reply`, { data: { body: '追伸です。', cc: [], signature: false } })).json();
  expect(plain.sent).toMatchObject({ cc: null, text: '追伸です。', signature: false });
  expect(partOf(smtp.mails[1].raw, 'text/html')).not.toContain('株式会社サンプル');
  expect((await db.threads.findUniqueOrThrow({ where: { id } })).last_replied_by_user_id).toBe(me.id);
});

test('返信できないメールボックスからは送れない。送信元が複数あれば、選ばせる', async () => {
  const viewer = await tokenOf(USERS.tanaka.id, ['mail', 'mail_send']); // may look at the shared mailbox only
  const id = await mail(MAILBOX_ID, '共有の件');
  expect((await (await viewer.api.get(`/api/token/mail/${id}`)).json())).toMatchObject({ can_reply: false, reply_defaults: null });
  for (const [path, data] of [
    [`/api/token/mail_send/${id}/reply`, { body: 'x' }], ['/api/token/mail_send', { mailbox_id: MAILBOX_ID, to: ['a@x.test'], subject: 'x', body: 'x' }],
    ['/api/token/mail/drafts', { thread_id: id, body: 'x' }], ['/api/token/mail/drafts', { mailbox_id: theirs, subject: 'x', body: 'x' }],
  ] as const) expect((await viewer.api.post(path, { data })).status(), path).toBe(403);

  await db.mailbox_permissions.updateMany({ where: { mailbox_id: MAILBOX_ID, user_id: me.id }, data: { can_reply: true } });
  const { api } = await tokenOf(me.id, ['mail', 'mail_send']);
  const which = await api.post('/api/token/mail_send', { data: { to: ['a@x.test'], subject: 'どこから', body: 'x' } });
  expect(which.status()).toBe(400);
  const w = await which.json();
  expect(w.error).toBe('mailbox_required');
  expect(w.mailboxes.map((b: any) => b.id).sort()).toEqual([mine, MAILBOX_ID].sort());
  const boxes = await (await api.get('/api/token/mail/mailboxes')).json();
  expect(boxes.items.map((b: any) => [b.id, b.can_reply]).sort()).toEqual([[mine, true], [MAILBOX_ID, true]].sort());
  // from the shared address, still signed by the person
  const r = await (await api.post('/api/token/mail_send', { data: { mailbox_id: MAILBOX_ID, to: ['a@x.test'], subject: 'どこから', body: 'x' } })).json();
  expect(r.sent).toMatchObject({ from: { email: 'sales@e2e.test' }, text: `x\n\n${SIG}` });
  await db.mailbox_permissions.deleteMany({ where: { user_id: me.id } });
  expect(smtp.mails).toHaveLength(1);
});

test('届かなかったら 502。もう一度送れる。届いた同じメールは、続けて送れない', async () => {
  const { api } = await tokenOf(me.id, ['mail_send']);
  const data = { to: ['gone@x.test'], subject: '二重の確認', body: '本文です。' };
  smtp.state.refuse = true;
  const failed = await api.post('/api/token/mail_send', { data });
  expect(failed.status()).toBe(502);
  expect(await failed.json()).toMatchObject({ error: 'send_failed', server_reply: expect.stringContaining('550') });
  smtp.state.refuse = false;
  const both = await Promise.all([api.post('/api/token/mail_send', { data }), api.post('/api/token/mail_send', { data })]);
  expect(both.map(r => r.status()).sort()).toEqual([201, 409]);
  expect((await (await api.post('/api/token/mail_send', { data })).json()).error).toBe('duplicate_send');
  expect(smtp.mails).toHaveLength(1);
  const bad = await api.post('/api/token/mail_send', { data: { ...data, to: ['a@x.test\r\nBcc: z@x.test'], subject: 'a\r\nBcc: z@x.test' } });
  expect((await bad.json()).fields.sort()).toEqual(['subject', 'to']);
});

test('1時間に30通まで。トークンを分けても合計で数える', async () => {
  const who = await newAccount('mapi');
  const b = await box(who.id, '上限', 'limit@e2e.test');
  try {
    const [a, c] = [(await tokenOf(who.id, ['mail_send'])).api, (await tokenOf(who.id, ['mail_send'])).api];
    for (let i = 0; i < 30; i++) expect((await (i % 2 ? a : c).post('/api/token/mail_send', { data: { to: ['a@x.test'], subject: `${i}通目`, body: 'x' } })).status(), `${i}`).toBe(201);
    const over = await a.post('/api/token/mail_send', { data: { to: ['a@x.test'], subject: '31通目', body: 'x' } });
    expect(over.status()).toBe(429);
    expect(await over.json()).toEqual({ error: 'send_limit' });
    expect(Number(over.headers()['retry-after'])).toBeGreaterThan(3000);
    expect(smtp.mails).toHaveLength(30);
  } finally {
    await clean();
    await db.mailbox_credentials.deleteMany({ where: { mailbox_id: b } });
    await db.mailbox_sync_states.deleteMany({ where: { mailbox_id: b } });
    await db.mailboxes.delete({ where: { id: b } });
  }
});

test.describe('画面', () => {
  test.use({ storageState: AUTH.sato });

  test('共有メールの下書きを開くと、本文・宛先が入り、署名が付く。Cc は指定どおり空。同僚の下書き一覧には出ない', async ({ page, as }) => {
    const before = (await db.users.findUniqueOrThrow({ where: { id: USERS.sato.id } })).signature;
    await db.users.update({ where: { id: USERS.sato.id }, data: { signature: SIG } });
    try {
      const id = await mail(MAILBOX_ID, '共有の返信', { cc: 'yamada@x.test' });
      const { api } = await tokenOf(USERS.sato.id, ['mail']);
      const d = await (await api.post('/api/token/mail/drafts', { data: { thread_id: id, body: 'AIの下書きです。\n\n2段落目です。', cc: [] } })).json();
      const listed = async (r: 'sato' | 'admin') => (await (await (await as(r)).get('/api/drafts')).json()).drafts.map((x: any) => x.id);
      expect(await listed('sato')).toContain(d.id);
      expect(await listed('admin')).not.toContain(d.id);

      await page.goto(new URL(d.url).pathname + new URL(d.url).search);
      const editor = page.locator('.ProseMirror');
      await expect(editor).toContainText('AIの下書きです。');
      await expect(editor).toContainText('2段落目です。');
      await expect(editor).not.toContainText('株式会社サンプル');
      await expect(page.getByText('TEL: 03-1234-5678')).toHaveCount(1);
      await expect(page.getByText('tanaka@x.test').filter({ visible: true }).first()).toBeVisible();
      await expect(page.getByText('yamada@x.test', { exact: true }).filter({ visible: true })).toHaveCount(0);
      await page.waitForTimeout(3500); // what was put in is saved once, not twice
      await page.reload();
      await page.goto(`/threads/${id}?draft=${d.id}`);
      await expect(editor).toContainText('2段落目です。');
      expect((await editor.innerText()).split('AIの下書きです。')).toHaveLength(2);
    } finally { await db.users.update({ where: { id: USERS.sato.id }, data: { signature: before } }); }
  });

  test('トークンの画面で、メールを選ぶと注意と署名が出る。送信の注意は、送信を選んだときだけ', async ({ page }) => {
    await page.goto('/profile?tab=tokens');
    const notice = page.getByTestId('mail-token-notice');
    await expect(page.getByRole('checkbox', { name: 'メールの閲覧と下書き' })).toBeVisible();
    await expect(notice).toHaveCount(0);
    await page.getByRole('checkbox', { name: 'メールの閲覧と下書き' }).check();
    await expect(notice).toContainText('AIのサービスに渡ります');
    await expect(notice).not.toContainText('確認なしでメールを送れます');
    await expect(notice).toContainText(USERS.sato.name);
    await page.getByRole('checkbox', { name: 'メールの送信' }).check();
    await expect(notice).toContainText('確認なしでメールを送れます');
    await expect(notice.getByRole('link', { name: '署名を直す' })).toHaveAttribute('href', '/profile?tab=mail#signature');
  });
});
