// The mail API for tokens (docs/36): what a token with the scope `mail` may look at. The same mail the person sees on the screen, never more.
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import type { Actor } from '@/lib/work-auth';
import type { TokenVia } from '@/lib/api-token';
import { canReplyMailbox, viewableMailboxWhere } from '@/lib/rbac';
import { buildThreadsWhere } from '@/lib/threads-filter';
import { hiddenTeamMailboxIds } from '@/lib/team-view';
import { getUnreadCount } from '@/lib/unread';
import { markThreadRead } from '@/lib/thread-read';
import { htmlToLines } from '@/lib/html-text';
import { effectiveSignature } from '@/lib/mail/signature';
import { replyTarget } from '@/lib/mail/compose-body';
import { badInput, done, fail, replyRecipients, type MailResult } from '@/lib/mail/api-common';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const PREVIEW_LENGTH = 200;
/** A long exchange is cut to its newest messages, and a very long message to its beginning: an answer has to stay readable for whoever asked. */
export const MAX_MESSAGES = 30;
export const MAX_TEXT = 20_000;

const listSchema = z.strictObject({
  unread: z.enum(['0', '1']).optional(),
  q: z.string().trim().min(1).max(200).optional(),
  mailbox_id: z.string().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
  cursor: z.string().min(1).max(100).optional(),
});

