'use client';
// 重要度モード of the mail list: three panels, 最重要 on top, then 重要, then その他 (docs/37_mail_importance.md).
// Each panel is its own request (GET /api/threads?importance=...&limit=...); the page owns the data, because selecting
// rows (shift-click ranges, the bulk bar) works on one list: the rows of the open panels, top to bottom.
import type { ReactNode } from 'react';
import { IMPORTANCE_LABELS, IMPORTANCE_LEVELS, type ImportanceLevel } from '@/lib/importance';
import Icon from '@/components/ui/Icon';
import type { Thread } from '@/components/threads/ThreadRow';

export const PANEL_STEP = 20;
// the API gives at most this many rows at once; older mail of a long panel is in the date-ordered list
export const PANEL_MAX = 200;

export type PanelData = { items: Thread[]; total: number; loaded: boolean; loadingMore: boolean };
export type Panels = Record<ImportanceLevel, PanelData>;
export type Collapsed = Record<ImportanceLevel, boolean>;

export const DEFAULT_COLLAPSED: Collapsed = { high: false, normal: false, low: true };

// The rows on screen, in order: what selection and shift-click ranges count on.
export function visibleImportanceRows(panels: Panels, collapsed: Collapsed): Thread[] {
  return IMPORTANCE_LEVELS.flatMap(level => (collapsed[level] ? [] : panels[level].items));
}

export default function ImportancePanels({ panels, collapsed, onToggle, onMore, renderRow }: {
  panels: Panels;
  collapsed: Collapsed;
  onToggle: (level: ImportanceLevel) => void;
  onMore: (level: ImportanceLevel) => void;
  // index: the row's place in visibleImportanceRows
  renderRow: (t: Thread, index: number) => ReactNode;
}) {
  let offset = 0;
  return (
    <div data-testid="importance-panels">
      {IMPORTANCE_LEVELS.map(level => {
        const p = panels[level];
        const open = !collapsed[level];
        const first = offset;
        if (open) offset += p.items.length;
        const rest = p.total - p.items.length;
        return (
          <section key={level} data-testid={`importance-panel-${level}`} aria-label={IMPORTANCE_LABELS[level]}>
            <button type="button" onClick={() => onToggle(level)} aria-expanded={open}
              className="flex min-h-10 w-full items-center gap-1.5 border-b border-line bg-side px-3.5 text-left text-xs font-semibold text-ink-2 transition-colors hover:bg-soft focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark md:min-h-8">
              <Icon name="right" className={`h-3 w-3 text-ink-3 transition-transform ${open ? 'rotate-90' : ''}`} strokeWidth={2.5} />
              <span className="flex-1">{IMPORTANCE_LABELS[level]}</span>
              <span className="tabular-nums text-ink-3" data-testid={`importance-count-${level}`}>{p.loaded ? `${p.total} 件` : '…'}</span>
            </button>
            {open && (
              !p.loaded ? (
                <p className="border-b border-line px-3.5 py-3 text-xs text-ink-3" aria-busy="true">読み込み中…</p>
              ) : p.items.length === 0 ? (
                <p className="border-b border-line px-3.5 py-3 text-xs text-ink-3">ありません</p>
              ) : (
                <>
                  {p.items.map((t, i) => renderRow(t, first + i))}
                  {rest > 0 && (
                    p.items.length >= PANEL_MAX ? (
                      <p className="border-b border-line px-3.5 py-2.5 text-center text-xs text-ink-3">これより前のメールは「時系列」の表示で見られます</p>
                    ) : (
                      <button type="button" onClick={() => onMore(level)} disabled={p.loadingMore}
                        className="min-h-10 w-full border-b border-line px-3.5 text-center text-[0.8125rem] font-semibold text-mark transition-colors hover:bg-side focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark disabled:opacity-50">
                        {p.loadingMore ? '読み込み中…' : `さらに表示（残り ${rest} 件）`}
                      </button>
                    )
                  )}
                </>
              )
            )}
          </section>
        );
      })}
    </div>
  );
}
