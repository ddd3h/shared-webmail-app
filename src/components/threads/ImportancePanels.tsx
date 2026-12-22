'use client';
// 重要度モード of the mail list: three panels, 最重要 on top, then 重要, then その他 (docs/37_mail_importance.md).
// Each panel is its own request (GET /api/threads?importance=...&limit=...); the page owns the data, because selecting
// rows (shift-click ranges, the bulk bar) works on one list: the rows of the open panels, top to bottom.
import type { ReactNode } from 'react';
import { IMPORTANCE_LABELS, IMPORTANCE_LEVELS, type ImportanceLevel } from '@/lib/importance';
import type { Thread } from '@/components/threads/ThreadRow';

export const PANEL_STEP = 20;
// the API gives at most this many rows at once; older mail of a long panel is in the date-ordered list
export const PANEL_MAX = 200;

export type PanelData = { items: Thread[]; total: number; loaded: boolean; loadingMore: boolean };
export type Panels = Record<ImportanceLevel, PanelData>;
export type Collapsed = Record<ImportanceLevel, boolean>;

export const DEFAULT_COLLAPSED: Collapsed = { high: false, normal: false, low: true };

const DOT: Record<ImportanceLevel, string> = {
  high: 'bg-rose-500',
  normal: 'bg-blue-500',
  low: 'bg-gray-400',
};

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
          <section key={level} data-testid={`importance-panel-${level}`} aria-label={IMPORTANCE_LABELS[level]} className="border-b border-gray-200 last:border-b-0">
            <button
              type="button"
              onClick={() => onToggle(level)}
              aria-expanded={open}
              className="flex w-full items-center gap-2 bg-gray-50 px-4 py-2.5 sm:py-2 text-left hover:bg-gray-100 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
            >
              <svg className={`w-3.5 h-3.5 shrink-0 text-gray-500 transition-transform ${open ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
              </svg>
              <span className={`w-2.5 h-2.5 shrink-0 rounded-full ${DOT[level]}`} aria-hidden />
              <span className="text-sm font-semibold text-gray-800">{IMPORTANCE_LABELS[level]}</span>
              <span className="rounded-sm bg-gray-100 px-1.5 py-0.5 text-xs tabular-nums text-gray-600" data-testid={`importance-count-${level}`}>{p.loaded ? `${p.total} 件` : '…'}</span>
            </button>
            {open && (
              !p.loaded ? (
                <p className="px-4 py-3 text-xs text-gray-500" aria-busy="true">読み込み中…</p>
              ) : p.items.length === 0 ? (
                <p className="px-4 py-3 text-xs text-gray-500">ありません</p>
              ) : (
                <div className="divide-y divide-gray-100 border-t border-gray-100">
                  {p.items.map((t, i) => renderRow(t, first + i))}
                  {rest > 0 && (
                    p.items.length >= PANEL_MAX ? (
                      <p className="px-4 py-2.5 text-center text-xs text-gray-500">これより前のメールは「時系列」の表示で見られます</p>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onMore(level)}
                        disabled={p.loadingMore}
                        className="w-full px-4 py-3 sm:py-2.5 text-center text-sm font-medium text-blue-600 hover:bg-blue-50/60 disabled:opacity-50 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                      >
                        {p.loadingMore ? '読み込み中…' : `さらに表示（残り ${rest} 件）`}
                      </button>
                    )
                  )}
                </div>
              )
            )}
          </section>
        );
      })}
    </div>
  );
}
