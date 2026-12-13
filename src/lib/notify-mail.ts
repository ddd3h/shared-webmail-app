// Administrative notification emails sent via a dedicated no-reply SMTP account.
// The same settings are used for DoS alerts, shutdown notices and security incident reports.
// All settings are optional: when they are missing this module reports "not configured" instead
// of throwing, so the app keeps working without a notification SMTP account.

import nodemailer from 'nodemailer';
import { getSetting, type AppSettingKey } from '@/lib/settings';

export type NotifyConfig = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  to: string;
};

export type NotifyConfigStatus = {
  configured: boolean;
  missing: string[];
  host: string | null;
  port: number;
  secure: boolean;
  user: string | null;
  has_pass: boolean;
  from: string | null;
  to: string | null;
};

export type NotifySendResult = {
  sent: boolean;
  to?: string;
  reason?: 'not_configured';
};

/** The value saved from the admin screen (app_settings) wins, because it survives restarts and is shared by every
 *  process; .env is the fallback for an install that has not saved the setting yet. `trim` is off for the SMTP
 *  password: a password may legitimately begin or end with a space. */
async function resolveSetting(key: AppSettingKey, trim = true): Promise<string | null> {
  const pick = (value: string | null | undefined): string | null => {
    if (!value) return null;
    const v = trim ? value.trim() : value;
    return v !== '' ? v : null;
  };
  const fromDb = pick(await getSetting(key).catch(() => null));
  if (fromDb) return fromDb;
  return pick(process.env[key]);
}

const portOf = (raw: string | null) => {
  const n = Number.parseInt(raw ?? '587', 10);
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : 587;
};

async function readConfig(): Promise<{
  host: string | null; port: number; secure: boolean; user: string | null; pass: string | null;
  from: string | null; to: string | null; missing: string[];
}> {
  if (process.env.NOTIFY_DISABLED === '1') {
    return { host: null, port: 587, secure: false, user: null, pass: null, from: null, to: null, missing: ['NOTIFY_DISABLED'] };
  }
  const [host, port, secure, user, pass, fromEmail, adminEmail] = await Promise.all([
    resolveSetting('NOTIFY_SMTP_HOST'),
    resolveSetting('NOTIFY_SMTP_PORT'),
    resolveSetting('NOTIFY_SMTP_SECURE'),
    resolveSetting('NOTIFY_SMTP_USER'),
    resolveSetting('NOTIFY_SMTP_PASS', false),
    resolveSetting('NOTIFY_FROM_EMAIL'),
    resolveSetting('NOTIFY_ADMIN_EMAIL'),
  ]);
  const from = fromEmail ?? user;
  // A typo in the address should show as "not configured" instead of failing every alert silently.
  const to = adminEmail && adminEmail.includes('@') ? adminEmail : null;
  const missing: string[] = [];
  if (!host) missing.push('NOTIFY_SMTP_HOST');
  if (!user) missing.push('NOTIFY_SMTP_USER');
  if (!pass) missing.push('NOTIFY_SMTP_PASS');
  if (!to) missing.push('NOTIFY_ADMIN_EMAIL');
  return { host, port: portOf(port), secure: secure?.toLowerCase() === 'true', user, pass, from, to, missing };
}

/** The SMTP account, or null when a required SMTP setting is missing. `to` may be empty when the caller passes `opts.to`. */
export async function loadNotifyConfig(): Promise<NotifyConfig | null> {
  const c = await readConfig();
  if (!c.host || !c.user || !c.pass || !c.from) return null;
  return { host: c.host, port: c.port, secure: c.secure, user: c.user, pass: c.pass, from: c.from, to: c.to ?? '' };
}

/** What the admin screen shows: whether mail can be sent, and which settings are still missing. */
export async function getNotifyConfigStatus(): Promise<NotifyConfigStatus> {
  const c = await readConfig();
  return {
    configured: c.missing.length === 0,
    missing: c.missing,
    host: c.host,
    port: c.port,
    secure: c.secure,
    user: c.user,
    has_pass: !!c.pass,
    from: c.from,
    to: c.to,
  };
}

function getTransport(config: NotifyConfig) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    // Never send AUTH in clear text: a plain connection must upgrade with STARTTLS.
    requireTLS: !config.secure,
    tls: { minVersion: 'TLSv1.2' },
    auth: { user: config.user, pass: config.pass },
    name: 'mail.chart-inc.com',
    // An incident report must answer in a bounded time even when the SMTP server is down.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

/**
 * Send an administrative notification. Returns { sent: false, reason: 'not_configured' } when
 * the SMTP account or the recipient is missing; SMTP errors are thrown to the caller.
 * `opts.to` overrides the default recipient (used when telling the old address about a change).
 * `opts.config` uses an already-read configuration (used to keep using the old SMTP settings
 * while the settings screen is changing them).
 */
export async function sendNotificationEmail(
  subject: string,
  html: string,
  opts: { to?: string; config?: NotifyConfig } = {}
): Promise<NotifySendResult> {
  // The kill switch wins even when the caller passes an already-read configuration.
  if (process.env.NOTIFY_DISABLED === '1') return { sent: false, reason: 'not_configured' };
  const config = opts.config ?? (await loadNotifyConfig());
  if (!config) return { sent: false, reason: 'not_configured' };
  const to = (opts.to?.trim() || config.to).trim();
  if (!to) return { sent: false, reason: 'not_configured' };

  const transport = getTransport(config);
  await transport.sendMail({ from: config.from, to, subject, html });
  return { sent: true, to };
}
