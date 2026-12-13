import { NextRequest, NextResponse } from 'next/server';
import { recentAuthOrResponse } from '@/lib/reauth';
import { getAllSettings, MANAGED_SETTING_KEYS, SECRET_SETTING_KEYS, type AppSettingKey } from '@/lib/settings';
import { adminActor, forbidden } from '@/lib/finance-guard';
import { prisma } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { writeEnvValues } from '@/lib/env-file';
import { recordSecurityEvent } from '@/lib/security-events';
import { loadNotifyConfig, sendNotificationEmail } from '@/lib/notify-mail';
import { getClientIp } from '@/lib/rate-limit';

const NOTIFY_KEYS = ['NOTIFY_SMTP_HOST', 'NOTIFY_SMTP_PORT', 'NOTIFY_SMTP_SECURE', 'NOTIFY_SMTP_USER', 'NOTIFY_SMTP_PASS', 'NOTIFY_FROM_EMAIL', 'NOTIFY_ADMIN_EMAIL'];
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export async function GET() {
  if (!(await adminActor())) return forbidden();

  const dbRows = await getAllSettings();
  const dbMap = new Map(dbRows.map(r => [r.key, r]));

  const items: { key: string; value: string; isSecret: boolean }[] = MANAGED_SETTING_KEYS.map(key => {
    const row = dbMap.get(key);
    const isSecret = SECRET_SETTING_KEYS.has(key as AppSettingKey) || !!row?.is_secret;
    // The admin screen's value (app_settings) wins; .env is the fallback when nothing was saved yet.
    const value = (row?.value || process.env[key]) || '';
    return {
      key,
      value: isSecret && value ? '••••••' : value,
      isSecret,
    };
  });

  // Also include any DB rows not in MANAGED_SETTING_KEYS (e.g. legacy entries)
  for (const row of dbRows) {
    if (!(MANAGED_SETTING_KEYS as string[]).includes(row.key)) {
      items.push({ key: row.key, value: row.is_secret ? '••••••' : row.value, isSecret: row.is_secret });
    }
  }

  return NextResponse.json({ items });
}

