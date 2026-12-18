import { describe, it, expect } from 'vitest';
import {
  classifyImportance,
  internalDomainsFrom,
  isAutomatedSender,
  hasUrgentWord,
  bulkFromHeaders,
  addressesIn,
  parseImportanceLevel,
  type ImportanceInput,
} from '@/lib/importance';

// A plain mail from an outside person, straight to the mailbox: 重要 (normal)
const base: ImportanceInput = {
  fromEmail: 'tanaka@client.example',
  subject: 'お見積りの件',
  to: ['me@corp.example'],
  cc: [],
  isBulk: false,
  mailboxAddress: 'me@corp.example',
  internalDomains: ['corp.example'],
  repliedToSender: false,
  threadHasOutgoing: false,
  senderLevel: null,
};

describe('classifyImportance', () => {
  it('rule 8: a direct mail from someone new is 重要 (normal)', () => {
    expect(classifyImportance(base)).toEqual({ level: 'normal', reason: 'direct' });
  });

  it('rule 1: a remembered sender wins over every other rule', () => {
    expect(classifyImportance({ ...base, senderLevel: 'low', repliedToSender: true, subject: '至急' })).toEqual({ level: 'low', reason: 'sender' });
    expect(classifyImportance({ ...base, senderLevel: 'high', isBulk: true })).toEqual({ level: 'high', reason: 'sender' });
  });

  it('rule 2: bulk mail (list headers) is その他 (low), even from someone we write to', () => {
    expect(classifyImportance({ ...base, isBulk: true, repliedToSender: true })).toEqual({ level: 'low', reason: 'bulk' });
  });

  it('rule 3: an automated sender is その他 (low)', () => {
    expect(classifyImportance({ ...base, fromEmail: 'no-reply@service.example' })).toEqual({ level: 'low', reason: 'automated' });
    expect(classifyImportance({ ...base, fromEmail: 'noreply@corp.example' })).toEqual({ level: 'low', reason: 'automated' });
  });

  it('rule 4: an urgent word in the subject is 最重要 (high)', () => {
    expect(classifyImportance({ ...base, subject: '【至急】ご確認ください' })).toEqual({ level: 'high', reason: 'urgent' });
    expect(classifyImportance({ ...base, subject: 'URGENT: invoice' })).toEqual({ level: 'high', reason: 'urgent' });
  });

  it('rule 4 does not lift a mail the mailbox only got in CC', () => {
    expect(classifyImportance({ ...base, subject: '至急', to: ['boss@client.example'], cc: ['me@corp.example'] })).toEqual({ level: 'low', reason: 'cc' });
  });

  it('rule 5: someone the mailbox has written to is 最重要 (high)', () => {
    expect(classifyImportance({ ...base, repliedToSender: true })).toEqual({ level: 'high', reason: 'conversation' });
    expect(classifyImportance({ ...base, threadHasOutgoing: true })).toEqual({ level: 'high', reason: 'conversation' });
  });

  it('rule 6: a colleague (internal domain) is 最重要 (high)', () => {
    expect(classifyImportance({ ...base, fromEmail: 'sato@corp.example' })).toEqual({ level: 'high', reason: 'internal' });
    expect(classifyImportance({ ...base, fromEmail: 'Sato@CORP.example' })).toEqual({ level: 'high', reason: 'internal' });
  });

  it('rule 7: CC only (not in To) is その他 (low), even from someone we write to or a colleague', () => {
    const ccOnly = { ...base, to: ['boss@client.example'], cc: ['me@corp.example'] };
    expect(classifyImportance(ccOnly)).toEqual({ level: 'low', reason: 'cc' });
    expect(classifyImportance({ ...ccOnly, repliedToSender: true })).toEqual({ level: 'low', reason: 'cc' });
    expect(classifyImportance({ ...ccOnly, fromEmail: 'sato@corp.example' })).toEqual({ level: 'low', reason: 'cc' });
  });

  it('an address in neither To nor CC (alias, BCC) counts as a direct mail', () => {
    const alias = { ...base, to: ['sales@corp.example'], cc: [] };
    expect(classifyImportance(alias)).toEqual({ level: 'normal', reason: 'direct' });
    expect(classifyImportance({ ...alias, repliedToSender: true })).toEqual({ level: 'high', reason: 'conversation' });
  });

  it('compares the mailbox address without case', () => {
    expect(classifyImportance({ ...base, to: ['x@client.example'], cc: ['ME@Corp.Example'] })).toEqual({ level: 'low', reason: 'cc' });
  });
});

