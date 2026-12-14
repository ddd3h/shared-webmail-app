// Attack analytics for the admin security page: pure classification and aggregation, no database access.
// Attack detections come from security_events (bot blocks, scans, login sweeps, bad requests, session anomalies),
// and failed logins come from login_logs. An ip_blocked event is a consequence of a detection, so it is counted
// separately and never added to the detection total.
import { BOT_KIND_LABEL, type BotKind } from '@/lib/bot-guard';
import { matchesAny, normalizeIp } from '@/lib/cidr';
import { EVENT_LABEL, reasonLabel } from '@/lib/security-event-labels';

export const ANALYTICS_RANGE_DAYS = [7, 30] as const;
export type AnalyticsDays = typeof ANALYTICS_RANGE_DAYS[number];
export type AttackCategory = 'bot' | 'scan' | 'login' | 'web' | 'session' | 'other';
export type SeverityValue = 'info' | 'warn' | 'alert';

export const ATTACK_CATEGORY_LABEL: Record<AttackCategory, string> = {
  bot: 'ボット',
  scan: '探索・スキャン',
  login: 'ログイン攻撃',
  web: '不正リクエスト',
  session: 'セッション異常',
  other: 'その他',
};

// Only events that mean somebody attacked or probed the app. Account/operational events (mfa_enabled, policy changes,
// incident reports, ...) are deliberately left out. Session anomalies are kept in their own category because an
// ordinary network change can also cause them.
export const ATTACK_EVENT_TYPES: Record<string, AttackCategory> = {
  bot_blocked: 'bot',
  sweep_detected: 'scan',
  login_sweep: 'login',
  login_country_blocked: 'login',
  mfa_locked: 'login',
  password_login_refused: 'login',
  device_login_refused: 'login',
  bad_origin: 'web',
  ip_unknown: 'web',
  api_token_failures: 'web',
  reauth_failed: 'web',
  session_ip_mismatch: 'session',
  session_device_mismatch: 'session',
};

// Types the analytics API reads from security_events: the attack events plus ip_blocked (for the block count).
export const ANALYTICS_EVENT_TYPE_LIST = [...Object.keys(ATTACK_EVENT_TYPES), 'ip_blocked'];

export type AttackEventInput = {
  id: string; type: string; severity: string; ip: string | null; email: string | null; detail: string | null; created_at: Date;
};
export type FailedLoginInput = {
  ip_address: string; email: string; failure_reason: string | null; country: string | null; created_at: Date;
};
export type ActiveBlockInput = { ip: string; source: string };

export type DailyAttacks = { date: string; bot: number; scan: number; login: number; web: number; session: number; other: number };

export type AttackAnalytics = {
  range: { days: AnalyticsDays; from: string; to: string; prev_from: string; prev_to: string };
  summary: {
    detections: number; prev_detections: number;
    bot_blocked: number; scan_detected: number; login_attack_events: number;
    failed_logins: number; prev_failed_logins: number;
    attacker_ips: number; blocked_now: number;
    block_events: number; prev_block_events: number;
  };
  daily: DailyAttacks[];
  by_type: { type: string; label: string; category: AttackCategory; count: number }[];
  top_ips: { ip: string; detections: number; failed_logins: number; total: number; categories: AttackCategory[]; last_at: string; blocked: boolean }[];
  top_paths: { path: string; count: number }[];
  bot_kinds: { kind: string; label: string; count: number }[];
  login: {
    top_accounts: { email: string; count: number; last_at: string }[];
    reasons: { reason: string; label: string; count: number }[];
    countries: { country: string; count: number }[];
  };
  blocks: { active: number; auto: number; manual: number; permanent: number };
  recent: { id: string; type: string; label: string; category: AttackCategory; severity: SeverityValue; ip: string | null; email: string | null; detail: string; at: string }[];
};

export type AttackAnalyticsInput = {
  now: Date;
  days: AnalyticsDays;
  events: AttackEventInput[];
  failedLogins: FailedLoginInput[];
  activeBlocks: ActiveBlockInput[];
  permanentBlocks: number;
};

