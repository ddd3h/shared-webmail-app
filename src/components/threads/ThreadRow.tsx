'use client';
// One row of the mail list (/threads): the phone layout and the PC layout. Used by the date-ordered list and by the
// panels of 重要度モード (src/components/threads/ImportancePanels.tsx).
import type { ReactNode, MouseEvent } from 'react';
import SenderAvatar from '@/components/SenderAvatar';

export type ThreadReader = { id: string; name: string; mattermost_user_id: string | null };

export type Thread = {
  id: string;
  subject: string;
  status: string;
  unread_count: number;
  last: string;
  mailbox: string;
  mailbox_type: string;
  mailbox_id: string;
  assigned: string | null;
  last_replied_by: string | null;
  from_email: string | null;
  from_name: string | null;
  has_mattermost: boolean;
  has_draft: boolean;
  readers: ThreadReader[];
  match?: 'semantic'; // found by meaning, not by the words (only in a search with 意味検索)
  score?: number;
  importance?: 'high' | 'normal' | 'low'; // 重要度モード
  importance_reason?: string | null;
};

const MAILBOX_COLOR_PALETTE = [
  'bg-violet-500', 'bg-emerald-500', 'bg-amber-500', 'bg-rose-500',
  'bg-cyan-500', 'bg-pink-500', 'bg-indigo-500', 'bg-teal-500',
];

function mailboxColorIndex(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (Math.imul(31, h) + id.charCodeAt(i)) >>> 0;
  return h % MAILBOX_COLOR_PALETTE.length;
}

export function mailboxDot(mailboxId: string, name: string) {
  const cls = MAILBOX_COLOR_PALETTE[mailboxColorIndex(mailboxId)];
  return (
    <span title={name} className={`inline-block w-2 h-2 rounded-full shrink-0 ${cls}`} />
  );
}

export const STATUS_LABELS: Record<string, string> = {
  open: '未対応',
  in_progress: '対応中',
  waiting: '対応中',  // treat legacy 'waiting' same as in_progress
  done: '完了',
  archived: 'アーカイブ'
};

export const STATUS_CHIP: Record<string, string> = {
  open: 'bg-rose-50 text-rose-700 ring-rose-200',
  in_progress: 'bg-blue-50 text-blue-700 ring-blue-200',
  waiting: 'bg-blue-50 text-blue-700 ring-blue-200',
  done: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  archived: 'bg-gray-100 text-gray-500 ring-gray-200'
};

export function formatDate(d: string) {
  const date = new Date(d);
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  if (diff < 60 * 60 * 1000) {
    const m = Math.floor(diff / 60000);
    return m <= 0 ? 'たった今' : `${m}分前`;
  }
  if (diff < 24 * 60 * 60 * 1000) return date.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
  if (diff < 7 * 24 * 60 * 60 * 1000) return `${date.toLocaleDateString('ja-JP', { weekday: 'short' })}曜`;
  if (now.getFullYear() === date.getFullYear()) return date.toLocaleDateString('ja-JP', { month: 'short', day: 'numeric' });
  return date.toLocaleDateString('ja-JP', { year: 'numeric', month: 'short', day: 'numeric' });
}

// The line above the first thread a search found by meaning only
export function SemanticDivider() {
  return (
    <div onClick={e => e.stopPropagation()} className="px-4 py-2 bg-violet-50 border-y border-violet-100 text-xs font-medium text-violet-800 cursor-default">
      意味が近いメール <span className="font-normal text-violet-700">（言葉は一致しませんが、内容が近いものです）</span>
    </div>
  );
}

