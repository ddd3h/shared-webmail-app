import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

const sendMail = vi.hoisted(() => vi.fn());
const createTransport = vi.hoisted(() => vi.fn(() => ({ sendMail })));

vi.mock('nodemailer', () => ({ default: { createTransport } }));
vi.mock('@/lib/settings', () => ({ getSetting: vi.fn() }));

import { getNotifyConfigStatus, sendNotificationEmail } from '@/lib/notify-mail';
import { getSetting } from '@/lib/settings';

const getSettingMock = getSetting as any;

const SETTING_KEYS = [
  'NOTIFY_SMTP_HOST',
  'NOTIFY_SMTP_PORT',
  'NOTIFY_SMTP_SECURE',
  'NOTIFY_SMTP_USER',
  'NOTIFY_SMTP_PASS',
  'NOTIFY_FROM_EMAIL',
  'NOTIFY_ADMIN_EMAIL',
] as const;

const SETTINGS: Record<string, string> = {
  NOTIFY_SMTP_HOST: 'smtp.example.com',
  NOTIFY_SMTP_PORT: '465',
  NOTIFY_SMTP_SECURE: 'true',
  NOTIFY_SMTP_USER: 'notify@example.com',
  NOTIFY_SMTP_PASS: 'secret',
  NOTIFY_FROM_EMAIL: 'no-reply@example.com',
  NOTIFY_ADMIN_EMAIL: 'admin@example.com',
};

const configured = async (key: string) => SETTINGS[key] ?? null;

beforeEach(() => {
  vi.clearAllMocks();
  createTransport.mockReturnValue({ sendMail });
  sendMail.mockResolvedValue({ messageId: 'm1' });
  // resolveSetting falls back to .env when the DB value is empty; keep the test hermetic.
  for (const key of SETTING_KEYS) vi.stubEnv(key, '');
  getSettingMock.mockImplementation(configured);
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe('sendNotificationEmail', () => {
  it('sends to NOTIFY_ADMIN_EMAIL from NOTIFY_FROM_EMAIL', async () => {
    const result = await sendNotificationEmail('件名', '<p>本文</p>');

    expect(result).toEqual({ sent: true, to: 'admin@example.com' });
    expect(createTransport).toHaveBeenCalledTimes(1);
    expect(createTransport).toHaveBeenCalledWith(expect.objectContaining({
      host: 'smtp.example.com',
      port: 465,
      secure: true,
      auth: { user: 'notify@example.com', pass: 'secret' },
    }));
    expect(sendMail).toHaveBeenCalledWith({
      from: 'no-reply@example.com',
      to: 'admin@example.com',
      subject: '件名',
      html: '<p>本文</p>',
    });
  });

  it('prefers the admin-screen (DB) value over .env', async () => {
    vi.stubEnv('NOTIFY_ADMIN_EMAIL', 'env@example.com');
    getSettingMock.mockImplementation(async (key: string) =>
      key === 'NOTIFY_ADMIN_EMAIL' ? 'db@example.com' : SETTINGS[key] ?? null
    );

    const result = await sendNotificationEmail('件名', '本文');

    expect(result).toEqual({ sent: true, to: 'db@example.com' });
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 'db@example.com' }));
  });

  it('lets opts.to override the recipient', async () => {
    const result = await sendNotificationEmail('件名', '本文', { to: 'other@example.com' });

    expect(result).toEqual({ sent: true, to: 'other@example.com' });
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
      from: 'no-reply@example.com',
      to: 'other@example.com',
    }));
  });

  it('lets opts.to send even when the default recipient is missing', async () => {
    getSettingMock.mockImplementation(async (key: string) =>
      key === 'NOTIFY_ADMIN_EMAIL' ? null : SETTINGS[key] ?? null
    );

    const result = await sendNotificationEmail('件名', '本文', { to: 'other@example.com' });

    expect(result).toEqual({ sent: true, to: 'other@example.com' });
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 'other@example.com' }));
  });

  it('uses opts.config without reading the settings', async () => {
    getSettingMock.mockResolvedValue(null);
    const config = {
      host: 'legacy.example.com',
      port: 25,
      secure: false,
      user: 'legacy-user',
      pass: 'legacy-pass',
      from: 'legacy@example.com',
      to: 'legacy-admin@example.com',
    };

    const result = await sendNotificationEmail('件名', '本文', { config });

    expect(getSetting).not.toHaveBeenCalled();
    expect(createTransport).toHaveBeenCalledWith(expect.objectContaining({
      host: 'legacy.example.com',
      port: 25,
      secure: false,
      auth: { user: 'legacy-user', pass: 'legacy-pass' },
    }));
    expect(sendMail).toHaveBeenCalledWith({
      from: 'legacy@example.com',
      to: 'legacy-admin@example.com',
      subject: '件名',
      html: '本文',
    });
    expect(result).toEqual({ sent: true, to: 'legacy-admin@example.com' });
  });

  it('reports not_configured instead of throwing when settings are missing', async () => {
    getSettingMock.mockResolvedValue(null);

    const result = await sendNotificationEmail('件名', '本文');

    expect(result).toEqual({ sent: false, reason: 'not_configured' });
    expect(createTransport).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('sends nothing when NOTIFY_DISABLED=1, even with a provided config', async () => {
    process.env.NOTIFY_DISABLED = '1';
    try {
      const result = await sendNotificationEmail('件名', '本文', {
        config: {
          host: 'smtp.example.com', port: 587, secure: false,
          user: 'notify@example.com', pass: 'secret',
          from: 'no-reply@example.com', to: 'admin@example.com',
        },
      });

      expect(result).toEqual({ sent: false, reason: 'not_configured' });
      expect(sendMail).not.toHaveBeenCalled();
    } finally {
      delete process.env.NOTIFY_DISABLED;
    }
  });

  it('throws SMTP errors to the caller', async () => {
    sendMail.mockRejectedValue(new Error('SMTP authentication failed'));

    await expect(sendNotificationEmail('件名', '本文')).rejects.toThrow('SMTP authentication failed');
  });
});

describe('getNotifyConfigStatus', () => {
  it('lists the missing keys', async () => {
    getSettingMock.mockImplementation(async (key: string) =>
      key === 'NOTIFY_ADMIN_EMAIL' ? null : SETTINGS[key] ?? null
    );

    const status = await getNotifyConfigStatus();

    expect(status.configured).toBe(false);
    expect(status.missing).toEqual(['NOTIFY_ADMIN_EMAIL']);
    expect(status.to).toBeNull();
    expect(status.from).toBe('no-reply@example.com');
  });

  it('is configured when all required values are present', async () => {
    const status = await getNotifyConfigStatus();

    expect(status.configured).toBe(true);
    expect(status.missing).toEqual([]);
    expect(status.to).toBe('admin@example.com');
    expect(status.host).toBe('smtp.example.com');
    expect(status.has_pass).toBe(true);
  });
});
