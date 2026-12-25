// The mail API for tokens (docs/36): writing. Drafts (scope `mail`) wait in the app for the person; `mail_send` sends at once.
// Text only: no HTML (nothing hidden, no remote pictures) and no attachments.
//
// The signature is never the caller's business: the app puts the person's own one under a mail, in the same place as the screen does.
// So a body that is already signed is refused or cleaned (lib/mail/signature.ts), and nobody else's signature can be asked for.
import { createHash } from 'crypto';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { checkRateLimit, resetRateLimit } from '@/lib/rate-limit';
import type { Actor } from '@/lib/work-auth';
import type { TokenVia } from '@/lib/api-token';
import { canReplyMailbox, viewableMailboxWhere } from '@/lib/rbac';
import { deliverCompose, deliverReply, type DeliverResult } from '@/lib/mail/deliver';
import { sendMailForMessage } from '@/lib/mail/send-job';
import { buildMailBody, quoteOf, replyTarget, textToHtml } from '@/lib/mail/compose-body';
import { checkBodySignature, effectiveSignature } from '@/lib/mail/signature';
import { badInput, done, fail, replyRecipients, type MailResult } from '@/lib/mail/api-common';

/** Mails one person may send through their tokens (all of them together) in an hour. */
export const SENDS_PER_HOUR = 30;
/** The very same mail is sent once in this time: an AI that got no answer tends to try again. */
const SAME_MAIL_MS = 10 * 60_000;
const MAX_RECIPIENTS = 20;

const address = z.string().trim().max(254).email();
const to = z.array(address).min(1).max(MAX_RECIPIENTS);
const others = z.array(address).max(MAX_RECIPIENTS);
const subject = z.string().trim().min(1).max(200).regex(/^[^\r\n]*$/);
const body = z.string().max(50_000).refine(s => s.trim() !== '');
const people = { cc: others.optional(), bcc: others.optional() };

// strict: a field this API does not know (attachments, html, ...) is an error, not something quietly left out
const draftReplySchema = z.strictObject({ thread_id: z.string().min(1).max(100), body, to: to.optional(), ...people });
const draftNewSchema = z.strictObject({ mailbox_id: z.string().min(1).max(100).optional(), subject, body, to: to.optional(), ...people });
const sendReplySchema = z.strictObject({ body, to: to.optional(), ...people, signature: z.boolean().default(true) });
const sendNewSchema = z.strictObject({ mailbox_id: z.string().min(1).max(100).optional(), subject, body, to, ...people, signature: z.boolean().default(true) });

const signatureOf = async (actor: Actor) =>
  effectiveSignature(await prisma.users.findUniqueOrThrow({ where: { id: actor.id }, select: { name: true, email: true, signature: true } }));

/** The body without the signature, or why it cannot be used. */
function unsigned(text: string, signature: string): { ok: true; text: string } | { ok: false; answer: MailResult } {
  const r = checkBodySignature(text, signature);
  if (r.found === 'mixed') return { ok: false, answer: fail(400, 'signature_in_body', { signature }) };
  if (r.body.trim() === '') return { ok: false, answer: fail(400, 'invalid_body', { fields: ['body'] }) };
  return { ok: true, text: r.body.replace(/\r\n?/g, '\n').trim() };
}

/** The mailbox a new mail goes out from. It may be left out when there is only one to choose. */
async function pickMailbox(actor: Actor, id: string | undefined): Promise<{ ok: true; id: string } | { ok: false; answer: MailResult }> {
  const boxes = await prisma.mailboxes.findMany({
    where: { is_active: true, OR: [{ type: 'personal', owner_user_id: actor.id }, { permissions: { some: { user_id: actor.id, can_reply: true } } }] },
    select: { id: true, display_name: true, email_address: true }, orderBy: { display_name: 'asc' },
  });
  if (id) return boxes.some(b => b.id === id) ? { ok: true, id } : { ok: false, answer: fail(403, 'forbidden') };
  if (boxes.length === 1) return { ok: true, id: boxes[0].id };
  if (boxes.length === 0) return { ok: false, answer: fail(403, 'forbidden') };
  return { ok: false, answer: fail(400, 'mailbox_required', { mailboxes: boxes.map(b => ({ id: b.id, name: b.display_name, email: b.email_address })) }) };
}

