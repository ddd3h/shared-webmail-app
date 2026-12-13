import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('@/lib/db', () => ({
  prisma: {
    app_settings: { findMany: vi.fn(), upsert: vi.fn() },
    users: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
}));
vi.mock('@/lib/env-file', () => ({ writeEnvValues: vi.fn() }));
vi.mock('@/lib/notify-mail', () => ({ loadNotifyConfig: vi.fn(), sendNotificationEmail: vi.fn() }));
vi.mock('@/lib/security-events', () => ({ recordSecurityEvent: vi.fn() }));
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn() }));
vi.mock('@/lib/finance-guard', () => ({
  adminActor: vi.fn(),
  forbidden: vi.fn(() => NextResponse.json({ error: 'forbidden' }, { status: 403 })),
}));

import { GET, PUT } from '@/app/api/admin/settings/route';
import { prisma } from '@/lib/db';
import { adminActor } from '@/lib/finance-guard';
import { writeEnvValues } from '@/lib/env-file';
import { loadNotifyConfig, sendNotificationEmail } from '@/lib/notify-mail';
import { recordSecurityEvent } from '@/lib/security-events';
import { logAudit } from '@/lib/audit';

const db = prisma as any;

const NOTIFY_ENV_KEYS = [
  'NOTIFY_ADMIN_EMAIL',
  'NOTIFY_SMTP_HOST',
  'NOTIFY_SMTP_PORT',
  'NOTIFY_SMTP_SECURE',
  'NOTIFY_SMTP_USER',
  'NOTIFY_SMTP_PASS',
  'NOTIFY_FROM_EMAIL',
];

// The route writes process.env as part of saving; keep every test hermetic and restore the shell values.
const originalEnv = new Map<string, string | undefined>(
  NOTIFY_ENV_KEYS.map(key => [key, process.env[key]])
);

const oldConfig = {
  host: 'smtp.example.com',
  port: 587,
  secure: false,
  user: 'notify@example.com',
  pass: 'secret',
  from: 'no-reply@example.com',
  to: 'old@example.com',
};

const request = (updates: unknown[]) =>
  new NextRequest('http://localhost/api/admin/settings', {
    method: 'PUT',
    headers: { 'x-forwarded-for': '203.0.113.9', 'content-type': 'application/json' },
    body: JSON.stringify({ updates }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of NOTIFY_ENV_KEYS) delete process.env[key];
  (adminActor as any).mockResolvedValue({ id: 'u-admin' });
  db.app_settings.upsert.mockResolvedValue({});
  db.$transaction.mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops));
  db.users.findUnique.mockResolvedValue({ name: '管理者', email: 'admin@example.com' });
  (sendNotificationEmail as any).mockResolvedValue({ sent: true, to: 'x' });
  (loadNotifyConfig as any).mockResolvedValue(oldConfig);
  (recordSecurityEvent as any).mockResolvedValue('evt-1');
});

