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
export type Policy = { allowed_cidrs: string; trusted_cidrs: string; allowed_countries: string; session_max_days: number; new_device_alert: boolean; device_binding: boolean; require_2fa: boolean; mfa_trust_days: number; block_bots: boolean; block_agents: boolean; remember_days: number; idle_minutes: number; reauth_minutes?: number; your_ip: string };

export { EVENT_LABEL, reasonLabel } from '@/lib/security-event-labels';
export const SEVERITY_STYLE = { info: 'bg-soft text-ink-2', warn: 'bg-wait-soft text-wait', alert: 'bg-alert-soft text-alert' } as const;
export const SEVERITY_LABEL = { info: '情報', warn: '注意', alert: '警告' } as const;
