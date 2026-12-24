'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import Icon from '@/components/ui/Icon';
import { IMPORTANCE_LABELS, type ImportanceLevel } from '@/lib/importance';

const BTN = 'inline-flex min-h-10 shrink-0 items-center justify-center rounded-md border border-mark-line bg-panel px-2.5 text-xs font-semibold text-ink-2 transition-colors hover:bg-soft hover:text-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark disabled:opacity-50 md:min-h-7';
const LEVELS: ImportanceLevel[] = ['high', 'normal', 'low'];

// The bar over the list while mail (or drafts) are chosen. It stays at the top of the list while scrolling.
export default function BulkBar({ label, checked, partly, onCheckAll, checkAllLabel, onClear, busy, confirm, onDelete, actions }: {
  label: string;
  checked: boolean;
  partly: boolean;
  onCheckAll: () => void;
  checkAllLabel: string;
  onClear: () => void;
  busy: boolean;
  /** The sentence shown before deleting */
  confirm: string;
  onDelete: () => void;
  actions?: ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  const boxRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (boxRef.current) boxRef.current.indeterminate = partly; }, [partly]);
  return (
    <div data-testid="bulk-bar" className="sticky top-0 z-20 space-y-1.5 border-b border-mark-line bg-mark-soft px-3.5 py-2">
      <div className="flex items-center gap-2.5">
        <input ref={boxRef} type="checkbox" aria-label={checkAllLabel} checked={checked} onChange={onCheckAll} className="h-4 w-4 shrink-0 cursor-pointer rounded border-edge accent-primary" />
        <span className="flex-1 text-sm font-semibold text-ink">{label}</span>
        <button type="button" onClick={onClear} title="選択解除" aria-label="選択を解除" className="-mr-1.5 grid h-10 w-10 place-items-center rounded-md text-ink-2 hover:bg-mark-line/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:h-7 md:w-7">
          <Icon name="close" className="h-4 w-4" strokeWidth={2} />
        </button>
      </div>
      {asking ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="min-w-0 flex-1 basis-40 text-xs font-medium text-ink">{confirm}</p>
          <button type="button" onClick={() => setAsking(false)} disabled={busy} className={BTN}>キャンセル</button>
          <button type="button" onClick={onDelete} disabled={busy} className={`${BTN} !border-alert !bg-alert !text-white hover:!bg-alert-strong`}>{busy ? '削除中…' : '削除する'}</button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {actions}
          <button type="button" onClick={() => setAsking(true)} disabled={busy} title="削除" className={`${BTN} !text-alert hover:!bg-alert-soft`}>削除</button>
        </div>
      )}
    </div>
  );
}

export function BulkButton({ onClick, disabled, title, children }: { onClick: () => void; disabled: boolean; title?: string; children: ReactNode }) {
  return <button type="button" onClick={onClick} disabled={disabled} title={title} className={BTN}>{children}</button>;
}

export function BulkStatus({ onPick, disabled }: { onPick: (status: string) => void; disabled: boolean }) {
  return (
    <select aria-label="ステータスを変更" defaultValue="" disabled={disabled} onChange={e => { const v = e.target.value; e.target.value = ''; if (v) onPick(v); }} className={`${BTN} w-18 cursor-pointer !px-1.5`}>
      <option value="">状態…</option>
      <option value="open">未対応</option>
      <option value="in_progress">対応中</option>
      <option value="done">完了</option>
    </select>
  );
}

// 重要度: move the chosen mail to a tier, for this mail only or for its sender too (docs/37)
export function BulkImportance({ onPick, disabled }: { onPick: (level: ImportanceLevel, rememberSender: boolean) => void; disabled: boolean }) {
  return (
    <select
      data-testid="bulk-importance" aria-label="重要度を変える" defaultValue="" disabled={disabled}
      onChange={e => {
        const [level, remember] = e.target.value.split(':');
        e.target.value = '';
        if (level) onPick(level as ImportanceLevel, remember === 'sender');
      }}
      className={`${BTN} w-20 cursor-pointer !px-1.5`}
    >
      <option value="">重要度…</option>
      <optgroup label="このメールだけ">
        {LEVELS.map(l => <option key={l} value={l}>{IMPORTANCE_LABELS[l]}にする</option>)}
      </optgroup>
      <optgroup label="差出人も今後この段に">
        {LEVELS.map(l => <option key={l} value={`${l}:sender`}>{IMPORTANCE_LABELS[l]}にする（差出人も）</option>)}
      </optgroup>
    </select>
  );
}
