import { NextResponse } from 'next/server';
import { adminActor, forbidden } from '@/lib/finance-guard';
import { recentAuthOrResponse } from '@/lib/reauth';
import { logAudit } from '@/lib/audit';
import { checkRateLimit } from '@/lib/rate-limit';
import { getNotifyConfigStatus, sendNotificationEmail } from '@/lib/notify-mail';
import { buildTestEmail } from '@/lib/security-incident';

// POST /api/admin/security/incident/test - send a test mail so the administrator can confirm
// that the SMTP account and the recipient address actually work.
export async function POST() {
  const actor = await adminActor();
  if (!actor) return forbidden();
  { const stale = await recentAuthOrResponse(); if (stale) return stale; } // high-risk: a recent proof of who is asking

  const gate = checkRateLimit(`security-incident-test:${actor.id}`, 1, 60_000);
  if (!gate.allowed) {
    return NextResponse.json(
      { error: 'rate_limited', message: 'テストメールは1分に1回までです。', retryAfterSec: gate.retryAfterSec },
      { status: 429, headers: { 'Retry-After': String(gate.retryAfterSec) } }
    );
  }

  const config = await getNotifyConfigStatus();
  if (!config.configured) {
    return NextResponse.json({ error: 'mail_not_configured', message: '通知先またはSMTPの設定が不足しています', missing: config.missing }, { status: 409 });
  }

  const { subject, html } = buildTestEmail(config);
  try {
    const r = await sendNotificationEmail(subject, html);
    await logAudit({ actorUserId: actor.id, actionType: 'security_incident_test_mail', targetType: 'app_settings', metadata: { sent: r.sent, to: config.to } });
    if (!r.sent) {
      return NextResponse.json({ error: 'mail_not_configured', message: '通知先またはSMTPの設定が不足しています', missing: config.missing }, { status: 409 });
    }
    return NextResponse.json({ ok: true, sent: true, to: r.to });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('[security-incident] test mail failed', message);
    await logAudit({ actorUserId: actor.id, actionType: 'security_incident_test_mail', targetType: 'app_settings', metadata: { sent: false, to: config.to, error: message.slice(0, 200) } });
    return NextResponse.json({ error: 'mail_failed', message: 'テストメールを送信できませんでした。SMTPの設定を確認してください' }, { status: 502 });
  }
}
