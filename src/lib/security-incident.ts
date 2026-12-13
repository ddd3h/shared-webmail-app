// The manual incident report: builds the internal notification mail, the small snapshot that helps
// the administrator judge it, and the list shown on the security screen. It never sends mail itself;
// the route records the event, performs the optional containment, then calls sendNotificationEmail.

import { prisma } from '@/lib/db';
import { APP_VERSION } from '@/lib/app-version';
import { EVENT_LABEL } from '@/lib/security-event-labels';
import type { NotifyConfigStatus } from '@/lib/notify-mail';
import {
  DATA_CATEGORY_LABEL,
  INCIDENT_TYPE_LABEL,
  isIncidentType,
  type DataCategory,
  type IncidentType,
} from '@/lib/security-incident-types';

export type IncidentInput = {
  type: IncidentType;
  occurred_at?: string;
  summary: string;
  data_categories: DataCategory[];
  affected_count?: number;
  actions_taken?: string;
  end_all_sessions: boolean;
  engage_lockdown: boolean;
};

export type IncidentActor = { id: string; name: string; email: string };

export type IncidentSnapshot = {
  activeSessions: number;
  totalUsers: number;
  recentEvents: { type: string; severity: string; ip: string | null; email: string | null; detail: string | null; created_at: Date }[];
};

export type IncidentEmailContext = {
  actor: IncidentActor;
  ip: string;
  snapshot: IncidentSnapshot;
  config: NotifyConfigStatus;
  sessionsEnded?: number;
  apiTokensRevoked?: number;
  rememberKeysCleared?: number;
  lockdown?: { engaged: boolean; alreadyOn: boolean };
  containmentErrors?: string[];
};

export type RecentIncident = {
  id: string;
  at: string;
  type: IncidentType;
  type_label: string;
  summary: string;
  actor: string | null;
  mail_sent: boolean | null;
  sessions_ended: number | null;
  api_tokens_revoked: number | null;
  remember_keys_cleared: number | null;
  lockdown: boolean | null;
  containment_errors: string[];
};

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const jst = (d: Date) => d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });

/** A datetime-local value has no timezone. Treat it as Japan time (UTC+9, no daylight saving). */
export function parseIncidentTime(raw?: string): Date | null {
  if (!raw) return null;
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (m) {
    const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
    const hour = Number(m[4]), minute = Number(m[5]), second = Number(m[6] ?? '0');
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
    // Build the wall-clock value as UTC first, so an impossible date such as 2026-02-31 is rejected
    // instead of silently rolling over into March.
    const wall = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    if (wall.getUTCFullYear() !== year || wall.getUTCMonth() !== month - 1 || wall.getUTCDate() !== day ||
        wall.getUTCHours() !== hour || wall.getUTCMinutes() !== minute || wall.getUTCSeconds() !== second) return null;
    return new Date(wall.getTime() - 9 * 3600_000);
  }
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The alert mail is unencrypted: show enough to identify the account, not the whole address. */
function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const at = email.indexOf('@');
  if (at < 0) return '***';
  return `${email.slice(0, 1)}***@${email.slice(at + 1)}`;
}

function detailSummary(raw: string | null): string {
  if (!raw) return '';
  try {
    const d = JSON.parse(raw);
    if (d && typeof d === 'object' && !Array.isArray(d)) {
      return Object.entries(d).slice(0, 6).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(', ').slice(0, 240);
    }
  } catch {
    // not JSON: fall through to the raw text
  }
  return raw.slice(0, 240);
}

