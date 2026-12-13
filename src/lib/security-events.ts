// A record of security-relevant happenings for the admin's security page. Best effort: never breaks the request.
// Critical events also trigger an alert mail (see lib/security-alert.ts); the mail is fire-and-forget,
// so recording an event never waits for SMTP.

import { prisma } from '@/lib/db';
import { isCriticalSecurityEvent, notifyCriticalSecurityEvent } from '@/lib/security-alert';

export type Severity = 'info' | 'warn' | 'alert';
export type SecurityEvent = { type: string; severity?: Severity; ip?: string | null; userId?: string | null; email?: string | null; detail?: Record<string, unknown> };

/** Records the event and returns its id (null when the database write failed). Callers may ignore it. */
export async function recordSecurityEvent(e: SecurityEvent): Promise<string | null> {
  let id: string | null = null;
  try {
    const row = await prisma.security_events.create({
      data: { type: e.type, severity: e.severity ?? 'info', ip: e.ip ?? null, user_id: e.userId ?? null, email: e.email ?? null, detail: e.detail ? JSON.stringify(e.detail) : null },
    });
    id = row.id;
  } catch (err) {
    console.error('[security-events] failed to record', e.type, err);
  }
  // Even when the database write failed, a critical event is still worth mailing about.
  if (isCriticalSecurityEvent(e)) void notifyCriticalSecurityEvent(e).catch(err => console.error('[security-events] alert mail failed', e.type, err));
  return id;
}
