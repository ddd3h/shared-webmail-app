import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/db', () => ({
  prisma: { app_settings: { findUnique: vi.fn(), upsert: vi.fn() } },
}));
vi.mock('@/lib/security-events', () => ({ recordSecurityEvent: vi.fn(() => Promise.resolve('evt-1')) }));
vi.mock('@/lib/notify-mail', () => ({ sendNotificationEmail: vi.fn(() => Promise.resolve({ sent: true })) }));
vi.mock('@/lib/reachability', () => ({ checkReachability: vi.fn(() => Promise.resolve(null)) }));
vi.mock('@/lib/security-settings', () => ({ isTrustedIp: vi.fn(() => Promise.resolve(false)) }));

import { prisma } from '@/lib/db';
import { recordSecurityEvent } from '@/lib/security-events';

const db = prisma as any;

beforeEach(() => {
  vi.clearAllMocks();
  // The lockdown cache lives on globalThis and survives vi.resetModules().
  delete (globalThis as any).__lockdown;
  delete (globalThis as any).__failMeter;
  delete (globalThis as any).__shutOut;
  db.app_settings.findUnique.mockResolvedValue(null);
  db.app_settings.upsert.mockResolvedValue({});
  vi.resetModules();
});

describe('engageManualLockdown', () => {
  it('persists the state and records the event; a second call is already on', async () => {
    const { engageManualLockdown } = await import('@/lib/lockdown');

    expect(await engageManualLockdown('u-admin', 'personal_data_leak')).toEqual({ engaged: true, alreadyOn: false });
    expect(db.app_settings.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { key: 'LOCKDOWN' },
      create: expect.objectContaining({ key: 'LOCKDOWN' }),
    }));
    expect(recordSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'lockdown_engaged',
      severity: 'alert',
      userId: 'u-admin',
      detail: { manual: true, reason: 'personal_data_leak' },
    }));

    expect(await engageManualLockdown('u-admin', 'personal_data_leak')).toEqual({ engaged: false, alreadyOn: true });
  });

  it('does not claim success when the state cannot be saved', async () => {
    db.app_settings.upsert.mockRejectedValue(new Error('db down'));
    const { engageManualLockdown } = await import('@/lib/lockdown');

    expect(await engageManualLockdown('u-admin', 'personal_data_leak')).toEqual({ engaged: false, alreadyOn: false });
    expect(recordSecurityEvent).not.toHaveBeenCalled();
  });
});
