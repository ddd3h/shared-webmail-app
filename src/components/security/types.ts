export type Overview = {
  summary: { failed_24h: number; succeeded_24h: number; active_sessions: number; blocked: number; locked: number };
  top_ips: { key: string; count: number }[];
  top_accounts: { key: string; count: number }[];
  events: { id: string; type: string; severity: 'info' | 'warn' | 'alert'; ip: string | null; email: string | null; detail: Record<string, unknown> | null; at: string }[];
  blocks: { id: string; ip: string; reason: string; source: 'manual' | 'auto'; expires_at: string | null; created_at: string; trusted?: boolean }[];
  blocks_total: number;
  blocks_page: number;
  blocks_pages: number;
  locked: { id: string; name: string; email: string }[];
  people: { id: string; name: string; email: string; mfa: boolean; passkeys: number }[];
  recent_logins: { id: string; success: boolean; reason: string | null; ip: string; device: string; place: string | null; at: string; email: string; name: string | null }[];
};
export type Person = { id: string; name: string; email: string; mfa: boolean; passkeys: number; created_at: string; last_login_at: string | null };
export type People = { locked: { id: string; name: string; email: string }[]; people: Person[] };
export type Policy = { allowed_cidrs: string; trusted_cidrs: string; allowed_countries: string; session_max_days: number; new_device_alert: boolean; device_binding: boolean; require_2fa: boolean; mfa_trust_days: number; block_bots: boolean; remember_days: number; idle_minutes: number; reauth_minutes?: number; your_ip: string };

export { EVENT_LABEL } from '@/lib/security-event-labels';
export const SEVERITY_STYLE = { info: 'bg-gray-100 text-gray-600', warn: 'bg-amber-100 text-amber-700', alert: 'bg-red-100 text-red-700' } as const;
export const SEVERITY_LABEL = { info: '情報', warn: '注意', alert: '警告' } as const;

// What a stored failure reason means, in words (limits have several variants that read the same to a person)
const REASONS: Record<string, string> = {
  wrong_password: 'パスワード違い', user_not_found: 'パスワード違い', account_locked: 'アカウントがロック中', country_not_allowed: '許可されていない国',
  ip_blocked: 'ブロック中のアドレス', wrong_2fa: '認証コードが違う', network_not_allowed: '許可されていないネットワーク', sweep_blocked: 'スイーピング（多数のアカウントを試行）',
};
export const reasonLabel = (reason: string | null) => (!reason ? '' : reason.startsWith('rate_limited') ? '試行回数の制限' : REASONS[reason] ?? reason);