afterEach(() => {
  for (const key of NOTIFY_ENV_KEYS) {
    const value = originalEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('GET /api/admin/settings notification values', () => {
  it('shows the value saved from the admin screen even when .env has another value', async () => {
    db.app_settings.findMany.mockResolvedValue([{ key: 'NOTIFY_ADMIN_EMAIL', value: 'db@example.com' }]);
    process.env.NOTIFY_ADMIN_EMAIL = 'env@example.com';

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.items.find((item: any) => item.key === 'NOTIFY_ADMIN_EMAIL')).toEqual({
      key: 'NOTIFY_ADMIN_EMAIL',
      value: 'db@example.com',
      isSecret: false,
    });
  });
});

describe('PUT /api/admin/settings notification changes', () => {
  it('records a change of the admin recipient and warns both the old and the new address', async () => {
    db.app_settings.findMany.mockResolvedValue([{ key: 'NOTIFY_ADMIN_EMAIL', value: 'old@example.com' }]);

    const res = await PUT(request([
      { key: 'NOTIFY_ADMIN_EMAIL', value: 'new@example.com', isSecret: false },
    ]));

    expect(res.status).toBe(200);
    expect(writeEnvValues).toHaveBeenCalledWith({ NOTIFY_ADMIN_EMAIL: 'new@example.com' });
    expect(recordSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'notification_settings_changed',
      severity: 'alert',
      userId: 'u-admin',
      ip: '203.0.113.9',
      detail: expect.objectContaining({
        changed_keys: ['NOTIFY_ADMIN_EMAIL'],
        before_to: 'old@example.com',
        after_to: 'new@example.com',
      }),
    }));
    expect(sendNotificationEmail).toHaveBeenCalledTimes(2);
    expect(sendNotificationEmail).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('管理者通知の設定が変更されました'),
      expect.any(String),
      { to: 'old@example.com', config: oldConfig }
    );
    expect(sendNotificationEmail).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('管理者通知の設定が変更されました'),
      expect.any(String),
      { to: 'new@example.com', config: oldConfig }
    );
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({
      actionType: 'admin_settings_update',
      metadata: expect.objectContaining({
        notify_changed: ['NOTIFY_ADMIN_EMAIL'],
        before_to: 'old@example.com',
        after_to: 'new@example.com',
      }),
    }));
  });

  it('does not look at the notification configuration when no NOTIFY key is updated', async () => {
    db.app_settings.findMany.mockResolvedValue([]);

    const res = await PUT(request([
      { key: 'SYNC_DEFAULT_INTERVAL_SEC', value: '120', isSecret: false },
    ]));

    expect(res.status).toBe(200);
    expect(loadNotifyConfig).not.toHaveBeenCalled();
    expect(sendNotificationEmail).not.toHaveBeenCalled();
    expect(recordSecurityEvent).not.toHaveBeenCalled();
  });

  it('treats a masked secret as unchanged: no warning mail and no security event', async () => {
    db.app_settings.findMany.mockResolvedValue([{ key: 'NOTIFY_SMTP_PASS', value: 'secret' }]);

    const res = await PUT(request([
      { key: 'NOTIFY_SMTP_PASS', value: '••••••', isSecret: true },
    ]));

    expect(res.status).toBe(200);
    expect(db.app_settings.upsert).not.toHaveBeenCalled();
    expect(writeEnvValues).not.toHaveBeenCalled();
    expect(sendNotificationEmail).not.toHaveBeenCalled();
    expect(recordSecurityEvent).not.toHaveBeenCalled();
  });

  it('does not write a secret mask even when the client forgets isSecret', async () => {
    db.app_settings.findMany.mockResolvedValue([{ key: 'NOTIFY_SMTP_PASS', value: 'secret' }]);

    const res = await PUT(request([
      { key: 'NOTIFY_SMTP_PASS', value: '••••••' },
    ]));

    expect(res.status).toBe(200);
    expect(db.app_settings.upsert).not.toHaveBeenCalled();
    expect(writeEnvValues).not.toHaveBeenCalled();
    expect(sendNotificationEmail).not.toHaveBeenCalled();
  });

  it('warns only the old address when the admin recipient is cleared', async () => {
    db.app_settings.findMany.mockResolvedValue([{ key: 'NOTIFY_ADMIN_EMAIL', value: 'old@example.com' }]);

    const res = await PUT(request([
      { key: 'NOTIFY_ADMIN_EMAIL', value: '', isSecret: false },
    ]));

    expect(res.status).toBe(200);
    expect(sendNotificationEmail).toHaveBeenCalledTimes(1);
    expect(sendNotificationEmail).toHaveBeenCalledWith(
      expect.stringContaining('管理者通知の設定が変更されました'),
      expect.any(String),
      { to: 'old@example.com', config: oldConfig }
    );
    expect(recordSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'notification_settings_changed',
      detail: expect.objectContaining({
        before_to: 'old@example.com',
        after_to: null,
      }),
    }));
  });
});
