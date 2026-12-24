// The search words of the mail list: from: to: subject: ... put together from the detailed conditions, and taken apart again for the chips.

export type SearchFilters = {
  from: string; to: string; cc: string; bcc: string; subject: string; body: string;
  mailbox: string; status: string; assigned: string; after: string; before: string; attachment: boolean;
};
export const NO_FILTERS: SearchFilters = { from: '', to: '', cc: '', bcc: '', subject: '', body: '', mailbox: '', status: '', assigned: '', after: '', before: '', attachment: false };

export const countFilters = (f: SearchFilters) => Object.values(f).filter(v => (typeof v === 'string' ? v.trim() : v)).length;

export function buildSearchQuery(words: string, f: SearchFilters): string {
  const parts = [words.trim()];
  for (const key of ['from', 'to', 'cc', 'bcc', 'subject', 'body', 'mailbox', 'status', 'assigned', 'after', 'before'] as const) {
    if (f[key].trim()) parts.push(`${key}:${f[key].trim()}`);
  }
  if (f.attachment) parts.push('has:attachment');
  return parts.filter(Boolean).join(' ');
}

export type SearchChipType = 'text' | 'from' | 'to' | 'cc' | 'bcc' | 'subject' | 'body' | 'mailbox' | 'status' | 'assigned' | 'after' | 'before' | 'attachment';
export const CHIP_PREFIX: Record<SearchChipType, string> = {
  text: '', from: '送信者', to: '宛先', cc: 'CC', bcc: 'BCC', subject: '件名', body: '本文',
  mailbox: 'メールボックス', status: 'ステータス', assigned: '担当', after: '以降', before: '以前', attachment: '',
};
const PREFIXES: SearchChipType[] = ['from', 'to', 'cc', 'bcc', 'subject', 'body', 'mailbox', 'status', 'assigned', 'after', 'before'];
const STATUS_WORDS: Record<string, string> = { open: '未対応', in_progress: '対応中', done: '完了', waiting: '保留' };

export type SearchChip = { type: SearchChipType; value: string; raw: string };

export function parseSearchChips(q: string): SearchChip[] {
  const chips: SearchChip[] = [];
  for (const tok of q.trim().split(/\s+/)) {
    if (!tok) continue;
    if (tok.toLowerCase() === 'has:attachment') { chips.push({ type: 'attachment', value: '添付あり', raw: tok }); continue; }
    const colon = tok.indexOf(':');
    if (colon > 0) {
      const prefix = tok.toLowerCase().slice(0, colon) as SearchChipType;
      const value = tok.slice(colon + 1);
      if (value && PREFIXES.includes(prefix)) {
        chips.push({ type: prefix, value: prefix === 'status' ? STATUS_WORDS[value] ?? value : value, raw: tok });
        continue;
      }
    }
    chips.push({ type: 'text', value: tok, raw: tok });
  }
  return chips;
}

export const removeChipFromQuery = (q: string, raw: string) => q.split(/\s+/).filter(t => t !== raw).join(' ').trim();

// ---- what this person searched for before, kept on this device ----
const HISTORY_KEY = 'threads-search-history';
export function getSearchHistory(): string[] {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); } catch { return []; }
}
export function addSearchHistory(q: string) {
  if (!q.trim()) return;
  localStorage.setItem(HISTORY_KEY, JSON.stringify([q, ...getSearchHistory().filter(x => x !== q)].slice(0, 10)));
}
export const clearSearchHistory = () => localStorage.removeItem(HISTORY_KEY);