export async function PUT(req: NextRequest) {
  const actor = await adminActor();
  if (!actor) return forbidden();
  { const stale = await recentAuthOrResponse(); if (stale) return stale; } // high-risk: a recent proof of who is asking (lib/reauth.ts)
  const body = await req.json().catch(() => ({}));
  const updates = Array.isArray(body.updates) ? body.updates : [];

  // Only the settings this screen manages (or ones that are already stored): a key named by the caller is not a way to write ANY value into the server's
  // environment file (NODE_OPTIONS, SESSION_SECRET ... ), and a value cannot carry a line break (it would start a new line of that file).
  const existingRows = await prisma.app_settings.findMany({ select: { key: true, value: true } });
  const known = new Set<string>([...MANAGED_SETTING_KEYS, ...existingRows.map(r => r.key)]);
  const bad = updates.filter((u: { key?: unknown; value?: unknown }) => u && (typeof u.key !== 'string' || !/^[A-Z][A-Z0-9_]{1,63}$/.test(u.key) || !known.has(u.key) || (typeof u.value === 'string' && (/[\r\n\0]/.test(u.value) || u.value.length > 10_000))));
  if (bad.length > 0) return NextResponse.json({ error: 'invalid_setting', keys: bad.map((u: { key?: unknown }) => String(u.key).slice(0, 64)) }, { status: 400 });

  const oldMap = new Map(existingRows.map(r => [r.key, r.value]));
  const oldNotify = (key: string) => oldMap.get(key) || process.env[key] || '';
  const newNotify = (key: string) => {
    const u = updates.find((x: { key?: unknown; value?: unknown; isSecret?: unknown }) => x?.key === key);
    if (!u || typeof u.value !== 'string') return oldNotify(key);
    // Known secret keys are masked on the server, regardless of what the client says.
    const isSecret = SECRET_SETTING_KEYS.has(key as AppSettingKey) || !!u.isSecret;
    if (isSecret && (u.value === '••••••' || u.value === '(generated)')) return oldNotify(key);
    return u.value;
  };
  const changedNotify = NOTIFY_KEYS.filter(k => oldNotify(k) !== newNotify(k));
  // Read the OLD notification configuration before the transaction, so a warning about a change
  // can go through the SMTP account that was working before (a mistyped new host must not swallow it).
  const oldNotifyConfig = changedNotify.length > 0 ? await loadNotifyConfig() : null;
  const envUpdates: Record<string, string> = {};

  // all the changes in one batch (one round trip, all or nothing) instead of one request after another
  const writes: ReturnType<typeof prisma.app_settings.upsert>[] = [];
  for (const u of updates) {
    if (!u?.key || typeof u.value !== 'string') continue;
    // Known secret keys are masked on the server, regardless of what the client says.
    const isSecret = SECRET_SETTING_KEYS.has(u.key as AppSettingKey) || !!u.isSecret;
    // Skip masked/placeholder values — unchanged secrets
    if (isSecret && (u.value === '••••••' || u.value === '(generated)')) continue;
    writes.push(prisma.app_settings.upsert({
      where: { key: u.key },
      create: { key: u.key, value: u.value, is_secret: isSecret, updated_by: actor.id },
      update: { value: u.value, is_secret: isSecret, updated_by: actor.id },
    }));
    envUpdates[u.key] = u.value;
  }
  if (writes.length > 0) await prisma.$transaction(writes);

  // Sync to .env file (fire-and-forget style, don't fail the request if this errors)
  if (Object.keys(envUpdates).length > 0) {
    try {
      writeEnvValues(envUpdates);
    } catch (e) {
      console.error('[settings] Failed to write .env:', e);
    }
  }

  // Changing where security notifications go is a change to the defences themselves. Record it loudly
  // and tell the old address too, so a stolen admin account cannot quietly redirect the alerts.
  const oldTo = oldNotify('NOTIFY_ADMIN_EMAIL');
  const newTo = newNotify('NOTIFY_ADMIN_EMAIL');
  const ip = getClientIp(req);
  if (changedNotify.length > 0) {
    const actorUser = await prisma.users.findUnique({ where: { id: actor.id }, select: { name: true, email: true } }).catch(() => null);
    await recordSecurityEvent({
      type: 'notification_settings_changed',
      severity: 'alert',
      ip,
      userId: actor.id,
      email: actorUser?.email ?? null,
      detail: { changed_keys: changedNotify, before_to: oldTo || null, after_to: newTo || null },
    });
    if (oldTo || newTo) {
      const targets = [...new Set([oldTo, newTo].filter(Boolean))];
      const when = new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
      const base = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/+$/, '');
      const html = `<div style="font-family:sans-serif;max-width:600px">
<h2 style="color:#b91c1c">⚠️ 管理者通知の設定が変更されました</h2>
<p>セキュリティ通知の通知先またはSMTPの設定が変更されました。心当たりがない場合は、管理者アカウントの侵害を疑ってください。</p>
<table style="border-collapse:collapse;font-size:14px">
<tr><td style="padding:6px 12px;color:#6b7280">日時</td><td><strong>${esc(when)}</strong></td></tr>
<tr><td style="padding:6px 12px;color:#6b7280">変更した管理者</td><td>${esc(actorUser?.name ?? actor.id)}${actorUser?.email ? ` &lt;${esc(actorUser.email)}&gt;` : ''}</td></tr>
<tr><td style="padding:6px 12px;color:#6b7280">接続元IP</td><td style="font-family:monospace">${esc(ip || '不明')}</td></tr>
<tr><td style="padding:6px 12px;color:#6b7280">変更された設定</td><td style="font-family:monospace">${esc(changedNotify.join(', '))}</td></tr>
<tr><td style="padding:6px 12px;color:#6b7280">通知先（変更前）</td><td>${esc(oldTo || '未設定')}</td></tr>
<tr><td style="padding:6px 12px;color:#6b7280">通知先（変更後）</td><td>${esc(newTo || '未設定')}</td></tr>
</table>
<p style="margin-top:16px;padding:12px;background:#fef2f2;border:1px solid #fecaca;border-radius:6px;font-size:13px;color:#991b1b">
<strong>心当たりがない場合:</strong> 管理者アカウントのパスワード変更、全端末のログアウト、<code>.env</code> の NOTIFY_* の確認を行ってください。</p>
${base ? `<p><a href="${esc(base)}/admin/settings">管理画面のシステム設定を開く</a></p>` : ''}
<p style="font-size:12px;color:#9ca3af">このメールは、通知設定の変更を検知して自動送信しています。</p>
</div>`;
      // Send separately: a mistyped NEW address must not stop the warning from reaching the OLD one.
      for (const target of targets) {
        try {
          await sendNotificationEmail('[セキュリティ警告] 管理者通知の設定が変更されました', html, { to: target, config: oldNotifyConfig ?? undefined });
        } catch (e) {
          console.error('[settings] notification-change mail failed', target, e);
        }
      }
    }
  }

  await logAudit({
    actorUserId: actor.id,
    actionType: 'admin_settings_update',
    targetType: 'app_settings',
    metadata: {
      count: updates.length,
      ...(changedNotify.length > 0 ? { notify_changed: changedNotify, before_to: oldTo || null, after_to: newTo || null, ip } : {}),
    },
  });
  return NextResponse.json({ ok: true });
}
