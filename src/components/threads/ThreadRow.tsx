'use client';
// One row of the mail list: who and when on the first line, the subject and how far along it is on the second. When the list has
// the whole window (`wide`: no mail is open), all of it is on one line from 1024px on. Used by the date-ordered list and by the
// panels of 重要度モード (ImportancePanels.tsx).
import type { ReactNode, MouseEvent } from 'react';
import SenderAvatar from '@/components/SenderAvatar';
import UserAvatar from '@/components/UserAvatar';
import Icon from '@/components/ui/Icon';
import StatusMark, { type Progress } from '@/components/ui/StatusMark';

export type ThreadReader = { id: string; name: string; mattermost_user_id: string | null };

export type ThreadAssignee = { id: string; name: string; has_picture: boolean };

export type Thread = {
  id: string;
  subject: string;
  status: string;
  unread_count: number;
  last: string;
  mailbox: string;
  mailbox_type: string;
  mailbox_id: string;
  assigned_user: ThreadAssignee | null;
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

// Which mailbox a mail is in: a color per mailbox, to tell them apart. Not the red, amber, green and blue that stand for a state.
const MAILBOX_COLOR_PALETTE = [
  'bg-violet-500', 'bg-teal-500', 'bg-pink-400', 'bg-sky-400',
  'bg-orange-400', 'bg-lime-500', 'bg-fuchsia-500', 'bg-slate-400',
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

export const STATUS_PROGRESS: Record<string, Progress> = { open: 'open', in_progress: 'doing', waiting: 'doing', done: 'done', archived: 'off' };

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
    <div onClick={e => e.stopPropagation()} className="cursor-default border-b border-line bg-side px-3.5 py-2 text-xs font-semibold text-ink-2">
      意味が近いメール <span className="font-normal text-ink-3">（言葉は一致しませんが、内容が近いものです）</span>
    </div>
  );
}

// Who has read it (shared mail): the first letters, the names on hover
function Readers({ readers, className = '' }: { readers: ThreadReader[]; className?: string }) {
  const names = `既読: ${readers.map(r => r.name).join('、')}`;
  const shown = readers.length > 4 ? readers.slice(0, 3) : readers;
  return (
    <span role="img" aria-label={names} title={names} className={`flex shrink-0 -space-x-1 ${className}`}>
      {shown.map(r => (
        <UserAvatar key={r.id} userId={r.id} name={r.name} hasPicture={!!r.mattermost_user_id} className="h-4.5 w-4.5 border border-panel text-[9px]" />
      ))}
      {readers.length > shown.length && <span className="grid h-4.5 min-w-4.5 place-items-center rounded-full border border-panel bg-soft px-0.5 text-[9px] font-semibold leading-none text-ink-3">+{readers.length - shown.length}</span>}
    </span>
  );
}

// Who takes care of it (shared mail). Nobody yet: an empty, dashed circle.
function Assignee({ person, wide }: { person: ThreadAssignee | null; wide: boolean }) { // the name beside it: on a phone, and in a wide list
  const label = person ? `担当: ${person.name}` : '未担当';
  return (
    <span role="img" aria-label={label} title={label} className={`flex shrink-0 items-center gap-1.5 ${wide ? 'lg:order-4 split:w-32' : ''}`}>
      {person
        ? <UserAvatar userId={person.id} name={person.name} hasPicture={person.has_picture} tone="dark" className="h-5.5 w-5.5 text-[10.5px]" />
        : <span className="block h-5.5 w-5.5 rounded-full border-[1.5px] border-dashed border-edge" />}
      <span className={`min-w-0 max-w-32 truncate text-xs ${wide ? 'md:max-split:hidden split:max-w-none' : 'md:hidden'} ${person ? 'text-ink-2' : 'text-ink-3'}`}>{person?.name ?? '未担当'}</span>
    </span>
  );
}