const JST_OFFSET_MS = 9 * 3600_000;

/** The calendar date (YYYY-MM-DD) of an instant in Japan time. */
export function jstDateKey(d: Date): string {
  return new Date(d.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Moves a YYYY-MM-DD date key by whole days without depending on the server's timezone. */
export function addDaysKey(key: string, delta: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** The first instant of a Japan-time calendar day. */
export function jstDayStart(key: string): Date {
  return new Date(`${key}T00:00:00+09:00`);
}

/** The window boundaries the API uses for a range: current and previous period, both Japan-time calendar days. */
export function analyticsWindows(now: Date, days: AnalyticsDays) {
  const todayKey = jstDateKey(now);
  const firstKey = addDaysKey(todayKey, -(days - 1));
  const prevFirstKey = addDaysKey(firstKey, -days);
  return {
    todayKey,
    firstKey,
    from: jstDayStart(firstKey),
    prevFrom: jstDayStart(prevFirstKey),
    prevTo: jstDayStart(firstKey),
  };
}

export function parseDetail(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

const text = (detail: Record<string, unknown>, key: string, max = 200): string => {
  const v = detail[key];
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
};

const truncate = (s: string, max = 240) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

const SWEEP_REASON_LABEL: Record<string, string> = {
  unauthenticated_path_scan: 'ログイン前のパス探索',
  unauthenticated_api_flood: 'ログイン前のAPI連打',
  record_sweep: 'レコードの連続閲覧',
};
const sweepReason = (r: string) => (r.startsWith('budget_') ? 'APIの利用上限超過' : SWEEP_REASON_LABEL[r] ?? r);

/** A short, human-readable summary of one attack event's detail JSON (path, User-Agent, indicator, ...). */
export function summarizeAttackDetail(type: string, detail: Record<string, unknown>): string {
  const path = text(detail, 'path');
  switch (type) {
    case 'bot_blocked': {
      const kind = text(detail, 'kind');
      const ua = text(detail, 'ua');
      const label = kind === 'unknown' ? '不明' : kind ? (BOT_KIND_LABEL[kind as BotKind] ?? kind) : 'ボット';
      return truncate([label, path, ua].filter(Boolean).join(' · '));
    }
    case 'sweep_detected': {
      const reason = text(detail, 'reason');
      return truncate([reason ? sweepReason(reason) : '', path].filter(Boolean).join(' · '));
    }
    case 'login_sweep': {
      const n = detail.distinct_accounts;
      return truncate([typeof n === 'number' ? `${n}アカウントを試行` : '', text(detail, 'reason')].filter(Boolean).join(' · '));
    }
    case 'bad_origin': {
      const origin = detail.origin === null ? 'null' : text(detail, 'origin');
      return truncate([origin ? `Origin: ${origin}` : '', path].filter(Boolean).join(' · '));
    }
    case 'ip_unknown':
      return truncate(path);
    case 'api_token_failures':
      return truncate([path, text(detail, 'error')].filter(Boolean).join(' · '));
    case 'reauth_failed':
      return truncate(text(detail, 'reason'));
    case 'session_ip_mismatch': {
      const expected = text(detail, 'expected');
      const got = text(detail, 'got');
      return truncate([expected && got ? `${expected} → ${got}` : '', path].filter(Boolean).join(' · '));
    }
    case 'device_login_refused':
      return truncate([text(detail, 'reason'), text(detail, 'place')].filter(Boolean).join(' · '));
    case 'login_country_blocked':
      return truncate(text(detail, 'country'));
    case 'session_device_mismatch':
    case 'password_login_refused':
      return truncate(path);
    default: {
      const fallback = path || text(detail, 'reason') || text(detail, 'origin');
      return truncate(fallback);
    }
  }
}

export const isAttackEventType = (type: string) => Object.prototype.hasOwnProperty.call(ATTACK_EVENT_TYPES, type);
export const attackCategory = (type: string): AttackCategory | null => ATTACK_EVENT_TYPES[type] ?? null;
export const eventLabel = (type: string) => EVENT_LABEL[type] ?? type;

const normalizeSeverity = (s: string): SeverityValue => (s === 'warn' || s === 'alert' ? s : 'info');
const validIp = (raw: string | null | undefined): string | null => {
  if (!raw) return null;
  const ip = normalizeIp(raw);
  return ip && ip !== 'unknown' ? ip : null;
};

export function buildAttackAnalytics(input: AttackAnalyticsInput): AttackAnalytics {
  const { now, days, events, failedLogins, activeBlocks, permanentBlocks } = input;
  const { todayKey, from, prevFrom, prevTo } = analyticsWindows(now, days);
  const fromMs = from.getTime();
  const prevFromMs = prevFrom.getTime();
  const dayKeys: string[] = [];
  for (let i = days - 1; i >= 0; i--) dayKeys.push(addDaysKey(todayKey, -i));
  const daily: DailyAttacks[] = dayKeys.map(date => ({ date, bot: 0, scan: 0, login: 0, web: 0, session: 0, other: 0 }));
  const dayIndex = new Map(daily.map((d, i) => [d.date, i]));

  let detections = 0;
  let prevDetections = 0;
  let blockEvents = 0;
  let prevBlockEvents = 0;
  let botBlocked = 0;
  let scanDetected = 0;
  let loginAttackEvents = 0;
  const byType = new Map<string, number>();
  const pathCounts = new Map<string, number>();
  const botKindCounts = new Map<string, number>();
  const attackerIps = new Set<string>();
  type IpAgg = { ip: string; detections: number; failed_logins: number; categories: Set<AttackCategory>; lastMs: number };
  const ipAggs = new Map<string, IpAgg>();
  const ipAgg = (ip: string): IpAgg => {
    let a = ipAggs.get(ip);
    if (!a) { a = { ip, detections: 0, failed_logins: 0, categories: new Set(), lastMs: 0 }; ipAggs.set(ip, a); }
    return a;
  };
  const recentRaw: { event: AttackEventInput; category: AttackCategory; detail: Record<string, unknown> }[] = [];

  for (const e of events) {
    const t = e.created_at.getTime();
    if (t < prevFromMs) continue;
    const isCurrent = t >= fromMs;
    if (!isCurrent) {
      if (e.type === 'ip_blocked') prevBlockEvents++;
      else if (isAttackEventType(e.type)) prevDetections++;
      continue;
    }
    if (e.type === 'ip_blocked') { blockEvents++; continue; }
    const category = attackCategory(e.type);
    if (!category) continue;
    detections++;
    if (e.type === 'bot_blocked') botBlocked++;
    if (e.type === 'sweep_detected') scanDetected++;
    if (category === 'login') loginAttackEvents++;
    byType.set(e.type, (byType.get(e.type) ?? 0) + 1);
    const idx = dayIndex.get(jstDateKey(e.created_at));
    if (idx !== undefined) daily[idx][category]++;
    const detail = parseDetail(e.detail);
    const path = text(detail, 'path').slice(0, 200);
    // Session anomalies carry ordinary app paths (/threads, /calendar) from a network change, not paths an attacker probed.
    if (path && category !== 'session') pathCounts.set(path, (pathCounts.get(path) ?? 0) + 1);
    if (e.type === 'bot_blocked') {
      const kind = text(detail, 'kind') || 'unknown';
      botKindCounts.set(kind, (botKindCounts.get(kind) ?? 0) + 1);
    }
    const ip = validIp(e.ip);
    if (ip) {
      attackerIps.add(ip);
      const a = ipAgg(ip);
      a.detections++;
      a.categories.add(category);
      if (t > a.lastMs) a.lastMs = t;
    }
    recentRaw.push({ event: e, category, detail });
  }

  let failedCurrent = 0;
  let failedPrev = 0;
  const accountCounts = new Map<string, { count: number; lastMs: number }>();
  const reasonCounts = new Map<string, number>();
  const countryCounts = new Map<string, number>();
  for (const l of failedLogins) {
    const t = l.created_at.getTime();
    if (t < prevFromMs) continue;
    if (t < fromMs) { failedPrev++; continue; }
    failedCurrent++;
    const email = (l.email || '').trim().toLowerCase() || '不明';
    const acc = accountCounts.get(email);
    if (acc) { acc.count++; if (t > acc.lastMs) acc.lastMs = t; }
    else accountCounts.set(email, { count: 1, lastMs: t });
    const reason = l.failure_reason || 'unknown';
    reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
    const country = (l.country || '').trim() || '不明';
    countryCounts.set(country, (countryCounts.get(country) ?? 0) + 1);
    const ip = validIp(l.ip_address);
    if (ip) {
      attackerIps.add(ip);
      const a = ipAgg(ip);
      a.failed_logins++;
      if (t > a.lastMs) a.lastMs = t;
    }
  }

  const activeIps = activeBlocks.map(b => b.ip);

  const topIps = [...ipAggs.values()]
    .sort((a, b) => (b.detections + b.failed_logins) - (a.detections + a.failed_logins) || b.detections - a.detections || a.ip.localeCompare(b.ip))
    .slice(0, 10)
    .map(a => ({
      ip: a.ip,
      detections: a.detections,
      failed_logins: a.failed_logins,
      total: a.detections + a.failed_logins,
      categories: [...a.categories],
      last_at: new Date(a.lastMs || now.getTime()).toISOString(),
      blocked: matchesAny(a.ip, activeIps),
    }));

  const recent = recentRaw
    .sort((a, b) => b.event.created_at.getTime() - a.event.created_at.getTime())
    .slice(0, 30)
    .map(({ event, category, detail }) => ({
      id: event.id,
      type: event.type,
      label: eventLabel(event.type),
      category,
      severity: normalizeSeverity(event.severity),
      ip: event.ip,
      email: event.email,
      detail: summarizeAttackDetail(event.type, detail),
      at: event.created_at.toISOString(),
    }));

  const reasonRows = [...reasonCounts.entries()]
    .map(([reason, count]) => ({ reason, label: reason === 'unknown' ? '不明' : reasonLabel(reason), count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));

  return {
    range: { days, from: from.toISOString(), to: now.toISOString(), prev_from: prevFrom.toISOString(), prev_to: prevTo.toISOString() },
    summary: {
      detections, prev_detections: prevDetections,
      bot_blocked: botBlocked, scan_detected: scanDetected, login_attack_events: loginAttackEvents,
      failed_logins: failedCurrent, prev_failed_logins: failedPrev,
      attacker_ips: attackerIps.size, blocked_now: activeBlocks.length,
      block_events: blockEvents, prev_block_events: prevBlockEvents,
    },
    daily,
    by_type: [...byType.entries()]
      .map(([type, count]) => ({ type, label: eventLabel(type), category: attackCategory(type) ?? 'other', count }))
      .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
    top_ips: topIps,
    top_paths: [...pathCounts.entries()]
      .map(([path, count]) => ({ path, count }))
      .sort((a, b) => b.count - a.count || a.path.localeCompare(b.path))
      .slice(0, 10),
    bot_kinds: [...botKindCounts.entries()]
      .map(([kind, count]) => ({ kind, label: BOT_KIND_LABEL[kind as BotKind] ?? (kind === 'unknown' ? '不明' : kind), count }))
      .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind)),
    login: {
      top_accounts: [...accountCounts.entries()]
        .map(([email, v]) => ({ email, count: v.count, last_at: new Date(v.lastMs).toISOString() }))
        .sort((a, b) => b.count - a.count || a.email.localeCompare(b.email))
        .slice(0, 8),
      reasons: reasonRows,
      countries: [...countryCounts.entries()]
        .map(([country, count]) => ({ country, count }))
        .sort((a, b) => b.count - a.count || a.country.localeCompare(b.country))
        .slice(0, 8),
    },
    blocks: {
      active: activeBlocks.length,
      auto: activeBlocks.filter(b => b.source === 'auto').length,
      manual: activeBlocks.filter(b => b.source !== 'auto').length,
      permanent: permanentBlocks,
    },
    recent,
  };
}
