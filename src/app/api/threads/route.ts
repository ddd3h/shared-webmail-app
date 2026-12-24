import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { getSession, requireAuth } from '@/lib/auth';
import { buildThreadsWhere, queryText, queryWithoutText } from '@/lib/threads-filter';
import { findSimilarThreads } from '@/lib/semantic-search';
import { hiddenTeamMailboxIds } from '@/lib/team-view';
import { parseImportanceLevel } from '@/lib/importance';

const PAGE_LIMIT = 50;
// a 重要度モード panel grows 20 rows at a time, up to this many
const MAX_LIMIT = 200;

const THREAD_SELECT = {
  id: true,
  subject: true,
  status: true,
  last_message_at: true,
  unread_count: true,
  importance: true,
  importance_reason: true,
  mailbox: { select: { id: true, display_name: true, type: true } },
  assigned_user: { select: { id: true, name: true, mattermost_user_id: true } },
  last_replied_by: { select: { name: true } },
  mattermost: { select: { id: true } },
  messages: {
    take: 1,
    orderBy: { sent_at: 'asc' },
    select: { from_email: true, from_name: true }
  },
  reads: {
    select: {
      last_read_at: true,
      user_id: true,
      user: { select: { id: true, name: true, mattermost_user_id: true } }
    }
  }
} satisfies Prisma.threadsSelect;

type ThreadRow = Prisma.threadsGetPayload<{ select: typeof THREAD_SELECT }>;

