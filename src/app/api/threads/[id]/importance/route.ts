import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, requireAuth } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { IMPORTANCE_LEVELS } from '@/lib/importance';
import { setThreadsImportance } from '@/lib/importance-server';

const Body = z.object({
  level: z.enum(IMPORTANCE_LEVELS),
  remember_sender: z.boolean().optional().default(false),
});

// PUT /api/threads/:id/importance { level: 'high'|'normal'|'low', remember_sender?: boolean }
// Moves a thread to a tier of 重要度モード by hand. With remember_sender, the mailbox also remembers the sender of its newest
// incoming mail, and that sender's other threads move too. Anyone who may see the mailbox may do it (like the status).
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_level' }, { status: 400 });
  const { level, remember_sender } = parsed.data;

  const t = await prisma.threads.findUnique({ where: { id }, select: { id: true, mailbox_id: true, importance: true } });
  if (!t) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  const canView = await prisma.mailboxes.findFirst({ where: { id: t.mailbox_id, OR: [{ type: 'personal', owner_user_id: session!.userId }, { permissions: { some: { user_id: session!.userId, can_view: true } } }] }, select: { id: true } });
  if (!canView) return NextResponse.json({ error: 'forbidden' }, { status: 403 });

  const result = await setThreadsImportance([t.id], level, session!.userId, remember_sender);
  await logAudit({ actorUserId: session!.userId, actionType: 'change_importance', targetType: 'threads', targetId: t.id, metadata: { old: t.importance, new: level, remember_sender } });
  return NextResponse.json({ ok: true, importance: level, remembered_senders: result.senders });
}
