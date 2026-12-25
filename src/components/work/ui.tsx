'use client';
import { useRef, type ReactNode } from 'react';
import { useFocusTrap, useModalLayer } from '@/components/Modal';
import Icon from '@/components/ui/Icon';
import Banner from '@/components/ui/Notice';

import { WORKER_TYPE_LABEL, type WorkerType } from '@/lib/work';
export type { WorkerType };
export const TYPE_LABEL = WORKER_TYPE_LABEL;

export const inp = 'input min-h-10 disabled:bg-side disabled:text-ink-3';
export const btn = 'btn-secondary min-h-10 md:min-h-9';
export const btnPrimary = 'btn-primary min-h-10 md:min-h-9';
// Row actions (編集・取り下げ etc.): words that still give a 40px touch area on phones. Add text-alert for the ones that take something away.
export const textAction = 'inline-flex min-h-10 items-center rounded-md px-2.5 text-[0.8125rem] font-semibold hover:bg-soft focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:min-h-8';
// The footer of a dialog: always reachable at the bottom while the form scrolls.
export const modalFooter = 'modal-footer sticky bottom-0 z-10 -mx-4 mt-4 flex flex-wrap justify-end gap-2 border-t border-line bg-panel px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] md:rounded-b-2xl md:pb-3';

export const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;

// 450 -> "7:30"
export function fmtMin(m: number | null) {
  if (m === null || m === undefined) return '–';
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

const JST = 'Asia/Tokyo';
export const fmtTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('ja-JP', { timeZone: JST, hour: '2-digit', minute: '2-digit' }) : '–';

// ISO instant <-> "YYYY-MM-DDTHH:mm" in Japan time (for datetime-local inputs)
export const toJstInput = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString().slice(0, 16) : '');
export const fromJstInput = (v: string) => (v ? new Date(`${v}:00+09:00`).toISOString() : null);

export const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
export function dateLabel(ymd: string) {
  const d = new Date(`${ymd}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WEEK[d.getUTCDay()]}）`;
}

export function currentMonth() {
  const d = new Date(Date.now() + 9 * 3600_000);
  return d.toISOString().slice(0, 7);
}
export function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const STEP = 'grid h-10 w-10 place-items-center rounded-lg text-ink-2 hover:bg-soft hover:text-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:h-8 md:w-8';
export function MonthNav({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  return (
    <div className="flex items-center gap-1">
      <div className="mr-1 text-[1.0625rem] font-bold tabular-nums text-ink">{month.slice(0, 4)}年{Number(month.slice(5))}月</div>
      <button type="button" onClick={() => onChange(shiftMonth(month, -1))} className={STEP} aria-label="前の月"><Icon name="left" className="h-4 w-4" strokeWidth={2} /></button>
      <button type="button" onClick={() => onChange(shiftMonth(month, 1))} className={STEP} aria-label="次の月"><Icon name="right" className="h-4 w-4" strokeWidth={2} /></button>
      <button type="button" onClick={() => onChange(currentMonth())} className="btn-secondary btn-sm ml-1 min-h-10 md:min-h-8">今月</button>
    </div>
  );
}

/** The figures at the top of a panel: side by side, without boxes, with one line under all of them. */
export function Stats({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`tab-fade grid auto-cols-fr grid-flow-col grid-rows-[auto_auto_auto] gap-x-4 border-b border-line pb-4 sm:flex sm:flex-wrap sm:gap-x-12 sm:gap-y-3 [&:has(+.rows)]:border-b-0 [&:has(+.rows)]:pb-1 ${className}`}>{children}</div>;
}

/** What stands in for the figures while a panel is loading: the same size, so nothing jumps when the real ones arrive. */
export function PanelSkeleton({ cols = 3 }: { cols?: 2 | 3 }) {
  return (
    <div data-testid="panel-skeleton" aria-busy="true" aria-label="読み込み中" className="grid animate-pulse auto-cols-fr grid-flow-col gap-x-4 border-b border-line pb-4 sm:flex sm:gap-x-12">
      {Array.from({ length: cols }, (_, i) => <div key={i} className="h-13 rounded-lg bg-soft sm:h-12 sm:w-32" />)}
    </div>
  );
}

export function Stat({ label, value, sub, masked, onReveal, revealLabel }: {
  label: string; value: string; sub?: string; masked?: boolean; onReveal?: () => void; revealLabel?: string;
}) {
  return (
    // phones: label, figure and note each keep to one row across all the figures, whatever wraps
    <div className="row-span-3 grid min-w-0 grid-rows-subgrid sm:flex sm:flex-wrap sm:items-baseline sm:gap-x-2">
      <div className="self-end text-xs leading-tight text-ink-3 sm:w-full sm:text-[0.8125rem]">{label}</div>
      <div className="mt-0.5 text-lg font-bold tabular-nums text-ink sm:text-2xl">
        {masked && onReveal
          ? <button type="button" onClick={onReveal} aria-label={revealLabel ?? `${label}の金額を表示`} className="rounded underline decoration-edge decoration-dotted underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark focus-visible:ring-offset-1">{value}</button>
          : value}
      </div>
      <div className="text-xs leading-tight text-ink-3">{sub}</div>
    </div>
  );
}

/** A failed load, with a way to try again. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Banner type="error" action={<button type="button" onClick={onRetry} className="inline-flex min-h-10 items-center rounded-md px-2 font-semibold underline underline-offset-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:min-h-0">再読み込み</button>}>{message}</Banner>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const panelRef = useRef<HTMLDivElement>(null);
  // Use the same dialog stack as the shared Modal: only the top dialog takes Escape, the page behind does not
  // scroll, and keyboard focus stays inside the dialog (and goes back where it was when it closes).
  useModalLayer(true, onClose);
  useFocusTrap(panelRef, true);
  return (
    <div className="fixed inset-0 z-70 m-0! flex items-end md:items-center justify-center bg-ink/40 p-0 md:p-4" onClick={onClose}>
      <div ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className="w-full md:max-w-xl max-h-[90dvh] overflow-y-auto overscroll-contain rounded-t-sheet md:rounded-2xl bg-panel px-4 pt-4 pb-0 shadow-xl focus:outline-hidden" onClick={e => e.stopPropagation()}>
        <div aria-hidden className="mx-auto mb-3 h-1 w-10 rounded-full bg-edge md:hidden" />
        <h3 className="mb-3 text-base font-bold text-ink">{title}</h3>
        {children}
      </div>
    </div>
  );
}

export function Notice({ msg }: { msg: { type: 'success' | 'error'; text: string } | null }) {
  if (!msg) return null;
  return <Banner type={msg.type}>{msg.text}</Banner>;
}

export async function api(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  return res;
}
