import { NextRequest, NextResponse } from 'next/server';
import { getSession, requireAuth } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { canViewThread } from '@/lib/rbac';
import { mattermostConfig, usableChannel } from '@/lib/mattermost-channels';
import { buildMattermostPreviewUrl } from '@/lib/mattermost-preview';

// POST /api/threads/[id]/mattermost/discuss
// Posts the thread summary to a Mattermost channel: one the admin registered and this person may use ({ channel_ref_id }),
// or, without one, the mailbox's own channel. It can be pressed again to post to another channel.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);

  // a thread of a mailbox the person may not look at is, to them, not there (its subject, sender and text would be posted to a channel)
  if (!(await canViewThread(session!.userId, id))) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  const thread = await prisma.threads.findUnique({
    where: { id },
    include: {
      mailbox: true,
      messages: { orderBy: { sent_at: 'asc' }, take: 1 }
    }
  });
  if (!thread) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  if (thread.mailbox.type !== 'team') return NextResponse.json({ error: 'personal_mailbox' }, { status: 400 });

  const { channel_ref_id } = await req.json().catch(() => ({}));
  let channelId = thread.mailbox.mattermost_channel_id;
  if (channel_ref_id) {
    // a channel only from the admin's list, and only when this person is allowed to use it
    const ch = await usableChannel(session!.userId, session!.role, String(channel_ref_id));
    if (!ch) return NextResponse.json({ error: 'channel_not_allowed' }, { status: 403 });
    channelId = ch.channel_id;
  }
  if (!channelId) return NextResponse.json({ error: 'no_channel_configured' }, { status: 400 });

  const cfg = await mattermostConfig();
  if (!cfg) return NextResponse.json({ error: 'mattermost_not_configured' }, { status: 400 });
  const cleanBaseUrl = cfg.baseUrl;
  const botToken = cfg.botToken;

  const firstMsg = thread.messages[0];
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
  // Mattermost unfurls this signed URL (OGP). The ordinary /threads/:id URL stays behind the login.
  const threadUrl = buildMattermostPreviewUrl(thread.id, appUrl);

  const text = [
    // The link comes first: Mattermost previews the first URL in a post. A URL inside the subject or the snippet
    // below must not take the preview away from this signed link.
    `**スレッドを開く:** ${threadUrl}`,
    `### 📧 ${thread.subject}`,
    `**メールアカウント:** ${thread.mailbox.display_name}`,
    firstMsg ? `**送信者:** ${firstMsg.from_name ? `${firstMsg.from_name} <${firstMsg.from_email}>` : firstMsg.from_email}` : '',
    firstMsg?.text_body ? `\n---\n${firstMsg.text_body.slice(0, 500)}${firstMsg.text_body.length > 500 ? '…' : ''}` : ''
  ].filter(Boolean).join('\n');

  try {
    const mmRes = await fetch(`${cleanBaseUrl}/api/v4/posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${botToken}` },
      body: JSON.stringify({ channel_id: channelId, message: text })
    });

    if (!mmRes.ok) {
      const errText = await mmRes.text();
      console.error('Mattermost API error:', mmRes.status, errText);
      return NextResponse.json({ error: 'mattermost_api_error', status: mmRes.status }, { status: 500 }); // (the other side's answer stays in the server log)
    }

    const post = await mmRes.json();

    // Record the link
    await prisma.mattermost_links.upsert({
      where: { thread_id: id },
      create: {
        thread_id: id,
        mattermost_channel_id: channelId,
        mattermost_post_id: post.id,
        mattermost_root_post_id: post.id,
        permalink: `${cleanBaseUrl}/_redirect/pl/${post.id}`,
        created_by_user_id: session!.userId
      },
      update: {
        mattermost_channel_id: channelId,
        mattermost_post_id: post.id,
        mattermost_root_post_id: post.id,
        permalink: `${cleanBaseUrl}/_redirect/pl/${post.id}`
      }
    });

    await logAudit({
      actorUserId: session!.userId,
      actionType: 'mm_discuss',
      targetType: 'threads',
      targetId: id,
      metadata: { channel_id: channelId, post_id: post.id }
    });

    return NextResponse.json({ ok: true, permalink: `${cleanBaseUrl}/_redirect/pl/${post.id}` });
  } catch (e: any) {
    console.error('Mattermost fetch failed:', e);
    return NextResponse.json({ error: 'fetch_failed' }, { status: 500 });
  }
}
