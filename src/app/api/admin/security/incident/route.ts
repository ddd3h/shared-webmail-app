import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { adminActor, forbidden } from '@/lib/finance-guard';
import { recentAuthOrResponse } from '@/lib/reauth';
import { prisma } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { recordSecurityEvent } from '@/lib/security-events';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { engageManualLockdown } from '@/lib/lockdown';
import { deliverSsoLogouts, endSsoOfEveryone } from '@/lib/sso-server';
import { getNotifyConfigStatus, sendNotificationEmail } from '@/lib/notify-mail';
import { DATA_CATEGORIES, INCIDENT_TYPES } from '@/lib/security-incident-types';
import { buildIncidentEmail, loadIncidentSnapshot, loadRecentIncidents, parseIncidentTime, type IncidentInput } from '@/lib/security-incident';

const schema = z.object({
  type: z.enum(INCIDENT_TYPES),
  // datetime-local (YYYY-MM-DDTHH:mm) or a full ISO string. Validated again below.
  occurred_at: z.string().trim().max(32).optional(),
  summary: z.string().trim().min(10).max(5000),
  data_categories: z.array(z.enum(DATA_CATEGORIES)).max(10).default([]),
  affected_count: z.number().int().min(0).max(100_000_000).optional(),
  actions_taken: z.string().trim().max(2000).optional(),
  end_all_sessions: z.boolean().default(false),
  engage_lockdown: z.boolean().default(false),
});

// GET /api/admin/security/incident - the notification settings and the latest reports.
export async function GET() {
  if (!(await adminActor())) return forbidden();
  const [config, recent] = await Promise.all([getNotifyConfigStatus(), loadRecentIncidents()]);
  return NextResponse.json({ config: { configured: config.configured, missing: config.missing, to: config.to }, recent });
}