/** The thread to answer, the mail in it that is answered, and who that goes to unless somebody else is named. */
async function pickReply(actor: Actor, threadId: string) {
  const t = await prisma.threads.findFirst({
    where: { id: threadId, mailbox: viewableMailboxWhere(actor.id) },
    select: {
      id: true, mailbox: { select: { id: true, email_address: true } },
      messages: { orderBy: { sent_at: 'asc' }, select: { id: true, direction: true, from_name: true, from_email: true, to_raw: true, cc_raw: true, sent_at: true, html_body: true, text_body: true } },
    },
  });
  if (!t) return { ok: false as const, answer: fail(404, 'not_found') };
  if (!(await canReplyMailbox(actor.id, t.mailbox.id))) return { ok: false as const, answer: fail(403, 'forbidden') };
  const { target, incoming } = replyTarget(t.messages, t.mailbox.email_address);
  if (!target) return { ok: false as const, answer: fail(404, 'not_found') };
  return { ok: true as const, thread: t, target, quote: incoming ? quoteOf(target, 'Asia/Tokyo') : null, defaults: replyRecipients(target, t.mailbox.email_address) };
}

const appUrl = (path: string) => `${(process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '')}${path}`;

/**
 * POST /api/token/mail/drafts - a draft of the person's own, for them to check and send in the app.
 * It holds the body only: the app shows (and adds) the signature and the quoted mail when it is opened.
 */
export async function createMailDraft(actor: Actor, input: unknown, via: TokenVia): Promise<MailResult> {
  const isReply = !!input && typeof input === 'object' && 'thread_id' in input;
  const signature = await signatureOf(actor);

  let data: { mailbox_id: string; thread_id: string | null; to: string[]; cc: string[]; bcc: string[]; subject: string | null; text: string };
  if (isReply) {
    const parsed = draftReplySchema.safeParse(input);
    if (!parsed.success) return badInput(parsed.error);
    const b = unsigned(parsed.data.body, signature);
    if (!b.ok) return b.answer;
    const r = await pickReply(actor, parsed.data.thread_id);
    if (!r.ok) return r.answer;
    data = {
      mailbox_id: r.thread.mailbox.id, thread_id: r.thread.id, subject: null, text: b.text,
      to: parsed.data.to ?? r.defaults.to, cc: parsed.data.cc ?? r.defaults.cc, bcc: parsed.data.bcc ?? [],
    };
  } else {
    const parsed = draftNewSchema.safeParse(input ?? {});
    if (!parsed.success) return badInput(parsed.error);
    const b = unsigned(parsed.data.body, signature);
    if (!b.ok) return b.answer;
    const m = await pickMailbox(actor, parsed.data.mailbox_id);
    if (!m.ok) return m.answer;
    data = { mailbox_id: m.id, thread_id: null, subject: parsed.data.subject, text: b.text, to: parsed.data.to ?? [], cc: parsed.data.cc ?? [], bcc: parsed.data.bcc ?? [] };
  }

  const draft = await prisma.drafts.create({
    data: {
      user_id: actor.id, mailbox_id: data.mailbox_id, thread_id: data.thread_id, subject: data.subject,
      // '' (not null) for nobody: the screen then leaves the line empty instead of filling in the Cc of the mail that is answered
      to_raw: data.to.join(', '), cc_raw: data.cc.join(', '), bcc_raw: data.bcc.join(', '),
      html_body: textToHtml(data.text), text_body: data.text,
      is_shared: false, // seen by nobody else until the person opens it, also in a shared mailbox
    },
    select: { id: true },
  });
  await logAudit({ actorUserId: actor.id, actionType: 'mail_draft_create', targetType: 'drafts', targetId: draft.id, metadata: { thread_id: data.thread_id, mailbox_id: data.mailbox_id, to: data.to, ...via } });
  return done({
    id: draft.id, thread_id: data.thread_id, to: data.to, cc: data.cc, bcc: data.bcc, body: data.text, signature,
    url: appUrl(data.thread_id ? `/threads/${data.thread_id}?draft=${draft.id}` : '/threads?tab=drafts'),
  }, 201);
}

type Outgoing = { mailboxId: string; threadId: string | null; to: string[]; cc: string[]; bcc: string[]; subject: string | null; text: string };

