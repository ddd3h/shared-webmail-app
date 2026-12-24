import { NextRequest, NextResponse } from 'next/server';
import { recentAuthOrResponse } from '@/lib/reauth';
import { prisma } from '@/lib/db';
import { getSession, requireAuth } from '@/lib/auth';
import { hashPassword } from '@/lib/password';
import { passwordProblem } from '@/lib/password-policy';
import { normalizeFeatureSettings } from '@/lib/features';
import { z } from 'zod';

export async function GET(req: NextRequest) {
  const session = await getSession();
  requireAuth(session);

  const mailboxId = new URL(req.url).searchParams.get('mailbox_id');

  const users = await prisma.users.findMany({
    where: mailboxId
      ? { mailbox_permissions: { some: { mailbox_id: mailboxId, can_reply: true } } }
      : undefined,
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      feature_preset: true,
      feature_disabled: true,
      mattermost_user_id: true,
      mattermost_link_status: true,
      created_at: true
    },
    orderBy: { created_at: 'asc' }
  });
  return NextResponse.json({ items: users });
}

// POST - create user (admin only)
export async function POST(req: NextRequest) {
  const session = await getSession();
  requireAuth(session);

  const actor = await prisma.users.findUnique({ where: { id: session!.userId } });
  if (actor?.role !== 'admin') {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  { const stale = await recentAuthOrResponse(); if (stale) return stale; } // high-risk: a recent proof of who is asking (lib/reauth.ts)

  const schema = z.object({
    name: z.string().min(1),
    email: z.string().email(),
    password: z.string().min(1).max(200),
    role: z.enum(['user', 'admin']).default('user'),
    // 使える機能のまとまり（docs/38）。省略時は「すべて」
    feature_preset: z.string().max(20).optional(),
    feature_disabled: z.array(z.string().max(20)).max(20).optional(),
    mattermost_user_id: z.string().nullable().optional()
  });

  const body = await req.json().catch(() => ({}));
  const result = schema.safeParse(body);
  if (!result.success) {
    return NextResponse.json({ error: 'bad_request', details: result.error.format() }, { status: 400 });
  }
  const input = result.data;
  const features = normalizeFeatureSettings({ feature_preset: input.feature_preset, feature_disabled: input.feature_disabled });
  if (!features) return NextResponse.json({ error: 'invalid_features' }, { status: 400 });
  const weak = passwordProblem(input.password, { email: input.email, name: input.name });
  if (weak) return NextResponse.json({ error: 'password_weak', message: weak }, { status: 400 });

  // Check for email uniqueness
  const existing = await prisma.users.findUnique({ where: { email: input.email } });
  if (existing) {
    return NextResponse.json({ error: 'email_already_exists' }, { status: 400 });
  }

  const hash = await hashPassword(input.password);

  const signatureTemplate = process.env.DEFAULT_SIGNATURE_TEMPLATE || `───────────────\n{{name}}\nChart株式会社\n\n〒350-0054\n埼玉県川越市三久保町15-2（3F）\nEmail: {{email}}\n───────────────`;
  const defaultSignature = signatureTemplate
    .replace(/\\n/g, '\n') // Handle escaped newlines in env
    .replace('{{name}}', input.name)
    .replace('{{email}}', input.email);

  const user = await prisma.users.create({
    data: {
      name: input.name,
      email: input.email,
      password_hash: hash,
      role: input.role,
      feature_preset: features.feature_preset,
      feature_disabled: features.feature_disabled,
      mattermost_user_id: input.mattermost_user_id || null,
      signature: defaultSignature
    }
  });

  return NextResponse.json({ id: user.id }, { status: 201 });
}
