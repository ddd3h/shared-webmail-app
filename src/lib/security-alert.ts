// Automatic alert mails for security events that are worth waking the administrator for.
// The event is always recorded in security_events; this module only decides whether to also send
// a mail. Sending is best-effort and never delays the request that recorded the event.

import type { SecurityEvent } from '@/lib/security-events';
import { EVENT_LABEL } from '@/lib/security-event-labels';
import { checkRateLimit } from '@/lib/rate-limit';
import { sendNotificationEmail } from '@/lib/notify-mail';

const ALERT_WINDOW_MS = 30 * 60 * 1000; // one mail per event type + address/user
const GLOBAL_WINDOW_MS = 60 * 60 * 1000;
const GLOBAL_LIMIT = 30; // protects the mailbox when many addresses attack at once

// These are the events that can mean somebody is inside, or is trying to weaken the defences.
// lockdown_engaged is not here: it already has its own detailed mail in lib/lockdown.ts.
// security_incident_declared is not here: the incident screen sends its own report.
// An attacker can generate login/sweep events at will, so those share the hourly cap. Actions that only an
// administrator can take are always mailed: otherwise an attacker could drown the real warning with noise.
const ALWAYS_SEND = new Set(['trusted_ips_changed', 'policy_2fa_off', 'account_reset_all']);

const ALERT_TYPES = new Set([
  'login_sweep',
  'sweep_detected',
  'mfa_locked',
  'session_ip_mismatch',
  'session_device_mismatch',
  'trusted_ips_changed',
  'policy_2fa_off',
  'account_reset_all',
  'ip_blocked',
]);

export function isCriticalSecurityEvent(e: Pick<SecurityEvent, 'type' | 'detail'> & { ip?: string | null; userId?: string | null; email?: string | null }): boolean {
  if (!ALERT_TYPES.has(e.type)) return false;
  // An automatic block happens all day; only the permanent one is worth a mail.
  if (e.type === 'ip_blocked') return e.detail?.permanent === true;
  return true;
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim().slice(0, 200);

const jst = (d: Date) => d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
let lastGlobalLimitWarnAt = 0;

function detailText(detail: Record<string, unknown> | undefined): string {
  if (!detail) return '';
  try {
    const text = JSON.stringify(detail);
    return text.length > 1200 ? `${text.slice(0, 1200)}…` : text;
  } catch {
    return '';
  }
}

function alertHtml(e: SecurityEvent, when: Date): string {
  const label = EVENT_LABEL[e.type] ?? e.type;
  const detail = detailText(e.detail);
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/+$/, '');
  const link = base ? `${base}/admin/security` : null;
  const rows = [
    ['検知日時', jst(when)],
    ['できごと', label],
    ['接続元IP', e.ip ?? '—'],
    ['アカウント', e.email ?? e.userId ?? '—'],
    ['イベント種別', e.type],
    ...(detail ? [['詳細', detail]] : []),
  ];
  return `<!DOCTYPE html>
<html lang="ja">
<head><meta charset="UTF-8"></head>
<body style="font-family:sans-serif;background:#f4f4f5;margin:0;padding:24px">
  <div style="max-width:600px;margin:0 auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,.12)">
    <div style="background:#dc2626;padding:20px 24px">
      <h1 style="margin:0;color:#fff;font-size:18px">🚨 セキュリティ警告</h1>
    </div>
    <div style="padding:24px">
      <p style="margin:0 0 16px;color:#374151">重大なセキュリティイベントを検知しました。内容を確認してください。</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px">
        ${rows.map(([k, v], i) => `<tr${i % 2 ? '' : ' style="background:#f9fafb"'}>
          <td style="padding:8px 12px;color:#6b7280;width:150px;vertical-align:top;border-bottom:1px solid #e5e7eb">${esc(k)}</td>
          <td style="padding:8px 12px;color:#111827;border-bottom:1px solid #e5e7eb;word-break:break-word">${esc(v)}</td>
        </tr>`).join('')}
      </table>
      ${link ? `<p style="margin:20px 0 0"><a href="${esc(link)}" style="color:#1d4ed8">管理画面のセキュリティページを開く</a></p>` : ''}
      <div style="margin-top:20px;padding:12px 16px;background:#fef2f2;border:1px solid #fecaca;border-radius:6px;font-size:13px;color:#991b1b">
        <strong>心当たりがある場合は問題ありません。</strong><br>
        不審な場合は、管理画面でログイン履歴・セッション・ブロック中のアドレスを確認し、必要に応じて該当アカウントのロックや全端末のログアウトを行ってください。
      </div>
      <p style="margin:16px 0 0;font-size:12px;color:#9ca3af">このメールは自動送信です。同じ種類・接続元の警告は30分に1回までです。イベントは「検知したできごと」に記録されます（DBに保存できた場合）。</p>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Send a warning mail for a critical event. Safe to call for every event: it returns quickly for
 * the others, and throttles repeats so an attack cannot flood the administrator's mailbox.
 */
export async function notifyCriticalSecurityEvent(e: SecurityEvent): Promise<void> {
  if (!isCriticalSecurityEvent(e)) return;

  const subjectKey = e.ip || e.userId || e.email || 'global';
  if (!checkRateLimit(`security-alert:${e.type}:${subjectKey}`, 1, ALERT_WINDOW_MS).allowed) return;
  if (!ALWAYS_SEND.has(e.type) && !checkRateLimit('security-alert:global', GLOBAL_LIMIT, GLOBAL_WINDOW_MS).allowed) {
    if (Date.now() - lastGlobalLimitWarnAt > 60_000) {
      lastGlobalLimitWarnAt = Date.now();
      console.warn('[security-alert] hourly mail limit reached; events stay in the database only');
    }
    return;
  }

  const when = new Date();
  const label = EVENT_LABEL[e.type] ?? e.type;
  const suffix = e.ip ? ` — ${e.ip}` : e.email ? ` — ${e.email}` : '';
  const result = await sendNotificationEmail(`[セキュリティ警告] ${oneLine(label)}${oneLine(suffix)}`, alertHtml(e, when));
  if (!result.sent) console.warn('[security-alert] mail is not configured; event stays in the database only:', e.type);
}