// GET /api/threads?status=open&type=team&q=keyword&mine=1&unread=1&cursor=<ISO>&cursor_id=<id>
// semantic=1 (with free words in q) also lists the threads close in meaning to those words, after the keyword hits.
// importance=high|normal|low lists one tier of 重要度モード; limit=1..200 sets the page size (a panel shows 20, 40, ... rows).
export async function GET(req: NextRequest) {
  const session = await getSession();
  requireAuth(session);

  const url = new URL(req.url);
  const status = url.searchParams.get('status') || undefined;
  const type = url.searchParams.get('type') || undefined;
  const q = url.searchParams.get('q') || undefined;
  const mine = url.searchParams.get('mine') === '1';
  const unread = url.searchParams.get('unread') === '1';
  const sent = url.searchParams.get('sent') === '1';
  const assigned = url.searchParams.get('assigned') === '1';
  const spam = url.searchParams.get('spam') === '1';
  const semantic = url.searchParams.get('semantic') === '1';
  const mailboxId = url.searchParams.get('mailbox_id') || undefined;
  const cursorLast = url.searchParams.get('cursor') || undefined;
  const cursorId = url.searchParams.get('cursor_id') || undefined;
  const importance = parseImportanceLevel(url.searchParams.get('importance')) ?? undefined;
  const limitParam = parseInt(url.searchParams.get('limit') || '', 10);
  const pageLimit = Number.isFinite(limitParam) ? Math.min(Math.max(limitParam, 1), MAX_LIMIT) : PAGE_LIMIT;

  let teamUnreadIds: string[] | undefined;
  if (unread && type === 'team') {
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT t.id FROM threads t
      LEFT JOIN thread_reads r ON t.id = r.thread_id AND r.user_id = ${session!.userId}
      WHERE (r.id IS NULL OR t.last_message_at > r.last_read_at)
    `;
    teamUnreadIds = rows.map(r => r.id);
  }

  // the 共有メール list leaves out the mailboxes the person chose not to see; a search looks everywhere
  const hiddenMailboxIds = type === 'team' && !q && !mailboxId ? await hiddenTeamMailboxIds(session!.userId) : undefined;
  const filterParams = { session, status, type, mine, unread, sent, assigned, teamUnreadIds, spam, mailboxId: type === 'team' ? mailboxId : undefined, hiddenMailboxIds, importance };
  const threadsWhere = buildThreadsWhere({ ...filterParams, q });

  // relationLoadStrategy 'query': the 50 threads first, then their relations by id. With 'join' (the default here) Postgres builds the
  // relations (first sender, readers, ...) of EVERY thread that matches before it keeps the newest 50: 3 s for the team list in prod
  // (2026-11, ~3,000 team threads), 20 ms this way.
  const threads = await prisma.threads.findMany({
    relationLoadStrategy: 'query',
    where: threadsWhere,
    orderBy: [{ last_message_at: 'desc' }, { id: 'desc' }],
    // For cursor pagination: use last_message_at + id as composite cursor
    ...(cursorLast && cursorId ? {
      cursor: { id: cursorId },
      skip: 1,
    } : {}),
    // Always fetch one extra to detect next page
    take: pageLimit + 1,
    select: THREAD_SELECT,
  });

  const toItem = (t: ThreadRow) => {
    // For team threads: unread = no read record OR last_message_at > last_read_at
    const userRead = t.reads.find(r => r.user_id === session!.userId);
    const isUnreadForUser = t.mailbox.type === 'team'
      ? (!userRead || t.last_message_at > userRead.last_read_at)
      : t.unread_count > 0;

    // Readers: users who have read (for team mail)
    const readers = t.mailbox.type === 'team'
      ? t.reads
          .filter(r => !(!r.user_id || (t.last_message_at > r.last_read_at)))
          .map(r => ({ id: r.user.id, name: r.user.name, mattermost_user_id: r.user.mattermost_user_id }))
      : [];

    return {
      id: t.id,
      subject: t.subject,
      status: t.status,
      last: t.last_message_at,
      unread_count: isUnreadForUser ? 1 : 0,
      importance: t.importance,
      importance_reason: t.importance_reason,
      mailbox: t.mailbox.display_name,
      mailbox_type: t.mailbox.type,
      mailbox_id: t.mailbox.id,
      assigned: t.assigned_user?.name || null, // for pages that were opened before assigned_user was added here
      assigned_user: t.assigned_user ? { id: t.assigned_user.id, name: t.assigned_user.name, has_picture: !!t.assigned_user.mattermost_user_id } : null,
      last_replied_by: t.last_replied_by?.name || null,
      has_mattermost: !!t.mattermost,
      from_email: t.messages[0]?.from_email || null,
      from_name: t.messages[0]?.from_name || null,
      readers
    };
  };

  const items = threads.map(toItem);

  let finalItems = unread ? items.filter(i => i.unread_count > 0) : items;

  // Cursor-based pagination applies to all tabs
  let nextCursor: { last: string; id: string } | null = null;
  if (finalItems.length > pageLimit) {
    finalItems = finalItems.slice(0, pageLimit);
    const lastItem = finalItems[finalItems.length - 1];
    nextCursor = { last: (lastItem.last as unknown as Date).toISOString(), id: lastItem.id };
  }

  // Semantic search: threads that do not contain the words but are about the same thing, best match first.
  // The other filters (from:, status:, ...) still apply; the keyword hits are not repeated.
  type SemanticItem = ReturnType<typeof toItem> & { match: 'semantic'; score: number };
  let semanticItems: SemanticItem[] = [];
  let semanticUsed: boolean | undefined;
  const words = q ? queryText(q) : '';
  if (semantic && words && !cursorLast) {
    const narrowed = buildThreadsWhere({ ...filterParams, q: queryWithoutText(q!) || undefined });
    const hits = await findSimilarThreads({ AND: [narrowed, { NOT: threadsWhere }] }, words);
    semanticUsed = hits !== null;
    if (hits && hits.length > 0) {
      const rows = await prisma.threads.findMany({ relationLoadStrategy: 'query', where: { id: { in: hits.map(h => h.id) } }, select: THREAD_SELECT });
      const byId = new Map(rows.map(r => [r.id, r]));
      semanticItems = hits.flatMap(h => {
        const row = byId.get(h.id);
        return row ? [{ ...toItem(row), match: 'semantic' as const, score: Math.round(h.score * 100) / 100 }] : [];
      });
    }
  }

  // Check which threads have a saved draft by the current user
  const draftedThreadIds = new Set(
    (await prisma.drafts.findMany({
      where: { user_id: session!.userId, thread_id: { in: [...finalItems, ...semanticItems].map(i => i.id) } },
      select: { thread_id: true }
    })).map(d => d.thread_id).filter((tid): tid is string => tid !== null)
  );

  const withDraft = <T extends { id: string }>(list: T[]) => list.map(i => ({ ...i, has_draft: draftedThreadIds.has(i.id) }));

  // Also return total count for 'Select all' UI. A first page that is not full already holds every match: counting would read
  // every mail body of a search a second time.
  const allOnThisPage = !cursorLast && threads.length <= pageLimit;
  const totalCount = (allOnThisPage ? threads.length : await prisma.threads.count({ where: threadsWhere })) + semanticItems.length;

  return NextResponse.json({
    items: [...withDraft(finalItems), ...withDraft(semanticItems)],
    nextCursor,
    totalCount,
    ...(semanticUsed === undefined ? {} : { semantic: { used: semanticUsed, count: semanticItems.length } }),
  });
}
