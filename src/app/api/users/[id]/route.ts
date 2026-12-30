import { NextRequest, NextResponse } from 'next/server';
import { recentAuthOrResponse } from '@/lib/reauth';
import { prisma } from '@/lib/db';
import { getSession, requireAuth } from '@/lib/auth';
import { hashPassword } from '@/lib/password';
import { passwordProblem } from '@/lib/password-policy';
import { revokeUserSessions } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { endSsoOfUser } from '@/lib/sso-server';
import { forgetAvatar } from '@/lib/avatar';
import { deleteStoredFiles } from '@/lib/attachment-storage';
import { normalizeFeatureSettings, type FeatureSettings } from '@/lib/features';
import { z } from 'zod';

// PUT /api/users/[id] - edit user (admin only)
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);

  const actor = await prisma.users.findUnique({ where: { id: session.userId } });
  if (actor?.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  { const stale = await recentAuthOrResponse(); if (stale) return stale; } // high-risk: a recent proof of who is asking (lib/reauth.ts)

  const schema = z.object({
    name: z.string().min(1).optional(),
    email: z.string().email().optional(),
    role: z.enum(['user', 'admin']).optional(),
    // 使える機能のまとまり（docs/38）
    feature_preset: z.string().max(20).optional(),
    feature_disabled: z.array(z.string().max(20)).max(20).optional(),
    password: z.string().min(1).max(200).optional(),
    mattermost_user_id: z.string().nullable().optional(),
  });

  const body = await req.json().catch(() => ({}));
  const result = schema.safeParse(body);
  if (!result.success) {
    return NextResponse.json({ error: 'bad_request', details: result.error.format() }, { status: 400 });
  }
  const input = result.data;

  const data: Record<string, unknown> = {};
  if (input.name) data.name = input.name;
  if (input.email) {
    // Check for email uniqueness manually to provide better error
    const existing = await prisma.users.findUnique({ where: { email: input.email } });
    if (existing && existing.id !== id) {
      return NextResponse.json({ error: 'email_already_exists' }, { status: 400 });
    }
    data.email = input.email;
  }
  if (input.role) data.role = input.role;
  if (input.feature_preset !== undefined || input.feature_disabled !== undefined) {
    // 片方だけ送られたときは、いまの値と組み合わせて保存する
    const current = await prisma.users.findUnique({ where: { id }, select: { feature_preset: true, feature_disabled: true } });
    if (!current) return NextResponse.json({ error: 'not_found' }, { status: 404 });
    const next: FeatureSettings | null = normalizeFeatureSettings({
      feature_preset: input.feature_preset ?? current.feature_preset,
      feature_disabled: input.feature_disabled ?? current.feature_disabled,
    });
    if (!next) return NextResponse.json({ error: 'invalid_features' }, { status: 400 });
    data.feature_preset = next.feature_preset;
    data.feature_disabled = next.feature_disabled;
  }
  if (input.password) {
    const target = await prisma.users.findUnique({ where: { id }, select: { email: true, name: true } });
    const weak = passwordProblem(input.password, { email: input.email ?? target?.email, name: input.name ?? target?.name });
    if (weak) return NextResponse.json({ error: 'password_weak', message: weak }, { status: 400 });
    data.password_hash = await hashPassword(input.password);
  }
  
  const mattermostIdChanged = 'mattermost_user_id' in input;
  if (mattermostIdChanged) data.mattermost_user_id = input.mattermost_user_id || null;

  try {
    const updated = await prisma.users.update({ where: { id }, data });
    // a password set by an admin ends the person's sessions (they may have been opened with the old one)
    if (data.password_hash && id !== session.userId) await revokeUserSessions(id);

    // Clear the kept picture (memory and database) so the new Mattermost ID's image is fetched immediately
    if (mattermostIdChanged) await forgetAvatar(id);

    await logAudit({
      actorUserId: session.userId,
      actionType: 'update_user',
      targetType: 'users',
      targetId: id,
      metadata: { fields: Object.keys(data) }
    });

    return NextResponse.json({ ok: true, id: updated.id });
  } catch (e: any) {
    console.error('Update user error:', e);
    return NextResponse.json({ error: 'internal_error' }, { status: 500 });
  }
}

// DELETE /api/users/[id] - delete user (admin only, cannot delete self)
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  requireAuth(session);

  const actor = await prisma.users.findUnique({ where: { id: session.userId } });
  if (actor?.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  { const stale = await recentAuthOrResponse(); if (stale) return stale; } // high-risk: a recent proof of who is asking (lib/reauth.ts)

  if (id === session.userId) {
    return NextResponse.json({ error: 'cannot_delete_self' }, { status: 400 });
  }

  const target = await prisma.users.findUnique({ where: { id } });
  if (!target) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  await logAudit({
    actorUserId: session.userId,
    actionType: 'delete_user',
    targetType: 'users',
    targetId: id,
    metadata: { email: target.email }
  });

  // draft_attachments rows cascade with their draft, but the files on disk don't
  const draftFiles = await prisma.draft_attachments.findMany({
    where: { draft: { user_id: id } },
    select: { storage_key: true },
  });

  // Same for expense receipts (the claims cascade with the user)
  const receiptFiles = await prisma.expense_receipts.findMany({
    where: { claim: { user_id: id } },
    select: { storage_key: true },
  });

  // ...and for payment request invoices
  const paymentFiles = await prisma.payment_documents.findMany({
    where: { request: { user_id: id } },
    select: { storage_key: true },
  });

  // the in-house apps are told before the logins there disappear with the person (docs/40)
  await endSsoOfUser(id, 'user_deleted');

  // Nullify relations before delete to avoid FK constraint errors
  await prisma.$transaction([
    prisma.threads.updateMany({ where: { assigned_user_id: id }, data: { assigned_user_id: null } }),
    prisma.threads.updateMany({ where: { last_replied_by_user_id: id }, data: { last_replied_by_user_id: null } }),
    prisma.mailboxes.updateMany({ where: { owner_user_id: id }, data: { owner_user_id: null } }),
    prisma.mailbox_permissions.deleteMany({ where: { user_id: id } }),
    prisma.push_subscriptions.deleteMany({ where: { user_id: id } }),
    prisma.thread_visibility.deleteMany({ where: { user_id: id } }),
    prisma.drafts.deleteMany({ where: { user_id: id } }),
    prisma.users.delete({ where: { id } }),
  ]);

  await deleteStoredFiles([...draftFiles, ...receiptFiles, ...paymentFiles].map(f => f.storage_key));

  return NextResponse.json({ ok: true });
}