describe('isAutomatedSender', () => {
  it('knows the usual robot addresses', () => {
    for (const a of ['noreply@x.jp', 'no-reply@x.jp', 'no_reply@x.jp', 'donotreply@x.jp', 'do-not-reply@x.jp', 'MAILER-DAEMON@x.jp',
      'postmaster@x.jp', 'bounce@x.jp', 'bounces+123@x.jp', 'notification@x.jp', 'notifications@x.jp', 'notify@x.jp', 'newsletter@x.jp',
      'noreply-billing@x.jp', 'info-noreply@x.jp']) {
      expect(isAutomatedSender(a), a).toBe(true);
    }
  });
  it('leaves people and ordinary role addresses alone', () => {
    for (const a of ['tanaka@x.jp', 'info@x.jp', 'support@x.jp', 'sales@x.jp', 'replyto@x.jp', 'renotify@x.jp', '']) {
      expect(isAutomatedSender(a), a).toBe(false);
    }
  });
});

describe('hasUrgentWord', () => {
  it('finds the urgent words', () => {
    for (const s of ['至急', '【大至急】', '緊急のお願い', '本日中にご返信を', '今日中で', 'urgent', 'Re: ASAP please']) {
      expect(hasUrgentWord(s), s).toBe(true);
    }
  });
  it('does not match parts of other words', () => {
    for (const s of ['お見積り', 'wasapi', 'Urgently?', '']) {
      expect(hasUrgentWord(s), s).toBe(false);
    }
  });
});

describe('bulkFromHeaders', () => {
  const headers = (h: Record<string, unknown>) => new Map(Object.entries(h));
  it('is true for list and bulk headers', () => {
    expect(bulkFromHeaders(headers({ list: { unsubscribe: { url: 'https://x' } } }))).toBe(true);
    expect(bulkFromHeaders(headers({ 'list-id': { id: 'news.example.com' } }))).toBe(true);
    expect(bulkFromHeaders(headers({ 'list-unsubscribe': { url: 'https://x' } }))).toBe(true);
    expect(bulkFromHeaders(headers({ precedence: 'bulk' }))).toBe(true);
    expect(bulkFromHeaders(headers({ precedence: 'List' }))).toBe(true);
    expect(bulkFromHeaders(headers({ 'auto-submitted': 'auto-generated' }))).toBe(true);
  });
  it('is false for a person-to-person mail', () => {
    expect(bulkFromHeaders(headers({ subject: 'hi' }))).toBe(false);
    expect(bulkFromHeaders(headers({ 'auto-submitted': 'no' }))).toBe(false);
    expect(bulkFromHeaders(headers({ precedence: 'first-class' }))).toBe(false);
    expect(bulkFromHeaders(headers({ list: {} }))).toBe(false);
    expect(bulkFromHeaders(undefined)).toBe(false);
  });
});

describe('addressesIn', () => {
  it('pulls the lower-case addresses out of a To/CC line', () => {
    expect(addressesIn('Tanaka <Tanaka@X.jp>, b@y.jp; "Sato, K" <sato@z.jp>')).toEqual(['tanaka@x.jp', 'b@y.jp', 'sato@z.jp']);
    expect(addressesIn(null)).toEqual([]);
    expect(addressesIn('')).toEqual([]);
  });
});

describe('parseImportanceLevel', () => {
  it('accepts only the three tiers', () => {
    expect(parseImportanceLevel('high')).toBe('high');
    expect(parseImportanceLevel('normal')).toBe('normal');
    expect(parseImportanceLevel('low')).toBe('low');
    expect(parseImportanceLevel('urgent')).toBeNull();
    expect(parseImportanceLevel(null)).toBeNull();
  });
});

describe('internalDomainsFrom', () => {
  it('takes the domains of the staff and mailbox addresses, once each, without free-mail domains', () => {
    expect(internalDomainsFrom(['a@Corp.example', 'b@corp.example', 'team@sub.corp.example', 'c@gmail.com', 'd@yahoo.co.jp', 'broken'])).toEqual(['corp.example', 'sub.corp.example']);
  });
});
