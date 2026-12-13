import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    users: { findUnique: vi.fn() },
    sessions: { deleteMany: vi.fn(), count: vi.fn() },
    api_tokens: { updateMany: vi.fn() },
    known_devices: { updateMany: vi.fn() },
    security_events: { update: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  },
}));
vi.mock('@/lib/finance-guard', () => ({
  adminActor: vi.fn(),
  forbidden: vi.fn(() => NextResponse.json({ error: 'forbidden' }, { status: 403 })),
}));
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn() }));
vi.mock('@/lib/security-events', () => ({ recordSecurityEvent: vi.fn() }));
vi.mock('@/lib/lockdown', () => ({ engageManualLockdown: vi.fn() }));
vi.mock('@/lib/notify-mail', () => ({
  getNotifyConfigStatus: vi.fn(),
  sendNotificationEmail: vi.fn(),
}));
vi.mock('@/lib/security-incident', () => ({
  buildIncidentEmail: vi.fn(),
  buildTestEmail: vi.fn(),
  loadIncidentSnapshot: vi.fn(),
  loadRecentIncidents: vi.fn(),
  parseIncidentTime: vi.fn(),
}));

import { GET, POST } from '@/app/api/admin/security/incident/route';
import { POST as sendTestMail } from '@/app/api/admin/security/incident/test/route';
import { prisma } from '@/lib/db';
import { adminActor } from '@/lib/finance-guard';
import { logAudit } from '@/lib/audit';
import { recordSecurityEvent } from '@/lib/security-events';
import { engageManualLockdown } from '@/lib/lockdown';
import { getNotifyConfigStatus, sendNotificationEmail } from '@/lib/notify-mail';
import {
  buildIncidentEmail,
  buildTestEmail,
  loadIncidentSnapshot,
  loadRecentIncidents,
  parseIncidentTime,
} from '@/lib/security-incident';
import { resetRateLimit } from '@/lib/rate-limit';
import { recentAuthOrResponse } from '@/lib/reauth';

const db = prisma as any;

