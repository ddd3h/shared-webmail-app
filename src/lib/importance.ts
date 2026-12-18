// 重要度モード: which of the three tiers (最重要 / 重要 / その他) a thread goes to (docs/37_mail_importance.md).
//
// Pure rules, no I/O: src/lib/importance-server.ts gathers the facts from the database and stores the result.
// The rules look from the MAILBOX's side ("its address is in To", "it has written to this sender"), not from the
// person looking: a 共有メール thread has one tier that the whole team sees.

export const IMPORTANCE_LEVELS = ['high', 'normal', 'low'] as const;
export type ImportanceLevel = (typeof IMPORTANCE_LEVELS)[number];

export type ImportanceReason = 'sender' | 'bulk' | 'automated' | 'urgent' | 'conversation' | 'internal' | 'cc' | 'direct' | 'manual';

export const IMPORTANCE_LABELS: Record<ImportanceLevel, string> = {
  high: '最重要',
  normal: '重要',
  low: 'その他',
};

export const IMPORTANCE_REASON_LABELS: Record<ImportanceReason, string> = {
  sender: '差出人の設定',
  bulk: '一斉配信',
  automated: '自動送信',
  urgent: '至急の語',
  conversation: 'やり取り中の相手',
  internal: '社内から',
  cc: 'CCで受信',
  direct: '直接届いたメール',
  manual: '手で変更',
};

export function parseImportanceLevel(v: unknown): ImportanceLevel | null {
  return typeof v === 'string' && (IMPORTANCE_LEVELS as readonly string[]).includes(v) ? (v as ImportanceLevel) : null;
}

export function importanceReasonLabel(reason: string | null | undefined): string | null {
  return reason && reason in IMPORTANCE_REASON_LABELS ? IMPORTANCE_REASON_LABELS[reason as ImportanceReason] : null;
}

export type ImportanceInput = {
  fromEmail: string;
  subject: string;
  to: string[];
  cc: string[];
  // the mail had List-Id / List-Unsubscribe / Precedence: bulk / Auto-Submitted (only known for mail synced after this feature)
  isBulk: boolean;
  mailboxAddress: string;
  // lower-case domains of the staff and the mailboxes (internalDomainsFrom)
  internalDomains: string[];
  // the mailbox has sent mail to this sender before
  repliedToSender: boolean;
  // the mailbox has sent mail in this thread
  threadHasOutgoing: boolean;
  // the tier the mailbox remembers for this sender (importance_senders), if any
  senderLevel: ImportanceLevel | null;
};

export type ImportanceResult = { level: ImportanceLevel; reason: ImportanceReason };

const lower = (s: string | null | undefined) => (s || '').trim().toLowerCase();

export function emailDomain(email: string | null | undefined): string {
  const e = lower(email);
  const at = e.lastIndexOf('@');
  return at > 0 ? e.slice(at + 1) : '';
}

// First match wins: the order is the table in docs/37_mail_importance.md.
export function classifyImportance(i: ImportanceInput): ImportanceResult {
  if (i.senderLevel) return { level: i.senderLevel, reason: 'sender' };
  if (i.isBulk) return { level: 'low', reason: 'bulk' };
  if (isAutomatedSender(i.fromEmail)) return { level: 'low', reason: 'automated' };

  const mailbox = lower(i.mailboxAddress);
  const inTo = i.to.some(a => lower(a) === mailbox);
  const inCc = i.cc.some(a => lower(a) === mailbox);
  // In neither (an alias, a forward, BCC) counts as direct: an alias must not push every mail down.
  if (!inTo && inCc) return { level: 'low', reason: 'cc' };

  if (hasUrgentWord(i.subject)) return { level: 'high', reason: 'urgent' };
  if (i.repliedToSender || i.threadHasOutgoing) return { level: 'high', reason: 'conversation' };
  const domain = emailDomain(i.fromEmail);
  if (domain && i.internalDomains.includes(domain)) return { level: 'high', reason: 'internal' };
  return { level: 'normal', reason: 'direct' };
}

// noreply@, no-reply-billing@, MAILER-DAEMON@, bounces+123@, notifications@, newsletter@ ...
// info@ / support@ stay ordinary: people write from them too.
export function isAutomatedSender(email: string | null | undefined): boolean {
  const local = lower(email).split('@')[0];
  if (!local) return false;
  const squashed = local.replace(/[-_.]/g, '');
  if (/noreply|donotreply|mailerdaemon/.test(squashed)) return true;
  return /^(postmaster|bounces?|notifications?|notify|newsletters?)(\+.*)?$/.test(squashed);
}

const URGENT_JA = ['至急', '緊急', '本日中', '今日中'];

export function hasUrgentWord(subject: string | null | undefined): boolean {
  const s = subject || '';
  return URGENT_JA.some(w => s.includes(w)) || /\b(urgent|asap)\b/i.test(s);
}

// The value of a parsed header as text: mailparser gives a string, or { value, params } for structured ones.
function headerText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && 'value' in v && typeof (v as { value: unknown }).value === 'string') return (v as { value: string }).value;
  return '';
}

// Mailing lists, newsletters and auto-replies mark themselves in the headers. Read at sync time: the headers are not kept.
// mailparser folds every List-* header (List-Id, List-Unsubscribe, ...) into one `list` key: { id, unsubscribe, ... }.
export function bulkFromHeaders(headers: { get(name: string): unknown } | null | undefined): boolean {
  if (!headers) return false;
  const list = headers.get('list');
  if (list && typeof list === 'object' && Object.keys(list).length > 0) return true;
  if (headers.get('list-id') != null || headers.get('list-unsubscribe') != null) return true;
  if (/^(bulk|list|junk)$/i.test(headerText(headers.get('precedence')).trim())) return true;
  const auto = lower(headerText(headers.get('auto-submitted')));
  return auto !== '' && !auto.startsWith('no');
}

// The lower-case addresses in a To / CC line ("Tanaka <tanaka@x.jp>, b@y.jp").
export function addressesIn(raw: string | null | undefined): string[] {
  return (raw || '').match(/[^\s<>,;"']+@[^\s<>,;"']+/g)?.map(a => a.toLowerCase()) ?? [];
}

// Free-mail domains are never "internal", even if someone on the staff signs up with one.
const FREE_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.co.jp', 'yahoo.com', 'ymail.com', 'outlook.com', 'outlook.jp', 'hotmail.com', 'hotmail.co.jp',
  'live.com', 'live.jp', 'msn.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com',
  'docomo.ne.jp', 'ezweb.ne.jp', 'au.com', 'softbank.ne.jp', 'i.softbank.jp', 'nifty.com', 'biglobe.ne.jp', 'ocn.ne.jp',
]);

export function internalDomainsFrom(addresses: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const a of addresses) {
    const d = emailDomain(a);
    if (d && !FREE_MAIL.has(d) && !out.includes(d)) out.push(d);
  }
  return out;
}