function parseDetail(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const d = JSON.parse(raw);
    return d && typeof d === 'object' && !Array.isArray(d) ? d as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** The facts around the report: how many people are logged in, and what the last day looked like. */
export async function loadIncidentSnapshot(): Promise<IncidentSnapshot> {
  try {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [activeSessions, totalUsers, recentEvents] = await Promise.all([
      prisma.sessions.count({ where: { expires_at: { gt: new Date() } } }),
      prisma.users.count(),
      prisma.security_events.findMany({
        where: { created_at: { gte: since }, severity: { in: ['warn', 'alert'] } },
        orderBy: { created_at: 'desc' },
        take: 10,
        select: { type: true, severity: true, ip: true, email: true, detail: true, created_at: true },
      }),
    ]);
    return { activeSessions, totalUsers, recentEvents };
  } catch (e) {
    console.error('[security-incident] failed to load snapshot', e);
    return { activeSessions: 0, totalUsers: 0, recentEvents: [] };
  }
}

/** Recent reports for the incident tab. Best effort: an unreadable row is simply skipped. */
export async function loadRecentIncidents(limit = 20): Promise<RecentIncident[]> {
  try {
    const rows = await prisma.security_events.findMany({
      where: { type: 'security_incident_declared' },
      orderBy: { created_at: 'desc' },
      take: limit,
      select: { id: true, email: true, detail: true, created_at: true },
    });
    return rows.map(row => {
      const d = parseDetail(row.detail);
      const type = isIncidentType(d.incident_type) ? d.incident_type : 'other';
      return {
        id: row.id,
        at: row.created_at.toISOString(),
        type,
        type_label: INCIDENT_TYPE_LABEL[type],
        summary: typeof d.summary === 'string' ? d.summary.slice(0, 300) : '',
        actor: typeof d.actor_name === 'string' ? d.actor_name : row.email,
        mail_sent: typeof d.mail_sent === 'boolean' ? d.mail_sent : null,
        sessions_ended: typeof d.sessions_ended === 'number' ? d.sessions_ended : null,
        api_tokens_revoked: typeof d.api_tokens_revoked === 'number' ? d.api_tokens_revoked : null,
        remember_keys_cleared: typeof d.remember_keys_cleared === 'number' ? d.remember_keys_cleared : null,
        lockdown: typeof d.lockdown === 'boolean' ? d.lockdown : null,
        containment_errors: Array.isArray(d.containment_errors) ? d.containment_errors.filter((x): x is string => typeof x === 'string') : [],
      };
    });
  } catch (e) {
    console.error('[security-incident] failed to load recent reports', e);
    return [];
  }
}

const severityLabel: Record<string, string> = { alert: '警告', warn: '注意', info: '情報' };

function containmentText(ctx: IncidentEmailContext): string {
  const parts: string[] = [];
  if (ctx.sessionsEnded !== undefined) {
    const revoked = [`セッション ${ctx.sessionsEnded}件`];
    if (ctx.apiTokensRevoked !== undefined) revoked.push(`APIトークン ${ctx.apiTokensRevoked}件`);
    if (ctx.rememberKeysCleared !== undefined) revoked.push(`端末の自動ログイン ${ctx.rememberKeysCleared}件`);
    parts.push(`全端末ログアウト（${revoked.join('、')}を失効）`);
  }
  if (ctx.lockdown?.engaged) parts.push('シャットアウト（全接続停止）を発動');
  else if (ctx.lockdown?.alreadyOn) parts.push('シャットアウトはすでに発動中');
  if (ctx.containmentErrors?.length) parts.push(`失敗: ${ctx.containmentErrors.join('、')}`);
  return parts.length > 0 ? parts.join(' / ') : 'なし';
}

function releaseBlock(ctx: IncidentEmailContext): string {
  if (!ctx.lockdown?.engaged && !ctx.lockdown?.alreadyOn) return '';
  const n = Number(process.env.LOCKDOWN_MAX_MINUTES);
  const maxMinutes = Number.isFinite(n) && n > 0 ? n : 120;
  return `<div style="margin-top:20px;padding:12px 16px;background:#fef2f2;border:1px solid #fecaca;border-radius:6px;font-size:13px;color:#991b1b">
    <strong>シャットアウトを解除するには（サーバー上で）:</strong><br>
    <code style="display:block;margin-top:6px;background:#fff;padding:6px 8px;border-radius:4px;font-size:12px">cd ~/shared-webmail-app &amp;&amp; node --env-file=.env scripts/lockdown.mjs release</code>
    ${maxMinutes}分たつと自動でも解除されます。攻撃が続いているうちに解除すると、すぐに再びシャットアウトします。
  </div>`;
}

export function buildIncidentEmail(input: IncidentInput, ctx: IncidentEmailContext): { subject: string; html: string } {
  const now = new Date();
  const typeLabel = INCIDENT_TYPE_LABEL[input.type];
  const occurred = parseIncidentTime(input.occurred_at);
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/+$/, '');
  const link = base ? `${base}/admin/security#incident` : null;
  const categories = input.data_categories.map(c => DATA_CATEGORY_LABEL[c]).join('、') || '不明';
  const affected = typeof input.affected_count === 'number' ? `${input.affected_count.toLocaleString('ja-JP')}人` : '不明';
  const events = ctx.snapshot.recentEvents;

  const rows: [string, string][] = [
    ['種別', typeLabel],
    ['検知日時', jst(now)],
    ...(occurred ? [['発生日時（日本時間）', jst(occurred)] as [string, string]] : []),
    ['報告者', `${ctx.actor.name} <${ctx.actor.email}>`],
    ['報告元IP', ctx.ip || '不明'],
    ['通知先', ctx.config.to ?? '未設定'],
    ['影響を受けた可能性のある人数', affected],
    ['漏洩した可能性のある情報', categories],
    ['実施した封じ込め', containmentText(ctx)],
    ['ログイン中のセッション（報告時点）', `${ctx.snapshot.activeSessions}件`],
    ['登録ユーザー数', `${ctx.snapshot.totalUsers}人`],
    ...(APP_VERSION ? [['アプリのバージョン', `v${APP_VERSION}`] as [string, string]] : []),
  ];

  const eventRows = events.length === 0
    ? '<tr><td colspan="4" style="padding:10px 12px;color:#6b7280;border-bottom:1px solid #e5e7eb">直近24時間の重要イベントはありません</td></tr>'
    : events.map((e, i) => `<tr${i % 2 ? '' : ' style="background:#f9fafb"'}>
        <td style="padding:7px 10px;color:#374151;border-bottom:1px solid #e5e7eb;white-space:nowrap">${esc(jst(e.created_at))}</td>
        <td style="padding:7px 10px;color:${e.severity === 'alert' ? '#b91c1c' : '#92400e'};border-bottom:1px solid #e5e7eb;white-space:nowrap">${esc(severityLabel[e.severity] ?? e.severity)}</td>
        <td style="padding:7px 10px;color:#111827;border-bottom:1px solid #e5e7eb">${esc(EVENT_LABEL[e.type] ?? e.type)}</td>
        <td style="padding:7px 10px;color:#6b7280;border-bottom:1px solid #e5e7eb;word-break:break-word">${esc([e.ip, maskEmail(e.email), detailSummary(e.detail)].filter(Boolean).join(' / ')) || '—'}</td>
      </tr>`).join('');

  const html = `<!DOCTYPE html>
<html lang="ja">
<head><meta charset="UTF-8"></head>
<body style="font-family:sans-serif;background:#f4f4f5;margin:0;padding:24px">
  <div style="max-width:680px;margin:0 auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,.12)">
    <div style="background:#b91c1c;padding:20px 24px">
      <h1 style="margin:0;color:#fff;font-size:19px">🚨 セキュリティインシデント報告</h1>
      <p style="margin:6px 0 0;color:#fecaca;font-size:13px">${esc(typeLabel)}</p>
    </div>
    <div style="padding:24px">
      <p style="margin:0 0 16px;color:#374151">管理者から、セキュリティインシデントの報告がありました。内容を確認し、必要な対応を進めてください。</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px">
        ${rows.map(([k, v], i) => `<tr${i % 2 ? '' : ' style="background:#f9fafb"'}>
          <td style="padding:8px 12px;color:#6b7280;width:190px;vertical-align:top;border-bottom:1px solid #e5e7eb">${esc(k)}</td>
          <td style="padding:8px 12px;color:#111827;border-bottom:1px solid #e5e7eb;word-break:break-word">${esc(v)}</td>
        </tr>`).join('')}
      </table>

      <h2 style="margin:24px 0 8px;font-size:15px;color:#111827">概要</h2>
      <div style="padding:12px 14px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;color:#111827;font-size:14px;line-height:1.7;white-space:pre-wrap;word-break:break-word">${esc(input.summary)}</div>

      ${input.actions_taken ? `<h2 style="margin:24px 0 8px;font-size:15px;color:#111827">現在の対応</h2>
      <div style="padding:12px 14px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;color:#111827;font-size:14px;line-height:1.7;white-space:pre-wrap;word-break:break-word">${esc(input.actions_taken)}</div>` : ''}

      <h2 style="margin:24px 0 8px;font-size:15px;color:#111827">直近24時間の重要イベント</h2>
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead><tr style="background:#f3f4f6">
          <th style="padding:7px 10px;text-align:left;color:#6b7280;border-bottom:1px solid #e5e7eb">日時</th>
          <th style="padding:7px 10px;text-align:left;color:#6b7280;border-bottom:1px solid #e5e7eb">重要度</th>
          <th style="padding:7px 10px;text-align:left;color:#6b7280;border-bottom:1px solid #e5e7eb">できごと</th>
          <th style="padding:7px 10px;text-align:left;color:#6b7280;border-bottom:1px solid #e5e7eb">接続元 / 詳細</th>
        </tr></thead>
        <tbody>${eventRows}</tbody>
      </table>

      <h2 style="margin:24px 0 8px;font-size:15px;color:#111827">確認すること</h2>
      <ul style="margin:0;padding-left:20px;color:#374151;font-size:13px;line-height:1.9">
        <li>個人情報保護委員会への報告の要否と期限（速報・確報）を確認する</li>
        <li>漏洩した可能性のある本人への通知を検討する</li>
        <li>アクセスログ・DBログ・メールログなど証拠を保全する</li>
        <li>パスワード・APIトークン・秘密鍵を失効し、必要なら再発行する</li>
        <li>必要なら該当アカウントをロック、またはパスワード・パスキーをリセットする</li>
        <li>経営・法務・委託先など関係者へ連絡する</li>
      </ul>

      ${releaseBlock(ctx)}

      ${link ? `<p style="margin:20px 0 0"><a href="${esc(link)}" style="color:#1d4ed8">管理画面のセキュリティページを開く</a></p>` : ''}

      <div style="margin-top:20px;padding:12px 16px;background:#fffbeb;border:1px solid #fde68a;border-radius:6px;font-size:12px;color:#92400e">
        このメールは内部通知です。個人情報保護委員会への報告や本人通知を自動で行うものではありません。<br>
        メールは暗号化されません。個人情報そのものやパスワード・APIキーは記載しないでください。
      </div>
    </div>
  </div>
</body>
</html>`;

  return { subject: `[重大] セキュリティインシデント報告 — ${typeLabel}（${jst(now)}）`, html };
}