export default function ThreadRow({ t, index, isSelected, selectionMode, isSearching, onRowClick, onCheckboxClick, before, title }: {
  t: Thread;
  // the row's place in the list on screen (shift-click selects a range by it)
  index: number;
  isSelected: boolean;
  selectionMode: boolean;
  isSearching: boolean;
  onRowClick: (e: MouseEvent, id: string, index: number) => void;
  onCheckboxClick: (e: MouseEvent, id: string, index: number) => void;
  before?: ReactNode;
  title?: string;
}) {
  const isUnread = t.unread_count > 0;
  return (
    <div
      onClick={(e) => onRowClick(e, t.id, index)}
      title={title}
      className={`group cursor-pointer transition-colors select-none ${
        isSelected ? 'bg-blue-50' : isUnread ? 'bg-white hover:bg-blue-50/50' : 'hover:bg-gray-50'
      }`}
    >
      {before}
      {/* ── モバイルレイアウト (< sm) ── */}
      <div className="flex items-start gap-3 px-4 py-3 sm:hidden">
        {/* アバタータップで選択 */}
        <div className="relative shrink-0 mt-0.5">
          <div
            onClick={(e) => onCheckboxClick(e, t.id, index)}
            className={`w-10 h-10 rounded-full flex items-center justify-center transition-all ${
              isSelected ? 'bg-blue-600 text-white' : ''
            }`}
          >
            {isSelected ? (
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
              </svg>
            ) : (
              <SenderAvatar email={t.from_email} name={t.from_name} size={40} />
            )}
          </div>
          {isUnread && !isSelected && (
            <div className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-blue-500 border-2 border-white" />
          )}
        </div>
        {/* 3行コンテンツ */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            <span className={`flex-1 min-w-0 truncate text-sm ${isUnread ? 'font-bold text-gray-900' : 'text-gray-600'}`}>
              {t.from_name || t.from_email?.split('@')[0] || '(不明)'}
            </span>
            {t.mailbox_type === 'team' && (
              <span className={`shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-full text-xs font-medium ring-1 ring-inset ${STATUS_CHIP[t.status] || 'bg-gray-50 text-gray-500 ring-gray-200'}`}>
                {STATUS_LABELS[t.status] || t.status}
              </span>
            )}
            <span className={`shrink-0 text-xs tabular-nums ${isUnread ? 'font-semibold text-gray-700' : 'text-gray-500'}`}>
              {formatDate(t.last)}
            </span>
          </div>
          <div className="flex items-center gap-1.5 mt-0.5">
            {isSearching
              ? <span className="shrink-0 inline-flex items-center gap-1 text-xs text-gray-500 font-medium">
                  {mailboxDot(t.mailbox_id, t.mailbox)}
                  <span className="truncate max-w-[104px]">{t.mailbox}</span>
                </span>
              : t.mailbox_type === 'team' && mailboxDot(t.mailbox_id, t.mailbox)
            }
            <span className={`flex-1 min-w-0 truncate text-sm ${isUnread ? 'font-medium text-gray-800' : 'text-gray-500'}`}>
              {t.subject || '(件名なし)'}
            </span>
            {t.match === 'semantic' && (
              <span title={`近さ ${t.score}`} className="shrink-0 text-[11px] px-1.5 py-0.5 rounded-sm bg-violet-50 text-violet-700 font-medium">意味</span>
            )}
            {t.has_mattermost && (
              <span title="Mattermost あり" className="shrink-0 text-xs px-1.5 py-0.5 rounded-sm bg-purple-50 text-purple-700 font-medium">M</span>
            )}
            {t.has_draft && (
              <svg className="shrink-0 w-3.5 h-3.5 text-amber-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><title>下書きあり</title>
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
              </svg>
            )}
          </div>
          {t.mailbox_type === 'team' && t.readers.length > 0 && (
            <div className="flex items-center gap-1.5 mt-1.5">
              <span className="text-xs text-gray-500 shrink-0">既読</span>
              <div className="flex items-center -space-x-1">
                {t.readers.slice(0, 8).map(r => (
                  <div key={r.id} title={r.name} className="w-6 h-6 rounded-full border-2 border-white overflow-hidden bg-gray-200 flex items-center justify-center text-[10px] font-bold text-gray-500 shrink-0">
                    {r.mattermost_user_id ? (
                      <img src={`/api/users/${r.id}/avatar`} alt={r.name} className="w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; e.currentTarget.parentElement!.textContent = r.name[0]?.toUpperCase() || '?'; }} />
                    ) : r.name[0]?.toUpperCase() || '?'}
                  </div>
                ))}
                {t.readers.length > 8 && (
                  <div className="w-6 h-6 rounded-full border-2 border-white bg-gray-100 flex items-center justify-center text-[10px] font-bold text-gray-500 shrink-0">+{t.readers.length - 8}</div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── PCレイアウト (sm+) — 変更前のレイアウト ── */}
      <div className="hidden sm:flex items-center gap-3 px-4 py-3">
        {/* 未読ドット / チェックボックス */}
        <div className="shrink-0 w-5 flex items-center justify-center relative">
          {isUnread && !selectionMode && (
            <div className="w-2 h-2 rounded-full bg-blue-500 group-hover:opacity-0 transition-opacity" />
          )}
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => {}}
            onClick={(e) => onCheckboxClick(e, t.id, index)}
            aria-label={`${t.subject || '(件名なし)'} を選択`}
            className={`absolute w-4 h-4 rounded text-blue-600 border-gray-300 cursor-pointer transition-opacity focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 ${
              selectionMode || isSelected
                ? 'opacity-100 pointer-events-auto'
                : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto'
            }`}
          />
        </div>
        {/* アバター */}
        <SenderAvatar email={t.from_email} name={t.from_name} size={32} />
        {/* From */}
        <div className={`shrink-0 w-32 truncate text-sm ${isUnread ? 'font-bold text-gray-900' : 'text-gray-600'}`}>
          {t.from_name || t.from_email?.split('@')[0] || '(不明)'}
        </div>
        {/* 件名 */}
        <div className="flex-1 min-w-0 flex items-center gap-2">
          {isSearching
            ? <span className="shrink-0 inline-flex items-center gap-1 text-[11px] text-gray-500 font-medium whitespace-nowrap">
                {mailboxDot(t.mailbox_id, t.mailbox)}
                <span className="truncate max-w-[100px]">{t.mailbox}</span>
              </span>
            : t.mailbox_type === 'team' && mailboxDot(t.mailbox_id, t.mailbox)
          }
          <span className={`truncate text-sm ${isUnread ? 'font-semibold text-gray-900' : 'text-gray-700'}`}>
            {t.subject || '(件名なし)'}
          </span>
          {t.match === 'semantic' && (
            <span title={`近さ ${t.score}`} className="shrink-0 text-[11px] px-1.5 py-0.5 rounded-sm bg-violet-50 text-violet-700 font-medium">意味</span>
          )}
          {t.has_mattermost && (
            <span title="Mattermost あり" className="shrink-0 text-xs px-1.5 py-0.5 rounded-sm bg-purple-50 text-purple-700 font-medium">M</span>
          )}
          {t.has_draft && (
            <svg className="shrink-0 w-3.5 h-3.5 text-amber-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><title>下書きあり</title>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
            </svg>
          )}
        </div>
        {/* チームメール: 担当 + ステータス + 既読 */}
        {t.mailbox_type === 'team' && (
          <>
            <div className="shrink-0 hidden md:flex items-center gap-1.5 min-w-0 max-w-[120px]">
              {t.assigned ? (
                <span className="truncate text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-full px-2 py-0.5 max-w-full">
                  {t.assigned}
                </span>
              ) : (
                <span className="text-xs text-gray-500">未担当</span>
              )}
            </div>
            <div className="shrink-0 hidden md:block">
              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ring-1 ring-inset ${STATUS_CHIP[t.status] || 'bg-gray-50 text-gray-500 ring-gray-200'}`}>
                {STATUS_LABELS[t.status] || t.status}
              </span>
            </div>
            {t.readers.length > 0 && (
              <div className="shrink-0 hidden sm:flex items-center -space-x-1.5">
                {t.readers.slice(0, 5).map(r => (
                  <div key={r.id} title={r.name} className="w-5 h-5 rounded-full border border-white overflow-hidden bg-gray-200 flex items-center justify-center text-[9px] font-bold text-gray-500">
                    {r.mattermost_user_id ? (
                      <img src={`/api/users/${r.id}/avatar`} alt={r.name} className="w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; e.currentTarget.parentElement!.textContent = r.name[0]?.toUpperCase() || '?'; }} />
                    ) : r.name[0]?.toUpperCase() || '?'}
                  </div>
                ))}
                {t.readers.length > 5 && (
                  <div className="w-5 h-5 rounded-full border border-white bg-gray-100 flex items-center justify-center text-[9px] font-bold text-gray-500">+{t.readers.length - 5}</div>
                )}
              </div>
            )}
          </>
        )}
        {/* 日付 */}
        <div className={`shrink-0 text-xs tabular-nums w-14 text-right ${isUnread ? 'font-semibold text-gray-700' : 'text-gray-500'}`}>
          {formatDate(t.last)}
        </div>
      </div>
    </div>
  );
}
