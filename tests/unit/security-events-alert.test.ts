import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/db', () => ({
  prisma: { security_events: { create: vi.fn() } },
}));
vi.mock('@/lib/security-alert', () => ({
  isCriticalSecurityEvent: vi.fn(),
  notifyCriticalSecurityEvent: vi.fn(() => Promise.resolve()),
}));

import { recordSecurityEvent } from '@/lib/security-events';
import { prisma } from '@/lib/db';
import { isCriticalSecurityEvent, notifyCriticalSecurityEvent } from '@/lib/security-alert';

const db = prisma as any;

beforeEach(() => {
  vi.clearAllMocks();
  db.security_events.create.mockResolvedValue({ id: 'evt-1' });
});

describe('recordSecurityEvent and the alert mail wiring', () => {
  it('records the event, returns its id, and mails a critical event', async () => {
    (isCriticalSecurityEvent as any).mockReturnValue(true);

    const id = await recordSecurityEvent({ type: 'login_sweep', severity: 'alert', ip: '203.0.113.9' });

    expect(id).toBe('evt-1');
    expect(db.security_events.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ type: 'login_sweep', severity: 'alert', ip: '203.0.113.9' }),
    }));
    expect(notifyCriticalSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'login_sweep' }));
  });

  it('does not mail a non-critical event', async () => {
    (isCriticalSecurityEvent as any).mockReturnValue(false);

    await recordSecurityEvent({ type: 'bot_blocked', severity: 'info' });

    expect(notifyCriticalSecurityEvent).not.toHaveBeenCalled();
  });

  it('still mails a critical event when the database write failed', async () => {
    (isCriticalSecurityEvent as any).mockReturnValue(true);
    db.security_events.create.mockRejectedValue(new Error('db down'));

    const id = await recordSecurityEvent({ type: 'login_sweep', severity: 'alert' });

    expect(id).toBeNull();
    expect(notifyCriticalSecurityEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'login_sweep' }));
  });
});