export function buildTestEmail(config: NotifyConfigStatus): { subject: string; html: string } {
  const now = new Date();
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/+$/, '');
  const link = base ? `${base}/admin/security#incident` : null;
  const html = `<!DOCTYPE html>
<html lang="ja">
<head><meta charset="UTF-8"></head>
<body style="font-family:sans-serif;background:#f4f4f5;margin:0;padding:24px">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,.12)">
    <div style="background:#047857;padding:20px 24px">
      <h1 style="margin:0;color:#fff;font-size:18px">✅ セキュリティ通知のテスト</h1>
    </div>
    <div style="padding:24px">
      <p style="margin:0 0 16px;color:#374151">このメールはテストです。SMTPと通知先の設定は正しく動いています。</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px">
        <tr style="background:#f9fafb"><td style="padding:8px 12px;color:#6b7280;width:150px;border-bottom:1px solid #e5e7eb">送信日時</td><td style="padding:8px 12px;color:#111827;border-bottom:1px solid #e5e7eb">${esc(jst(now))}</td></tr>
        <tr><td style="padding:8px 12px;color:#6b7280;border-bottom:1px solid #e5e7eb">通知先</td><td style="padding:8px 12px;color:#111827;border-bottom:1px solid #e5e7eb;word-break:break-word">${esc(config.to ?? '—')}</td></tr>
        ${APP_VERSION ? `<tr style="background:#f9fafb"><td style="padding:8px 12px;color:#6b7280;border-bottom:1px solid #e5e7eb">アプリのバージョン</td><td style="padding:8px 12px;color:#111827;border-bottom:1px solid #e5e7eb">v${esc(APP_VERSION)}</td></tr>` : ''}
      </table>
      ${link ? `<p style="margin:20px 0 0"><a href="${esc(link)}" style="color:#1d4ed8">管理画面のセキュリティページを開く</a></p>` : ''}
      <p style="margin:16px 0 0;font-size:12px;color:#9ca3af">このメールに返信する必要はありません。</p>
    </div>
  </div>
</body>
</html>`;
  return { subject: `[テスト] セキュリティ通知メールのテスト（${jst(now)}）`, html };
}