// POST /api/admin/security/incident - record a report, optionally contain it, and mail the administrator.
// The report is written first: a broken SMTP account or a failed containment must not lose the record.
export async function POST(req: NextRequest) {
  const actor = await adminActor();
  if (!actor) return forbidden();
  { const stale = await recentAuthOrResponse(); if (stale) return stale; } // high-risk: a recent proof of who is asking

  const gate = checkRateLimit(`security-incident:${actor.id}`, 5, 10 * 60_000);
  if (!gate.allowed) {
    return NextResponse.json(
      { error: 'rate_limited', message: 'インシデント報告が続いています。しばらくしてからもう一度お試しください。', retryAfterSec: gate.retryAfterSec },
      { status: 429, headers: { 'Retry-After': String(gate.retryAfterSec) } }
    );
  }

  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  const input: IncidentInput = { ...parsed.data, actions_taken: parsed.data.actions_taken || undefined };
  if (input.occurred_at && !parseIncidentTime(input.occurred_at)) return NextResponse.json({ error: 'invalid_occurred_at' }, { status: 400 });

  const actorUser = await prisma.users.findUnique({ where: { id: actor.id }, select: { name: true, email: true } });
  if (!actorUser) return forbidden();

  const ip = getClientIp(req);
  const [config, snapshot] = await Promise.all([getNotifyConfigStatus(), loadIncidentSnapshot()]);

  const detail: Record<string, unknown> = {
    incident_type: input.type,
    summary: input.summary,
    occurred_at: input.occurred_at ?? null,
    data_categories: input.data_categories,
    affected_count: input.affected_count ?? null,
    actions_taken: input.actions_taken ?? null,
    end_all_sessions: input.end_all_sessions,
    engage_lockdown: input.engage_lockdown,
    actor_name: actorUser.name,
    actor_email: actorUser.email,
    mail_to: config.to,
    mail_sent: null,
  };
  const incidentId = await recordSecurityEvent({ type: 'security_incident_declared', severity: 'alert', ip, userId: actor.id, email: actorUser.email, detail });

  const containmentErrors: string[] = [];
  let sessionsEnded: number | undefined;
  let apiTokensRevoked: number | undefined;
  let rememberKeysCleared: number | undefined;
  if (input.end_all_sessions) {
    try {
      // A stolen session is not the only way back in: revoke API tokens and the passwordless
      // "keep me logged in" / "trust this browser" keys as well. One transaction, all or nothing.
      const now = new Date();
      const [sessions, tokens, devices] = await prisma.$transaction([
        prisma.sessions.deleteMany({}),
        prisma.api_tokens.updateMany({ where: { revoked_at: null }, data: { revoked_at: now } }),
        prisma.known_devices.updateMany({
          where: { OR: [{ remember_until: { not: null } }, { mfa_trusted_until: { not: null } }] },
          data: { remember_until: null, public_key: null, mfa_trusted_until: null },
        }),
      ]);
      sessionsEnded = sessions.count;
      apiTokensRevoked = tokens.count;
      rememberKeysCleared = devices.count;
      // the in-house apps too (docs/40). Before a shutdown the notes go out first: an app that has to fetch our keys to check one could not do so afterwards
      await endSsoOfEveryone('incident');
      if (input.engage_lockdown) await Promise.race([deliverSsoLogouts(), new Promise(r => setTimeout(r, 8000))]);
    } catch (e) {
      console.error('[security-incident] failed to end sessions', e);
      containmentErrors.push('全端末ログアウト');
    }
  }

  let lockdown: { engaged: boolean; alreadyOn: boolean } | undefined;
  if (input.engage_lockdown) {
    try {
      lockdown = await engageManualLockdown(actor.id, input.type);
    } catch (e) {
      console.error('[security-incident] failed to engage lockdown', e);
      containmentErrors.push('シャットアウト');
      lockdown = { engaged: false, alreadyOn: false };
    }
  }

  const { subject, html } = buildIncidentEmail(input, {
    actor: { id: actor.id, name: actorUser.name, email: actorUser.email },
    ip, snapshot, config, sessionsEnded, apiTokensRevoked, rememberKeysCleared, lockdown, containmentErrors,
  });

  let mail: { sent: boolean; reason?: string; error?: string };
  try {
    const r = await sendNotificationEmail(subject, html, { to: config.to ?? undefined });
    mail = r.sent ? { sent: true } : { sent: false, reason: r.reason };
  } catch (e) {
    mail = { sent: false, error: e instanceof Error ? e.message : String(e) };
  }

  // Put the result back into the report so the incident tab can show whether the mail went out.
  if (incidentId) {
    try {
      await prisma.security_events.update({
        where: { id: incidentId },
        data: {
          detail: JSON.stringify({
            ...detail,
            mail_sent: mail.sent,
            mail_error: mail.error ?? null,
            sessions_ended: sessionsEnded ?? null,
            api_tokens_revoked: apiTokensRevoked ?? null,
            remember_keys_cleared: rememberKeysCleared ?? null,
            lockdown: lockdown?.engaged ?? false,
            lockdown_already_on: lockdown?.alreadyOn ?? false,
            containment_errors: containmentErrors,
          }),
        },
      });
    } catch (e) {
      console.error('[security-incident] failed to update the report detail', e);
    }
  }

  await recordSecurityEvent({
    type: mail.sent ? 'security_incident_notified' : 'security_incident_mail_failed',
    severity: mail.sent ? 'info' : 'warn',
    userId: actor.id,
    email: actorUser.email,
    detail: { incident_type: input.type, to: config.to, error: mail.error?.slice(0, 200) ?? null },
  });
  await logAudit({
    actorUserId: actor.id,
    actionType: 'security_incident_declared',
    targetType: 'security_events',
    targetId: incidentId,
    metadata: {
      incident_type: input.type,
      mail_sent: mail.sent,
      sessions_ended: sessionsEnded ?? null,
      api_tokens_revoked: apiTokensRevoked ?? null,
      remember_keys_cleared: rememberKeysCleared ?? null,
      lockdown: lockdown?.engaged ?? false,
      affected_count: input.affected_count ?? null,
    },
  });

  return NextResponse.json({
    ok: true,
    id: incidentId,
    email: { sent: mail.sent, to: config.to, reason: mail.reason ?? null, error: mail.error ?? null, missing: config.missing },
    sessions_ended: sessionsEnded ?? null,
    api_tokens_revoked: apiTokensRevoked ?? null,
    remember_keys_cleared: rememberKeysCleared ?? null,
    lockdown: lockdown ?? null,
    containment_errors: containmentErrors,
  });
}
