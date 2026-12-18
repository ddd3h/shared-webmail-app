// 重要度モード, the database side: gathers the facts for classifyImportance (src/lib/importance.ts) and keeps
// threads.importance up to date. See docs/37_mail_importance.md.
import { prisma } from '@/lib/db';
import { emailEquals } from '@/lib/email-match';
import { addressesIn, classifyImportance, internalDomainsFrom, type ImportanceLevel } from '@/lib/importance';

const CACHE_TTL_MS = 2 * 60 * 1000;

let domainsCache: { domains: string[]; at: number } | null = null;

// The staff's and the mailboxes' domains (free-mail domains left out).
async function internalDomains(): Promise<string[]> {
  if (domainsCache && Date.now() - domainsCache.at < CACHE_TTL_MS) return domainsCache.domains;
  const [users, mailboxes] = await Promise.all([
    prisma.users.findMany({ select: { email: true } }),
    prisma.mailboxes.findMany({ select: { email_address: true } }),
  ]);
  const domains = internalDomainsFrom([...users.map(u => u.email), ...mailboxes.map(m => m.email_address)]);
  domainsCache = { domains, at: Date.now() };
  return domains;
}

// Everyone a mailbox has written to. Read once per mailbox every few minutes: a sync of many mails or a round of the
// backfill asks the same mailbox again and again. A reply sent in the last minutes still counts through threadHasOutgoing.
const recipientsCache = new Map<string, { set: Set<string>; at: number }>();

async function recipientsOf(mailboxId: string): Promise<Set<string>> {
  const hit = recipientsCache.get(mailboxId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.set;
  const rows = await prisma.messages.findMany({
    where: { mailbox_id: mailboxId, direction: 'outgoing' },
    select: { to_raw: true, cc_raw: true },
  });
  const set = new Set<string>();
  for (const r of rows) for (const a of [...addressesIn(r.to_raw), ...addressesIn(r.cc_raw)]) set.add(a);
  recipientsCache.set(mailboxId, { set, at: Date.now() });
  return set;
}

// Decide a thread's tier from its newest incoming mail. Leaves spam and hand-set threads alone.
// Called after every new incoming mail (src/lib/mail/sync.ts, src/workers/sync.ts) and by the backfill.
export async function scoreThreadImportance(threadId: string): Promise<ImportanceLevel | null> {
  const t = await prisma.threads.findUnique({
    where: { id: threadId },
    select: {
      id: true,
      is_spam: true,
      importance_manual: true,
      mailbox: { select: { id: true, email_address: true } },
      messages: {
        where: { direction: 'incoming' },
        orderBy: { sent_at: 'desc' },
        take: 1,
        select: { from_email: true, subject: true, to_raw: true, cc_raw: true, is_bulk: true },
      },
    },
  });
  if (!t || t.is_spam || t.importance_manual) return null;

  const m = t.messages[0];
  if (!m) {
    // only mail we sent: nothing to judge, it stays 重要
    await prisma.threads.updateMany({ where: { id: t.id, importance_manual: false }, data: { importance: 'normal', importance_reason: null, importance_scored_at: new Date() } });
    return 'normal';
  }

  const sender = m.from_email.trim().toLowerCase();
  const [domains, recipients, outgoing, remembered] = await Promise.all([
    internalDomains(),
    recipientsOf(t.mailbox.id),
    prisma.messages.findFirst({ where: { thread_id: t.id, direction: 'outgoing' }, select: { id: true } }),
    prisma.importance_senders.findUnique({ where: { mailbox_id_address: { mailbox_id: t.mailbox.id, address: sender } }, select: { level: true } }),
  ]);

  const { level, reason } = classifyImportance({
    fromEmail: sender,
    subject: m.subject,
    to: addressesIn(m.to_raw),
    cc: addressesIn(m.cc_raw),
    isBulk: m.is_bulk,
    mailboxAddress: t.mailbox.email_address,
    internalDomains: domains,
    repliedToSender: recipients.has(sender),
    threadHasOutgoing: !!outgoing,
    senderLevel: remembered?.level ?? null,
  });
  // updateMany with importance_manual: false: a change by hand made meanwhile wins
  await prisma.threads.updateMany({ where: { id: t.id, importance_manual: false }, data: { importance: level, importance_reason: reason, importance_scored_at: new Date() } });
  return level;
}

// Same as scoreThreadImportance, but never throws: a failure must not stop a sync.
export async function scoreThreadImportanceSafe(threadId: string): Promise<void> {
  try {
    await scoreThreadImportance(threadId);
  } catch (e: any) {
    console.error(`[importance] scoring thread ${threadId} failed:`, e?.message || e);
  }
}

// Backfill: threads never scored (mail from before this feature), newest first. Run from tick() in instrumentation.node.ts.
export async function scorePendingThreads(limit = 200): Promise<{ scored: number }> {
  const rows = await prisma.threads.findMany({
    where: { importance_scored_at: null, is_spam: false, importance_manual: false },
    orderBy: { last_message_at: 'desc' },
    take: limit,
    select: { id: true },
  });
  for (const r of rows) await scoreThreadImportanceSafe(r.id);
  return { scored: rows.length };
}

// Remember a sender for a mailbox, and move the mailbox's other threads from that sender (not the hand-set ones) now.
export async function rememberSender(mailboxId: string, address: string, level: ImportanceLevel, userId: string): Promise<number> {
  const a = address.trim().toLowerCase();
  if (!a) return 0;
  await prisma.importance_senders.upsert({
    where: { mailbox_id_address: { mailbox_id: mailboxId, address: a } },
    create: { mailbox_id: mailboxId, address: a, level, created_by_id: userId },
    update: { level, created_by_id: userId },
  });
  const moved = await prisma.threads.updateMany({
    where: {
      mailbox_id: mailboxId,
      importance_manual: false,
      is_spam: false,
      messages: { some: { direction: 'incoming', from_email: emailEquals(a) } },
    },
    data: { importance: level, importance_reason: 'sender', importance_scored_at: new Date() },
  });
  return moved.count;
}

// Set the tier of threads by hand (the person already may see them). With rememberSenders, the newest incoming sender of
// each thread is remembered for its mailbox too.
export async function setThreadsImportance(threadIds: string[], level: ImportanceLevel, userId: string, rememberSenders: boolean): Promise<{ updated: number; senders: number }> {
  if (threadIds.length === 0) return { updated: 0, senders: 0 };
  const updated = await prisma.threads.updateMany({
    where: { id: { in: threadIds } },
    data: { importance: level, importance_reason: 'manual', importance_manual: true, importance_scored_at: new Date() },
  });
  if (!rememberSenders) return { updated: updated.count, senders: 0 };

  const threads = await prisma.threads.findMany({
    where: { id: { in: threadIds } },
    select: {
      mailbox_id: true,
      messages: { where: { direction: 'incoming' }, orderBy: { sent_at: 'desc' }, take: 1, select: { from_email: true } },
    },
  });
  const pairs = new Map<string, { mailboxId: string; address: string }>();
  for (const t of threads) {
    const address = t.messages[0]?.from_email.trim().toLowerCase();
    if (address) pairs.set(`${t.mailbox_id}\n${address}`, { mailboxId: t.mailbox_id, address });
  }
  for (const p of pairs.values()) await rememberSender(p.mailboxId, p.address, level, userId);
  return { updated: updated.count, senders: pairs.size };
}