const request = (body: unknown) =>
  new NextRequest('http://localhost/api/admin/security/incident', {
    method: 'POST',
    headers: { 'x-forwarded-for': '203.0.113.9', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const validBody = (over: Record<string, unknown> = {}) => ({
  type: 'unauthorized_access',
  summary: '不正アクセスの疑いがあるため、調査を開始しました。',
  data_categories: ['identity'],
  affected_count: 12,
  end_all_sessions: false,
  engage_lockdown: false,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  (adminActor as any).mockResolvedValue({ id: 'u-admin' });
  db.users.findUnique.mockResolvedValue({ name: '管理者', email: 'admin@example.com' });
  db.sessions.deleteMany.mockResolvedValue({ count: 7 });
  db.api_tokens.updateMany.mockResolvedValue({ count: 3 });
  db.known_devices.updateMany.mockResolvedValue({ count: 2 });
  db.$transaction.mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops));
  db.security_events.update.mockResolvedValue({});
  (getNotifyConfigStatus as any).mockResolvedValue({ configured: true, missing: [], to: 'admin@example.com' });
  (sendNotificationEmail as any).mockResolvedValue({ sent: true, to: 'admin@example.com' });
  (recordSecurityEvent as any).mockResolvedValue('evt-1');
  (loadIncidentSnapshot as any).mockResolvedValue({ activeSessions: 3, totalUsers: 10, recentEvents: [] });
  (loadRecentIncidents as any).mockResolvedValue([]);
  (engageManualLockdown as any).mockResolvedValue({ engaged: true, alreadyOn: false });
  (buildIncidentEmail as any).mockReturnValue({ subject: '件名', html: '<p>本文</p>' });
  (buildTestEmail as any).mockReturnValue({ subject: 'テスト件名', html: '<p>テスト</p>' });
  (parseIncidentTime as any).mockImplementation((raw?: string) => (raw ? new Date('2026-12-13T08:00:00.000Z') : null));
  (recentAuthOrResponse as any).mockResolvedValue(null);
  resetRateLimit('security-incident:u-admin');
  resetRateLimit('security-incident-test:u-admin');
});

describe('POST /api/admin/security/incident', () => {
  it('returns 403 for a non-admin and neither records nor mails the report', async () => {
    (adminActor as any).mockResolvedValue(null);

    const res = await POST(request(validBody()));

    expect(res.status).toBe(403);
    expect(recordSecurityEvent).not.toHaveBeenCalled();
    expect(sendNotificationEmail).not.toHaveBeenCalled();
  });

  it('returns 400 for a summary that is too short or an unknown incident type', async () => {
    expect((await POST(request(validBody({ summary: 'short' })))).status).toBe(400);
    expect((await POST(request(validBody({ type: 'not_a_incident_type' })))).status).toBe(400);

    expect(recordSecurityEvent).not.toHaveBeenCalled();
    expect(sendNotificationEmail).not.toHaveBeenCalled();
  });

  it('records the report, mails the administrator and reports the mail result', async () => {
    const res = await POST(request(validBody()));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.id).toBe('evt-1');
    expect(body.email.sent).toBe(true);
    expect(body.email.to).toBe('admin@example.com');
    expect(recordSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'security_incident_declared',
      severity: 'alert',
      ip: '203.0.113.9',
      userId: 'u-admin',
      email: 'admin@example.com',
    }));
    expect(sendNotificationEmail).toHaveBeenCalledTimes(1);
    expect(sendNotificationEmail).toHaveBeenCalledWith('件名', '<p>本文</p>', { to: 'admin@example.com' });
    expect(db.security_events.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'evt-1' } }));
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: 'u-admin',
      actionType: 'security_incident_declared',
      targetId: 'evt-1',
    }));
  });

  it('keeps the report when the mail is not configured and records the failure', async () => {
    (getNotifyConfigStatus as any).mockResolvedValue({
      configured: false,
      missing: ['NOTIFY_SMTP_HOST'],
      to: null,
    });
    (sendNotificationEmail as any).mockResolvedValue({ sent: false, reason: 'not_configured' });

    const res = await POST(request(validBody()));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.email.sent).toBe(false);
    expect(body.email.reason).toBe('not_configured');
    expect(body.email.missing).toContain('NOTIFY_SMTP_HOST');
    expect((recordSecurityEvent as any).mock.calls[0][0]).toMatchObject({
      type: 'security_incident_declared',
      severity: 'alert',
    });
    expect(recordSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'security_incident_mail_failed',
      severity: 'warn',
    }));
  });

  it('keeps the report when SMTP throws and reports the error', async () => {
    (sendNotificationEmail as any).mockRejectedValue(new Error('SMTP down'));

    const res = await POST(request(validBody()));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.email.sent).toBe(false);
    expect(body.email.error).toContain('SMTP down');
    expect((recordSecurityEvent as any).mock.calls[0][0]).toMatchObject({
      type: 'security_incident_declared',
      severity: 'alert',
    });
    expect(recordSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'security_incident_mail_failed',
    }));
  });

  it('returns the reauth response and neither records nor mails when the proof is stale', async () => {
    (recentAuthOrResponse as any).mockResolvedValueOnce(
      NextResponse.json({ error: 'recent_login_required' }, { status: 403 })
    );

    const res = await POST(request(validBody()));

    expect(res.status).toBe(403);
    expect(recordSecurityEvent).not.toHaveBeenCalled();
    expect(sendNotificationEmail).not.toHaveBeenCalled();
  });

  it('ends every session, revokes API tokens and clears remember-me keys when end_all_sessions is requested', async () => {
    const res = await POST(request(validBody({ end_all_sessions: true })));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(db.sessions.deleteMany).toHaveBeenCalledWith({});
    expect(db.api_tokens.updateMany).toHaveBeenCalledWith({
      where: { revoked_at: null },
      data: { revoked_at: expect.any(Date) },
    });
    expect(db.known_devices.updateMany).toHaveBeenCalledWith({
      where: { OR: [{ remember_until: { not: null } }, { mfa_trusted_until: { not: null } }] },
      data: { remember_until: null, public_key: null, mfa_trusted_until: null },
    });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(body.sessions_ended).toBe(7);
    expect(body.api_tokens_revoked).toBe(3);
    expect(body.remember_keys_cleared).toBe(2);
  });

  it('keeps the report and reports a containment failure when the transaction fails', async () => {
    db.$transaction.mockRejectedValue(new Error('db down'));

    const res = await POST(request(validBody({ end_all_sessions: true })));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.sessions_ended).toBeNull();
    expect(body.containment_errors).toContain('全端末ログアウト');
    expect(body.email.sent).toBe(true);
    expect((recordSecurityEvent as any).mock.calls[0][0]).toMatchObject({
      type: 'security_incident_declared',
      severity: 'alert',
    });
    expect(sendNotificationEmail).toHaveBeenCalled();
  });

  it('engages the lockdown when engage_lockdown is requested', async () => {
    const res = await POST(request(validBody({ engage_lockdown: true })));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(engageManualLockdown).toHaveBeenCalledWith('u-admin', 'unauthorized_access');
    expect(body.lockdown).toEqual({ engaged: true, alreadyOn: false });
    expect(body.lockdown.engaged).toBe(true);
  });
});

describe('GET /api/admin/security/incident', () => {
  it('returns the notification configuration and the recent reports', async () => {
    const recent = [
      {
        id: 'evt-1',
        at: '2026-12-13T08:00:00.000Z',
        type: 'other',
        type_label: 'その他',
        summary: '確認中です',
        actor: '管理者',
        mail_sent: true,
        sessions_ended: null,
        api_tokens_revoked: null,
        remember_keys_cleared: null,
        lockdown: null,
      },
    ];
    (loadRecentIncidents as any).mockResolvedValue(recent);

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.config).toEqual({ configured: true, missing: [], to: 'admin@example.com' });
    expect(body.recent).toEqual(recent);
  });
});

describe('POST /api/admin/security/incident/test', () => {
  it('returns 409 with the missing keys when mail is not configured', async () => {
    (getNotifyConfigStatus as any).mockResolvedValue({
      configured: false,
      missing: ['NOTIFY_SMTP_HOST'],
      to: null,
    });

    const res = await sendTestMail();
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error).toBe('mail_not_configured');
    expect(body.missing).toContain('NOTIFY_SMTP_HOST');
    expect(sendNotificationEmail).not.toHaveBeenCalled();
  });

  it('sends a test mail and reports success', async () => {
    const res = await sendTestMail();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ok: true, sent: true, to: 'admin@example.com' });
    expect(sendNotificationEmail).toHaveBeenCalledWith('テスト件名', '<p>テスト</p>');
  });

  it('returns 502 when the SMTP server rejects the test mail', async () => {
    (sendNotificationEmail as any).mockRejectedValue(new Error('SMTP down'));

    const res = await sendTestMail();

    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe('mail_failed');
  });
});
