import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getSession, requireAuth } from '@/lib/auth';
import { viewableThreadIds } from '@/lib/rbac';
import { buildThreadsWhere } from '@/lib/threads-filter';
import { hiddenTeamMailboxIds } from '@/lib/team-view';
import { sendBulkDeleteApprovalDm } from '@/lib/mattermost-dm';
import { randomUUID } from 'crypto';
import { deleteImapMessagesBulk } from '@/lib/mail/delete-utils';
import { getSetting } from '@/lib/settings';
import { deleteStoredFiles } from '@/lib/attachment-storage';
import { senderAddresses, whitelistUpserts } from '@/lib/spam-whitelist';
import { parseImportanceLevel } from '@/lib/importance';
import { setThreadsImportance } from '@/lib/importance-server';

// POST /api/threads/bulk
export async function POST(req: NextRequest) {
  const session = await getSession();
  requireAuth(session);

  const { action, status: newStatus, ids: rawIds, all, filters, validate_only, importance: rawImportance, remember_sender } = await req.json();
  // action 'importance' (重要度モード): move the threads to one tier by hand, and with remember_sender remember their senders
  const newImportance = parseImportanceLevel(rawImportance);
  if (action === 'importance' && !newImportance) {
    return NextResponse.json({ error: 'invalid_importance' }, { status: 400 });
  }
  // the ids a client names are only the ones in mailboxes the person may look at (the "select all" path is scoped by buildThreadsWhere)
  const ids = Array.isArray(rawIds) ? await viewableThreadIds(session!.userId, rawIds) : rawIds;

  console.log(`[bulk-api] action=${action}, all=${all}, validate_only=${validate_only}, filters.type=${filters?.type}`);

  if (!action) {
    return NextResponse.json({ error: 'missing_action' }, { status: 400 });
  }

  // "select all" in the 共有メール view means what is on screen: one mailbox (a chip), or all but the ones the person left out
  const hiddenIds = filters?.type === 'team' && !filters?.q && !filters?.mailbox_id ? await hiddenTeamMailboxIds(session!.userId) : [];
  const where = buildThreadsWhere({
    session,
    mailboxId: filters?.type === 'team' ? filters?.mailbox_id || undefined : undefined,
    hiddenMailboxIds: hiddenIds,
    status: filters?.status,
    type: filters?.type,
    q: filters?.q,
    mine: filters?.mine === '1',
    unread: filters?.unread === '1',
    sent: filters?.sent === '1',
    assigned: filters?.assigned === '1'
  });

  // Security Check: Approval required for deleting > X% of any team mailbox's active emails
  // (also when threads are named one by one, whatever `filters.type` says: otherwise a client could skip the check by leaving the filter out)
  if (action === 'delete' && (filters?.type === 'team' || (!all && Array.isArray(ids) && ids.length > 0))) {
    console.log('[bulk-delete-check] Protected path active');
    
    // 1. Identify which mailboxes are affected
    let affectedMailboxIds: string[] = [];
    if (all) {
      const mailboxes = await prisma.mailboxes.findMany({
        where: {
          type: 'team',
          permissions: { some: { user_id: session!.userId, can_view: true } }
        },
        select: { id: true }
      });
      affectedMailboxIds = filters?.mailbox_id ? mailboxes.filter(m => m.id === filters.mailbox_id).map(m => m.id) : mailboxes.filter(m => !hiddenIds.includes(m.id)).map(m => m.id);
    } else if (Array.isArray(ids) && ids.length > 0) {
      const threads = await prisma.threads.findMany({
        where: { id: { in: ids }, mailbox: { type: 'team' } },
        select: { mailbox_id: true },
        distinct: ['mailbox_id']
      });
      affectedMailboxIds = threads.map(t => t.mailbox_id);
    }
    
    // 2. Check each affected mailbox for threshold
    let exceedsThreshold = false;
    let totalTargetCount = 0;

    const thresholdSetting = await getSetting('BULK_DELETE_THRESHOLD');
    const threshold = thresholdSetting ? parseFloat(thresholdSetting) : 0.3;

    for (const mid of affectedMailboxIds) {
      const mailboxTotal = await prisma.threads.count({
        where: { 
          mailbox_id: mid, 
          visibility: { none: { user_id: session!.userId, is_hidden: true } }
        }
      });
      
      if (mailboxTotal === 0) continue;

      let mailboxTarget = 0;
      if (all) {
        mailboxTarget = await prisma.threads.count({ 
          where: { ...where, mailbox_id: mid } 
        });
      } else if (Array.isArray(ids)) {
        mailboxTarget = await prisma.threads.count({
          where: { id: { in: ids }, mailbox_id: mid }
        });
      }

      totalTargetCount += mailboxTarget;
      const ratio = mailboxTarget / mailboxTotal;
      
      console.log(`[bulk-delete-check] Mailbox ${mid}: target=${mailboxTarget}, total=${mailboxTotal}, ratio=${ratio.toFixed(4)}, threshold=${threshold}`);

      if (ratio >= threshold) {
        exceedsThreshold = true;
      }
    }

    if (exceedsThreshold) {
      if (validate_only) {
        return NextResponse.json({ 
          ok: false, 
          error: 'approval_required_warning',
          message: `削除対象の ${totalTargetCount} 件の中に、メールボックスの${Math.round(threshold * 100)}%を超える大量削除が含まれています。実行には管理者の承認が必要ですが、リクエストを送信しますか？`
        });
      }

      const approvalId = randomUUID();
      await (prisma as any).pending_bulk_actions.create({
        data: {
          id: approvalId,
          user_id: session!.userId,
          action: 'delete',
          filters_json: JSON.stringify({ ...filters, ...(hiddenIds.length > 0 ? { hidden_mailbox_ids: hiddenIds } : {}) }), // what was on screen then
          count: totalTargetCount,
          expires_at: new Date(Date.now() + 5 * 60 * 1000) // 5m
        }
      });

      const admins = await prisma.users.findMany({
        where: { role: 'admin' },
        select: { id: true, email: true }
      });

      const user = await prisma.users.findUnique({ where: { id: session!.userId }, select: { name: true } });

      for (const admin of admins) {
        await sendBulkDeleteApprovalDm(admin.id, admin.email, user?.name || '不明', totalTargetCount, approvalId).catch((e) => {
          console.error('[bulk-delete] MM notification failed', admin.email, e);
        });
      }

      return NextResponse.json({ 
        ok: false, 
        error: 'approval_required', 
        count: totalTargetCount,
        message: `削除リクエスト（${totalTargetCount}件）が送信されました。管理者の承認後に実行されます。`
      });
    }
  }

  // Actual execution logic below
  let threadIds: string[] = [];

  if (all && filters) {
    const threads = await prisma.threads.findMany({
      where,
      select: { id: true }
    });
    threadIds = threads.map(t => t.id);
  } else if (Array.isArray(ids)) {
    threadIds = ids;
  }

  if (threadIds.length === 0) {
    return NextResponse.json({ ok: true, count: 0 });
  }

  // Perform action in chunks
  const CHUNK_SIZE = 100;
  for (let i = 0; i < threadIds.length; i += CHUNK_SIZE) {
    const chunk = threadIds.slice(i, i + CHUNK_SIZE);

    if (action === 'read') {
      await Promise.all(chunk.map(async (id) => {
        await prisma.thread_reads.upsert({
          where: { thread_id_user_id: { thread_id: id, user_id: session!.userId } },
          create: { thread_id: id, user_id: session!.userId },
          update: { last_read_at: new Date() }
        });
        const t = await prisma.threads.findUnique({ where: { id }, select: { mailbox: { select: { type: true } } } });
        if (t?.mailbox.type === 'personal') {
          await prisma.threads.update({ where: { id }, data: { unread_count: 0 } });
        }
      }));
    } else if (action === 'unread') {
      await Promise.all(chunk.map(async (id) => {
        await prisma.thread_reads.deleteMany({
          where: { thread_id: id, user_id: session!.userId }
        });
        const t = await prisma.threads.findUnique({ where: { id }, select: { mailbox: { select: { type: true } } } });
        if (t?.mailbox.type === 'personal') {
          await prisma.threads.update({ where: { id }, data: { unread_count: 1 } });
        }
      }));
    } else if (action === 'importance' && newImportance) {
      await setThreadsImportance(chunk, newImportance, session!.userId, remember_sender === true);
    } else if (action === 'status' && newStatus) {
      await prisma.threads.updateMany({
        where: { id: { in: chunk } },
        data: { status: newStatus }
      });
    } else if (action === 'spam') {
      await prisma.threads.updateMany({
        where: { id: { in: chunk } },
        data: { is_spam: true, spam_reason: 'manual', spam_flagged_at: new Date() }
      });
      // Blocklist every incoming sender on each thread, not just the first one
      const senderRows = await prisma.messages.findMany({
        where: { thread_id: { in: chunk }, direction: 'incoming' },
        select: { from_email: true }
      });
      const uniqueAddresses = [...new Set(senderRows.map(r => r.from_email.toLowerCase()).filter(Boolean))];
      await Promise.all(uniqueAddresses.map(address =>
        prisma.spam_senders.upsert({
          where: { type_address: { type: 'blocklist', address } },
          create: { type: 'blocklist', address, note: '手動マーク', created_by_id: session!.userId },
          update: {}
        })
      ));
    } else if (action === 'unspam') {
      await prisma.threads.updateMany({
        where: { id: { in: chunk } },
        data: { is_spam: false, spam_reason: null, spam_flagged_at: null }
      });
      // These threads' incoming senders leave the blocklist and go on the whitelist (same as the single 「迷惑メールでない」)
      const senderRows = await prisma.messages.findMany({
        where: { thread_id: { in: chunk }, direction: 'incoming' },
        select: { from_email: true }
      });
      const uniqueAddresses = senderAddresses(senderRows);
      if (uniqueAddresses.length > 0) {
        await prisma.$transaction([
          prisma.spam_senders.deleteMany({
            where: { type: 'blocklist', address: { in: uniqueAddresses } }
          }),
          ...whitelistUpserts(uniqueAddresses, session!.userId)
        ]);
      }
    } else if (action === 'delete') {
      const threadsToDelete = await prisma.threads.findMany({
        where: { id: { in: chunk } },
        include: {
          mailbox: { include: { credentials: true } },
          messages: { select: { imap_uid: true } }
        }
      });

      for (const t of threadsToDelete) {
        const id = t.id;
        const imapUids = t.messages.map(m => m.imap_uid).filter((u): u is number => u !== null);
        const eventIds = (await prisma.notification_events.findMany({ where: { thread_id: id }, select: { id: true } })).map(e => e.id);
        // draft_attachments rows cascade with their draft, but the files on disk don't
        const draftFiles = await prisma.draft_attachments.findMany({
          where: { draft: { thread_id: id } },
          select: { storage_key: true },
        });

        await prisma.$transaction([
          prisma.notification_deliveries.deleteMany({ where: { notification_event_id: { in: eventIds } } }),
          prisma.drafts.deleteMany({ where: { thread_id: id } }),
          prisma.notification_events.deleteMany({ where: { thread_id: id } }),
          prisma.mattermost_notifications.deleteMany({ where: { thread_id: id } }),
          prisma.mattermost_forwards.deleteMany({ where: { thread_id: id } }),
          prisma.mattermost_links.deleteMany({ where: { thread_id: id } }),
          prisma.thread_visibility.deleteMany({ where: { thread_id: id } }),
          prisma.thread_reads.deleteMany({ where: { thread_id: id } }),
          prisma.thread_state_history.deleteMany({ where: { thread_id: id } }),
          prisma.thread_assignments.deleteMany({ where: { thread_id: id } }),
          prisma.message_sends.deleteMany({ where: { thread_id: id } }),
          prisma.attachments.deleteMany({ where: { message: { thread_id: id } } }),
          prisma.messages.deleteMany({ where: { thread_id: id } }),
          prisma.threads.delete({ where: { id } }),
        ]);

        await deleteStoredFiles(draftFiles.map(f => f.storage_key));

        if (t.mailbox.credentials && imapUids.length > 0) {
          deleteImapMessagesBulk(t.mailbox.credentials, imapUids).catch(() => {});
        }
      }
    }
  }

  return NextResponse.json({ ok: true, count: threadIds.length });
}
