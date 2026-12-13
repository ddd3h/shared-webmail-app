import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/notify-mail', () => ({ sendNotificationEmail: vi.fn() }));

import { isCriticalSecurityEvent, notifyCriticalSecurityEvent } from '@/lib/security-alert';
import { sendNotificationEmail } from '@/lib/notify-mail';
import { resetRateLimit } from '@/lib/rate-limit';

const mail = sendNotificationEmail as any;

// Unique addresses per test: the rate-limit store lives on globalThis and only forgets after the window.
const IPS = {
  sends: '198.51.100.10',
  throttled: '198.51.100.11',
  bot: '198.51.100.12',
  escaped: '198.51.100.13',
  ipBlock: '198.51.100.14',
};
const GLOBAL_CAP_IPS = Array.from({ length: 31 }, (_, i) => `10.10.10.${i + 1}`);

const usedAlertKeys = [
  `security-alert:login_sweep:${IPS.sends}`,
  `security-alert:login_sweep:${IPS.throttled}`,
  `security-alert:login_sweep:${IPS.escaped}`,
  `security-alert:ip_blocked:${IPS.ipBlock}`,
  'security-alert:account_reset_all:u-target',
  ...GLOBAL_CAP_IPS.map(ip => `security-alert:login_sweep:${ip}`),
];

beforeEach(() => {
  vi.clearAllMocks();
  mail.mockResolvedValue({ sent: true, to: 'admin@example.com' });
  resetRateLimit('security-alert:global');
  for (const key of usedAlertKeys) resetRateLimit(key);
});

describe('isCriticalSecurityEvent', () => {
  it('treats a login sweep as critical', () => {
    expect(isCriticalSecurityEvent({ type: 'login_sweep', ip: IPS.sends })).toBe(true);
  });

  it('does not treat bot blocks as critical', () => {
    expect(isCriticalSecurityEvent({ type: 'bot_blocked', ip: IPS.bot })).toBe(false);
  });

  it('only treats an address block as critical when it is permanent', () => {
    expect(isCriticalSecurityEvent({ type: 'ip_blocked', ip: IPS.ipBlock })).toBe(false);
    expect(isCriticalSecurityEvent({ type: 'ip_blocked', ip: IPS.ipBlock, detail: { permanent: false } })).toBe(false);
    expect(isCriticalSecurityEvent({ type: 'ip_blocked', ip: IPS.ipBlock, detail: { permanent: true } })).toBe(true);
  });

  it('ignores events that have their own mail or are informational', () => {
    expect(isCriticalSecurityEvent({ type: 'lockdown_engaged' })).toBe(false);
    expect(isCriticalSecurityEvent({ type: 'security_incident_declared' })).toBe(false);
    expect(isCriticalSecurityEvent({ type: 'login_success' })).toBe(false);
  });
});

describe('notifyCriticalSecurityEvent', () => {
  it('sends a warning mail for a critical event', async () => {
    await notifyCriticalSecurityEvent({
      type: 'login_sweep',
      ip: IPS.sends,
      email: 'victim@example.com',
      detail: { attempts: 42 },
    });

    expect(mail).toHaveBeenCalledTimes(1);
    const [subject, html] = mail.mock.calls[0];
    expect(subject).toContain('セキュリティ警告');
    expect(subject).toContain('多数のアカウントを試行');
    expect(subject).toContain(IPS.sends);
    expect(html).toContain('victim@example.com');
    expect(html).toContain('42');
  });

  it('does not send a second mail for the same type and address within 30 minutes', async () => {
    const event = { type: 'login_sweep', ip: IPS.throttled };

    await notifyCriticalSecurityEvent(event);
    await notifyCriticalSecurityEvent(event);

    expect(mail).toHaveBeenCalledTimes(1);
  });

  it('does not send a mail for bot_blocked', async () => {
    await notifyCriticalSecurityEvent({ type: 'bot_blocked', ip: IPS.bot });

    expect(mail).not.toHaveBeenCalled();
  });

  it('escapes HTML in the event detail', async () => {
    await notifyCriticalSecurityEvent({
      type: 'login_sweep',
      ip: IPS.escaped,
      detail: { note: '<script>alert(1)</script>' },
    });

    expect(mail).toHaveBeenCalledTimes(1);
    const html = mail.mock.calls[0][1];
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
  });

  it('stops sending after the hourly global limit (30 mails)', async () => {
    for (let i = 0; i < 30; i++) {
      await notifyCriticalSecurityEvent({ type: 'login_sweep', ip: GLOBAL_CAP_IPS[i] });
    }
    expect(mail).toHaveBeenCalledTimes(30);

    // A 31st, distinct type+address still passes the per-event check but the hourly cap stops it.
    await notifyCriticalSecurityEvent({ type: 'login_sweep', ip: GLOBAL_CAP_IPS[30] });
    expect(mail).toHaveBeenCalledTimes(30);
  });

  it('still sends an administrator-action alert after the hourly cap is reached', async () => {
    for (let i = 0; i < 30; i++) {
      await notifyCriticalSecurityEvent({ type: 'login_sweep', ip: GLOBAL_CAP_IPS[i] });
    }
    expect(mail).toHaveBeenCalledTimes(30);

    await notifyCriticalSecurityEvent({ type: 'account_reset_all', userId: 'u-target' });

    expect(mail).toHaveBeenCalledTimes(31);
  });
});
