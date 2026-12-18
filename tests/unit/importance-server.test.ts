import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/db', () => ({
  prisma: {
    threads: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    messages: { findMany: vi.fn(), findFirst: vi.fn() },
    users: { findMany: vi.fn() },
    mailboxes: { findMany: vi.fn() },
    importance_senders: { findUnique: vi.fn(), upsert: vi.fn() },
  },
}));

import { prisma } from '@/lib/db';
import { scoreThreadImportance, setThreadsImportance, rememberSender } from '@/lib/importance-server';

const m = prisma as any;
let n = 0;

// A thread in a mailbox of its own each time: the module keeps each mailbox's recipients for a few minutes.
function thread(over: Record<string, unknown> = {}, message: Record<string, unknown> | null = {}) {
  const mailboxId = `mb${++n}`;
  return {
    id: `t${n}`,
    is_spam: false,
    importance_manual: false,
    mailbox: { id: mailboxId, email_address: 'sales@corp.example' },
    messages: message === null ? [] : [{ from_email: 'Tanaka@Client.example', subject: 'ご相談', to_raw: 'sales@corp.example', cc_raw: null, is_bulk: false, ...message }],
    ...over,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  m.users.findMany.mockResolvedValue([{ email: 'sato@corp.example' }, { email: 'private@gmail.com' }]);
  m.mailboxes.findMany.mockResolvedValue([{ email_address: 'sales@corp.example' }]);
  m.messages.findMany.mockResolvedValue([]);
  m.messages.findFirst.mockResolvedValue(null);
  m.importance_senders.findUnique.mockResolvedValue(null);
  m.threads.updateMany.mockResolvedValue({ count: 1 });
});

describe('scoreThreadImportance', () => {
  it('a direct mail from someone new is 重要, and only a thread not set by hand is written', async () => {
    m.threads.findUnique.mockResolvedValue(thread());
    expect(await scoreThreadImportance('t')).toBe('normal');
    const call = m.threads.updateMany.mock.calls[0][0];
    expect(call.where).toMatchObject({ importance_manual: false });
    expect(call.data).toMatchObject({ importance: 'normal', importance_reason: 'direct' });
    expect(call.data.importance_scored_at).toBeInstanceOf(Date);
  });

  it('someone the mailbox has written to (To or CC of a sent mail) is 最重要', async () => {
    m.threads.findUnique.mockResolvedValue(thread());
    m.messages.findMany.mockResolvedValue([{ to_raw: 'other@x.example', cc_raw: 'Tanaka <tanaka@client.example>' }]);
    expect(await scoreThreadImportance('t')).toBe('high');
    expect(m.threads.updateMany.mock.calls[0][0].data).toMatchObject({ importance: 'high', importance_reason: 'conversation' });
  });

  it('a thread where the mailbox has already answered is 最重要', async () => {
    m.threads.findUnique.mockResolvedValue(thread());
    m.messages.findFirst.mockResolvedValue({ id: 'sent1' });
    expect(await scoreThreadImportance('t')).toBe('high');
  });

  it('a colleague is 最重要; a free-mail domain of the staff is not internal', async () => {
    m.threads.findUnique.mockResolvedValue(thread({}, { from_email: 'sato@corp.example' }));
    expect(await scoreThreadImportance('t')).toBe('high');
    m.threads.findUnique.mockResolvedValue(thread({}, { from_email: 'someone@gmail.com' }));
    expect(await scoreThreadImportance('t')).toBe('normal');
  });

  it('bulk mail is その他', async () => {
    m.threads.findUnique.mockResolvedValue(thread({}, { is_bulk: true }));
    expect(await scoreThreadImportance('t')).toBe('low');
  });

  it('a remembered sender decides, looked up in lower case for this mailbox', async () => {
    const t = thread();
    m.threads.findUnique.mockResolvedValue(t);
    m.importance_senders.findUnique.mockResolvedValue({ level: 'low' });
    expect(await scoreThreadImportance('t')).toBe('low');
    expect(m.importance_senders.findUnique.mock.calls[0][0].where).toEqual({ mailbox_id_address: { mailbox_id: t.mailbox.id, address: 'tanaka@client.example' } });
    expect(m.threads.updateMany.mock.calls[0][0].data).toMatchObject({ importance_reason: 'sender' });
  });

  it('leaves spam and hand-set threads alone', async () => {
    m.threads.findUnique.mockResolvedValue(thread({ is_spam: true }));
    expect(await scoreThreadImportance('t')).toBeNull();
    m.threads.findUnique.mockResolvedValue(thread({ importance_manual: true }));
    expect(await scoreThreadImportance('t')).toBeNull();
    expect(m.threads.updateMany).not.toHaveBeenCalled();
  });

  it('a thread with only our own mail stays 重要 and counts as scored', async () => {
    m.threads.findUnique.mockResolvedValue(thread({}, null));
    expect(await scoreThreadImportance('t')).toBe('normal');
    expect(m.threads.updateMany.mock.calls[0][0].data).toMatchObject({ importance: 'normal', importance_reason: null });
  });
});

describe('setThreadsImportance', () => {
  it('sets the tier by hand', async () => {
    m.threads.updateMany.mockResolvedValue({ count: 2 });
    expect(await setThreadsImportance(['a', 'b'], 'high', 'u1', false)).toEqual({ updated: 2, senders: 0 });
    expect(m.threads.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: { in: ['a', 'b'] } }, data: { importance: 'high', importance_reason: 'manual', importance_manual: true } });
    expect(m.importance_senders.upsert).not.toHaveBeenCalled();
  });

  it('with rememberSenders, remembers each newest incoming sender once per mailbox', async () => {
    m.threads.findMany.mockResolvedValue([
      { mailbox_id: 'mbA', messages: [{ from_email: 'X@y.example' }] },
      { mailbox_id: 'mbA', messages: [{ from_email: 'x@y.example' }] },
      { mailbox_id: 'mbB', messages: [{ from_email: 'x@y.example' }] },
      { mailbox_id: 'mbC', messages: [] },
    ]);
    const r = await setThreadsImportance(['a', 'b', 'c', 'd'], 'low', 'u1', true);
    expect(r.senders).toBe(2);
    expect(m.importance_senders.upsert.mock.calls.map((c: any) => c[0].where.mailbox_id_address)).toEqual([
      { mailbox_id: 'mbA', address: 'x@y.example' },
      { mailbox_id: 'mbB', address: 'x@y.example' },
    ]);
  });
});

describe('rememberSender', () => {
  it('stores the sender and moves the mailbox\'s other threads from it, except the hand-set ones', async () => {
    m.threads.updateMany.mockResolvedValue({ count: 3 });
    expect(await rememberSender('mbA', ' X@Y.example ', 'high', 'u1')).toBe(3);
    expect(m.importance_senders.upsert.mock.calls[0][0]).toMatchObject({
      where: { mailbox_id_address: { mailbox_id: 'mbA', address: 'x@y.example' } },
      create: { mailbox_id: 'mbA', address: 'x@y.example', level: 'high', created_by_id: 'u1' },
      update: { level: 'high' },
    });
    const call = m.threads.updateMany.mock.calls[0][0];
    expect(call.where).toMatchObject({ mailbox_id: 'mbA', importance_manual: false, is_spam: false });
    expect(call.where.messages.some.from_email).toEqual({ equals: 'x@y.example', mode: 'insensitive' });
    expect(call.data).toMatchObject({ importance: 'high', importance_reason: 'sender' });
  });
});