export default function ThreadRow({ t, index, wide, isSelected, isOpen, selectionMode, isSearching, showMailbox, onRowClick, onCheckboxClick, before, title }: {
  t: Thread;
  // the row's place in the list on screen (shift-click selects a range by it)
  index: number;
  /** The list has the whole window: no mail is open beside it */
  wide: boolean;
  isSelected: boolean;
  /** This mail is the one shown beside the list */
  isOpen: boolean;
  selectionMode: boolean;
  isSearching: boolean;
  /** Mark which shared mailbox it is in: only worth it when there is more than one */
  showMailbox: boolean;
  onRowClick: (e: MouseEvent, id: string, index: number) => void;
  onCheckboxClick: (e: MouseEvent, id: string, index: number) => void;
  before?: ReactNode;
  title?: string;
}) {
  const isUnread = t.unread_count > 0;
  const isTeam = t.mailbox_type === 'team';
  const subject = t.subject || '(件名なし)';
  const strong = isUnread ? 'font-bold text-ink' : '';
  return (
    <>
      {before}
      <div
        onClick={e => onRowClick(e, t.id, index)}
        title={title}
        data-testid="thread-row"
        data-thread-id={t.id}
        data-unread={isUnread || undefined}
        className={`group flex cursor-pointer select-none gap-3 border-b border-line px-4 py-2.5 transition-colors md:gap-2 md:px-3.5 md:py-2 ${isSelected ? 'bg-mark-soft' : isOpen ? 'bg-soft' : 'hover:bg-side'}`}
      >
        {/* phone: the avatar; a tap on it chooses the row */}
        <div className="relative mt-0.5 shrink-0 md:hidden">
          <div onClick={e => onCheckboxClick(e, t.id, index)} className={`w-10 h-10 rounded-full grid place-items-center ${isSelected ? 'bg-primary text-white' : ''}`}>
            {isSelected ? <Icon name="tick" strokeWidth={2.5} /> : <SenderAvatar email={t.from_email} name={t.from_name} size={40} />}
          </div>
          {isUnread && !isSelected && <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-panel bg-mark" />}
        </div>
        {/* wide screens: the unread dot, and a checkbox in its place on hover */}
        <div className="relative hidden h-5.5 w-4 shrink-0 place-items-center self-center md:grid">
          {isUnread && !selectionMode && <span className="h-2 w-2 rounded-full bg-mark transition-opacity group-hover:opacity-0 group-focus-within:opacity-0" />}
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => {}}
            onClick={e => onCheckboxClick(e, t.id, index)}
            aria-label={`${subject} を選択`}
            className={`absolute h-4 w-4 cursor-pointer rounded border-edge accent-primary focus:outline-hidden focus-visible:ring-2 focus-visible:ring-mark ${
              selectionMode || isSelected ? '' : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100'}`}
          />
        </div>
        {/* wide screens: who sent it (company logo, picture, or the first letter) */}
        <div className="mr-1 hidden shrink-0 self-center md:block"><SenderAvatar email={t.from_email} name={t.from_name} size={32} className={isOpen ? 'bg-panel!' : ''} /></div>

        <div className={`min-w-0 flex-1 ${wide ? 'lg:flex lg:items-center lg:gap-4' : ''}`}>
          <div className={`flex items-center gap-2 leading-5.5 ${wide ? 'lg:contents' : ''}`}>
            <span className={`min-w-0 flex-1 truncate text-sm ${wide ? 'lg:w-36 lg:flex-none split:w-48' : ''} ${strong || 'text-ink-2'}`}>{t.from_name || t.from_email?.split('@')[0] || '(不明)'}</span>
            {isTeam && t.readers.length > 0 && <Readers readers={t.readers} className={`max-md:hidden ${wide ? 'lg:order-2' : ''}`} />}
            <time dateTime={t.last} className={`shrink-0 text-xs tabular-nums ${wide ? 'lg:order-5 lg:w-21 lg:text-right' : ''} ${isUnread ? 'font-semibold text-ink-2' : 'text-ink-3'}`}>{formatDate(t.last)}</time>
          </div>
          {/* phone: the subject has a line to itself, and the state and the person of shared mail come below it */}
          <div className={`flex items-center gap-x-2 leading-5.5 max-md:flex-wrap ${wide ? 'lg:contents' : ''}`}>
            <span className={`flex min-w-0 flex-1 items-center gap-1.5 max-md:basis-full ${wide ? 'lg:order-1' : ''}`}>
              {((isTeam && showMailbox) || isSearching) && mailboxDot(t.mailbox_id, t.mailbox)}
              {isSearching && <span className="max-w-24 shrink-0 truncate text-xs text-ink-3">{t.mailbox}</span>}
              {/* a real link: Tab reaches it, and Ctrl/⌘-click opens a new browser tab. A plain click is the row's. */}
              <a
                href={`/threads/${t.id}`} draggable={false} aria-current={isOpen ? 'page' : undefined}
                onClick={e => { if ((e.metaKey || e.ctrlKey) && !selectionMode) e.stopPropagation(); else e.preventDefault(); }}
                className={`truncate text-sm hover:text-ink focus-visible:underline focus-visible:outline-hidden ${strong || 'text-ink'}`}
              >{subject}</a>
              {t.match === 'semantic' && <span title={`近さ ${t.score}`} className="shrink-0 rounded-sm bg-soft px-1.5 text-[11px] leading-4.5 text-ink-2">意味</span>}
              {t.has_mattermost && <span title="Mattermost あり" className="shrink-0 rounded-sm bg-soft px-1.5 text-[11px] font-semibold leading-4.5 text-ink-2">M</span>}
              {t.has_draft && <span title="下書きあり" className="shrink-0 text-xs font-medium text-wait">下書き</span>}
            </span>
            {isTeam && <span className={`shrink-0 ${wide ? 'lg:order-3 lg:w-18' : ''}`}><StatusMark progress={STATUS_PROGRESS[t.status] ?? 'off'} label={STATUS_LABELS[t.status] || t.status} /></span>}
            {isTeam && <Assignee person={t.assigned_user ?? null} wide={wide} />}
            {isTeam && t.readers.length > 0 && <Readers readers={t.readers} className="ml-auto md:hidden" />}
          </div>
        </div>
      </div>
    </>
  );
}
