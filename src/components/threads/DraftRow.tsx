'use client';
// One row of 「下書き」: the same two lines as a mail, with who it is written to in place of who sent it.
import Icon from '@/components/ui/Icon';
import { formatDate } from './ThreadRow';

export type DraftItem = {
  id: string;
  thread_id: string | null;
  to_raw: string | null;
  subject: string | null;
  is_shared: boolean;
  updated_at: string;
  mailbox: { display_name: string; type: string } | null;
  user: { name: string };
  thread: { subject: string } | null;
  _count: { attachments: number };
};

export default function DraftRow({ d, wide, isSelected, selectionMode, onOpen, onToggle, onDelete }: {
  d: DraftItem; /** The list has the whole window (see ThreadRow) */ wide: boolean; isSelected: boolean; selectionMode: boolean; onOpen: () => void; onToggle: () => void; onDelete: () => void;
}) {
  const subject = d.thread?.subject ? `Re: ${d.thread.subject}` : d.subject || '(件名なし)';
  const place = [d.is_shared && `${d.user.name}さんの共有下書き`, d.mailbox?.display_name].filter(Boolean).join(' ・ ');
  return (
    <div onClick={selectionMode ? onToggle : onOpen}
      className={`group flex cursor-pointer select-none gap-3 border-b border-line px-4 py-2.5 transition-colors md:gap-2 md:px-3.5 md:py-2 ${isSelected ? 'bg-mark-soft' : 'hover:bg-side'}`}>
      <button type="button" tabIndex={-1} aria-hidden onClick={e => { e.stopPropagation(); onToggle(); }}
        className={`mt-0.5 grid w-10 h-10 shrink-0 place-items-center rounded-full md:hidden ${isSelected ? 'bg-primary text-white' : 'bg-soft text-ink-2'}`}>
        <Icon name={isSelected ? 'tick' : 'pen'} className="h-4.5 w-4.5" strokeWidth={isSelected ? 2.5 : 1.6} />
      </button>
      <div className="hidden h-5.5 w-4 shrink-0 place-items-center self-center md:grid">
        <input type="checkbox" checked={isSelected} onChange={() => {}} onClick={e => { e.stopPropagation(); onToggle(); }} aria-label={`${subject} を選択`}
          className={`h-4 w-4 cursor-pointer rounded border-edge accent-primary focus:outline-hidden focus-visible:ring-2 focus-visible:ring-mark ${selectionMode ? '' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'}`} />
      </div>
      {/* wide screens: in the place where a mail has its sender's icon */}
      <span aria-hidden className="mr-1 hidden h-8 w-8 shrink-0 place-items-center self-center rounded-full bg-soft text-ink-2 md:grid"><Icon name="pen" className="h-4 w-4" /></span>
      <div className={`min-w-0 flex-1 ${wide ? 'lg:flex lg:items-center lg:gap-4' : ''}`}>
        <div className={`flex items-center gap-2 leading-5.5 ${wide ? 'lg:contents' : ''}`}>
          <span className={`min-w-0 flex-1 truncate text-sm text-ink-2 ${wide ? 'lg:w-52 lg:flex-none split:w-64' : ''}`}>{d.to_raw ? `宛先: ${d.to_raw.split(/[,;\s]+/)[0]}` : '(宛先なし)'}</span>
          <time dateTime={d.updated_at} className={`shrink-0 text-xs tabular-nums text-ink-3 ${wide ? 'lg:order-2 lg:w-21 lg:text-right' : ''}`}>{formatDate(d.updated_at)}</time>
        </div>
        <div className={`flex items-center gap-1.5 leading-5.5 ${wide ? 'lg:order-1 lg:min-w-0 lg:flex-1' : ''}`}>
          <span className="min-w-0 truncate text-sm text-ink">{subject}</span>
          {d._count?.attachments > 0 && <span title="添付あり" className="text-ink-3"><Icon name="clip" className="h-3.5 w-3.5" strokeWidth={2} /></span>}
          {place && <span className="ml-auto min-w-0 max-w-40 shrink-[4] truncate pl-2 text-xs text-ink-3">{place}</span>}
        </div>
      </div>
      {!selectionMode && (
        <button type="button" onClick={e => { e.stopPropagation(); onDelete(); }} aria-label="下書きを削除" title="削除"
          className="-mr-1.5 grid h-10 w-10 shrink-0 place-items-center self-center rounded-md text-ink-3 transition-opacity hover:bg-alert-soft hover:text-alert focus-visible:opacity-100 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:h-7 md:w-7 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
          <Icon name="trash" className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