/** Checks the limits, creates the mail, sends it and waits for the answer of the mail server. */
async function send(actor: Actor, mail: Outgoing, deliver: () => Promise<DeliverResult>): Promise<MailResult & { messageId?: string }> {
  if (!(await prisma.mailbox_credentials.findFirst({ where: { mailbox_id: mail.mailboxId }, select: { id: true } }))) return fail(409, 'mailbox_not_ready');

  const same = `mail-api-same:${actor.id}:${createHash('sha256').update(JSON.stringify(mail)).digest('hex')}`;
  if (!checkRateLimit(same, 1, SAME_MAIL_MS).allowed) return fail(409, 'duplicate_send');
  const hour = checkRateLimit(`mail-api-send:${actor.id}`, SENDS_PER_HOUR, 60 * 60_000);
  if (!hour.allowed) { resetRateLimit(same); return { ...fail(429, 'send_limit'), retryAfterSec: hour.retryAfterSec }; }

  let made: DeliverResult;
  try { made = await deliver(); } catch (e) { resetRateLimit(same); throw e; }
  try {
    // answered as soon as the mail server has taken it; the copy for the Sent folder goes on by itself
    await new Promise<void>((resolve, reject) => { sendMailForMessage(made.messageId, resolve).then(() => reject(new Error('not_sent')), reject); });
  } catch (e) {
    resetRateLimit(same); // it did not go out: the same mail may be tried again
    const reply = (e as { response?: unknown })?.response;
    return fail(502, 'send_failed', { thread_id: made.threadId, message_id: made.messageId, ...(typeof reply === 'string' ? { server_reply: reply.slice(0, 200) } : {}) });
  }
  return { ...done({}), messageId: made.messageId };
}

/** What really went out, for the caller to show to the person. */
async function sentAnswer(messageId: string, signed: boolean, quoted: boolean): Promise<MailResult> {
  const m = await prisma.messages.findUniqueOrThrow({ where: { id: messageId }, select: { id: true, thread_id: true, from_name: true, from_email: true, to_raw: true, cc_raw: true, bcc_raw: true, subject: true, text_body: true } });
  return done({
    ok: true, thread_id: m.thread_id, message_id: m.id,
    sent: { from: { name: m.from_name, email: m.from_email }, to: m.to_raw, cc: m.cc_raw, bcc: m.bcc_raw, subject: m.subject, text: m.text_body, signature: signed, quoted },
  }, 201);
}

/** POST /api/token/mail_send - a new mail, sent at once. */
export async function sendNewMail(actor: Actor, input: unknown, via: TokenVia): Promise<MailResult> {
  const parsed = sendNewSchema.safeParse(input ?? {});
  if (!parsed.success) return badInput(parsed.error);
  const p = parsed.data;
  const signature = p.signature ? await signatureOf(actor) : '';
  const b = unsigned(p.body, signature);
  if (!b.ok) return b.answer;
  const m = await pickMailbox(actor, p.mailbox_id);
  if (!m.ok) return m.answer;

  const mail: Outgoing = { mailboxId: m.id, threadId: null, to: p.to, cc: p.cc ?? [], bcc: p.bcc ?? [], subject: p.subject, text: b.text };
  const made = buildMailBody({ html: textToHtml(b.text), text: b.text, signature });
  const r = await send(actor, mail, () => deliverCompose({ mailboxId: m.id, userId: actor.id, to: mail.to, cc: mail.cc, bcc: mail.bcc, subject: p.subject, ...made, auditMetadata: { ...via } }));
  return r.messageId ? sentAnswer(r.messageId, signature !== '', false) : r;
}

/** POST /api/token/mail_send/:id/reply - an answer in a thread, sent at once from the mailbox the thread is in. */
export async function sendReplyMail(actor: Actor, threadId: string, input: unknown, via: TokenVia): Promise<MailResult> {
  const parsed = sendReplySchema.safeParse(input ?? {});
  if (!parsed.success) return badInput(parsed.error);
  const p = parsed.data;
  const signature = p.signature ? await signatureOf(actor) : '';
  const b = unsigned(p.body, signature);
  if (!b.ok) return b.answer;
  const r = await pickReply(actor, threadId);
  if (!r.ok) return r.answer;

  const mail: Outgoing = { mailboxId: r.thread.mailbox.id, threadId, to: p.to ?? r.defaults.to, cc: p.cc ?? r.defaults.cc, bcc: p.bcc ?? [], subject: null, text: b.text };
  if (mail.to.length === 0) return fail(400, 'invalid_body', { fields: ['to'] });
  const made = buildMailBody({ html: textToHtml(b.text), text: b.text, signature, quote: r.quote });
  const s = await send(actor, mail, () => deliverReply({ origMessageId: r.target.id, userId: actor.id, to: mail.to, cc: mail.cc, bcc: mail.bcc, ...made, auditMetadata: { ...via } }));
  return s.messageId ? sentAnswer(s.messageId, signature !== '', !!r.quote) : s;
}