/** Shared threads this person has not read since the last mail (the same rule as the number on the screen). */
async function unreadTeamThreadIds(userId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT t.id FROM threads t
    JOIN mailboxes m ON t.mailbox_id = m.id AND m.type = 'team'
    JOIN mailbox_permissions p ON p.mailbox_id = m.id AND p.user_id = ${userId} AND p.can_view = true
    LEFT JOIN thread_reads r ON r.thread_id = t.id AND r.user_id = ${userId}
    WHERE t.is_spam = false AND (r.id IS NULL OR t.last_message_at > r.last_read_at)
    ORDER BY t.last_message_at DESC
    LIMIT 10000`;
  return [...new Set(rows.map(r => r.id))];
}

const textOf = (m: { text_body: string | null; html_body: string | null }) => m.text_body?.trim() || (m.html_body ? htmlToLines(m.html_body) : '');

/** GET /api/token/mail - newest first. Junk mail and mail the person hid are left out, as on the screen. */
export async function listMail(actor: Actor, query: URLSearchParams): Promise<MailResult> {
  const parsed = listSchema.safeParse(Object.fromEntries(query));
  if (!parsed.success) return badInput(parsed.error, 'invalid_query');
  const { unread, q, mailbox_id, limit, cursor } = parsed.data;

  // the mailboxes the person left out of 共有メール stay out here too, unless they search or name one
  const hiddenMailboxIds = !q && !mailbox_id ? await hiddenTeamMailboxIds(actor.id) : undefined;
  const base = buildThreadsWhere({ session: { userId: actor.id }, q, mailboxId: mailbox_id, hiddenMailboxIds });
  const where: Prisma.threadsWhereInput = unread === '1'
    ? { AND: [base, { OR: [{ mailbox: { is: { type: 'personal' } }, unread_count: { gt: 0 } }, { id: { in: await unreadTeamThreadIds(actor.id) } }] }] }
    : base;
  if (cursor && !(await prisma.threads.findFirst({ where: { id: cursor, mailbox: viewableMailboxWhere(actor.id) }, select: { id: true } }))) return fail(400, 'invalid_query', { fields: ['cursor'] });

  const [rows, counts] = await Promise.all([
    prisma.threads.findMany({
      relationLoadStrategy: 'query', // see api/threads/route.ts: the threads first, then their relations
      where, orderBy: [{ last_message_at: 'desc' }, { id: 'desc' }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), take: limit + 1,
      select: {
        id: true, subject: true, status: true, last_message_at: true, unread_count: true,
        mailbox: { select: { id: true, display_name: true, type: true } },
        assigned_user: { select: { name: true } },
        reads: { where: { user_id: actor.id }, select: { last_read_at: true } },
        messages: { take: 1, orderBy: { sent_at: 'desc' }, select: { direction: true, from_name: true, from_email: true, sent_at: true, text_body: true, html_body: true, has_attachments: true } },
      },
    }),
    getUnreadCount(actor.id),
  ]);

  const items = rows.slice(0, limit).map(t => {
    const last = t.messages[0];
    return {
      id: t.id,
      subject: t.subject,
      unread: t.mailbox.type === 'team' ? !t.reads[0] || t.last_message_at > t.reads[0].last_read_at : t.unread_count > 0,
      status: t.status,
      assigned_to: t.assigned_user?.name ?? null,
      mailbox: { id: t.mailbox.id, name: t.mailbox.display_name, type: t.mailbox.type },
      last_message_at: t.last_message_at,
      latest: last ? {
        direction: last.direction, from: { name: last.from_name, email: last.from_email }, sent_at: last.sent_at,
        preview: textOf(last).replace(/\s+/g, ' ').slice(0, PREVIEW_LENGTH), has_attachments: last.has_attachments,
      } : null,
    };
  });
  return done({ items, next_cursor: rows.length > limit ? items[items.length - 1].id : null, unread_counts: counts });
}

/** GET /api/token/mail/mailboxes - where the person's mail is, which of them they may write from, and what goes under what they write. */
export async function listMailboxes(actor: Actor): Promise<MailResult> {
  const [boxes, me] = await Promise.all([
    prisma.mailboxes.findMany({
      where: { is_active: true, ...viewableMailboxWhere(actor.id) },
      select: { id: true, display_name: true, email_address: true, type: true, owner_user_id: true, permissions: { where: { user_id: actor.id }, select: { can_reply: true } } },
      orderBy: [{ type: 'asc' }, { display_name: 'asc' }],
    }),
    prisma.users.findUniqueOrThrow({ where: { id: actor.id }, select: { name: true, email: true, signature: true } }),
  ]);
  return done({
    items: boxes.map(b => ({
      id: b.id, name: b.display_name, email: b.email_address, type: b.type,
      can_reply: (b.type === 'personal' && b.owner_user_id === actor.id) || b.permissions.some(p => p.can_reply),
    })),
    signature: effectiveSignature(me),
  });
}

/** GET /api/token/mail/:id - one exchange, oldest first. Looking at it does not mark it as read. */
export async function getMail(actor: Actor, id: string): Promise<MailResult> {
  const t = await prisma.threads.findFirst({
    where: { id, mailbox: viewableMailboxWhere(actor.id) },
    select: {
      id: true, subject: true, status: true, is_spam: true, last_message_at: true, unread_count: true,
      mailbox: { select: { id: true, display_name: true, email_address: true, type: true } },
      assigned_user: { select: { name: true } },
      reads: { where: { user_id: actor.id }, select: { last_read_at: true } },
      messages: {
        orderBy: { sent_at: 'desc' }, take: MAX_MESSAGES,
        select: { id: true, direction: true, from_name: true, from_email: true, to_raw: true, cc_raw: true, sent_at: true, text_body: true, html_body: true, attachments: { select: { filename: true, size: true, content_type: true } } },
      },
      _count: { select: { messages: true } },
    },
  });
  if (!t) return fail(404, 'not_found');
  const [canReply, me] = await Promise.all([
    canReplyMailbox(actor.id, t.mailbox.id),
    prisma.users.findUniqueOrThrow({ where: { id: actor.id }, select: { name: true, email: true, signature: true } }),
  ]);
  const messages = t.messages.slice().reverse();
  const { target } = replyTarget(messages, t.mailbox.email_address);
  return done({
    id: t.id, subject: t.subject, status: t.status, is_spam: t.is_spam,
    unread: t.mailbox.type === 'team' ? !t.reads[0] || t.last_message_at > t.reads[0].last_read_at : t.unread_count > 0,
    assigned_to: t.assigned_user?.name ?? null,
    mailbox: { id: t.mailbox.id, name: t.mailbox.display_name, email: t.mailbox.email_address, type: t.mailbox.type },
    can_reply: canReply,
    reply_defaults: canReply && target ? replyRecipients(target, t.mailbox.email_address) : null,
    signature: effectiveSignature(me),
    older_messages: t._count.messages - messages.length,
    messages: messages.map(m => {
      const text = textOf(m);
      return {
        id: m.id, direction: m.direction, from: { name: m.from_name, email: m.from_email }, to: m.to_raw, cc: m.cc_raw, sent_at: m.sent_at,
        text: text.slice(0, MAX_TEXT), truncated: text.length > MAX_TEXT, attachments: m.attachments,
      };
    }),
  });
}

/** POST /api/token/mail/:id/read */
export async function readMail(actor: Actor, id: string, via: TokenVia): Promise<MailResult> {
  if ((await markThreadRead(actor.id, id)) !== 'ok') return fail(404, 'not_found');
  await logAudit({ actorUserId: actor.id, actionType: 'mail_mark_read', targetType: 'threads', targetId: id, metadata: { ...via } });
  return done({ ok: true });
}
