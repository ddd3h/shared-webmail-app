'use client';
import { useRef, type ReactNode } from 'react';
import { useFocusTrap, useModalLayer } from '@/components/Modal';

import { WORKER_TYPE_LABEL, type WorkerType } from '@/lib/work';
export type { WorkerType };
export const TYPE_LABEL = WORKER_TYPE_LABEL;

export const inp = 'w-full min-h-10 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-50 disabled:text-gray-500';
const btnBase = 'min-h-10 rounded-lg px-3 py-2 text-center text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 disabled:opacity-50';
export const btn = `${btnBase} border border-gray-300 bg-white text-gray-700 hover:bg-gray-50`;
export const btnPrimary = `${btnBase} bg-blue-600 px-4 font-medium text-white hover:bg-blue-700`;
// Row actions (編集・取り下げ etc.): text links that still give a 40px touch area on phones.
export const textAction = 'inline-flex min-h-10 items-center rounded-lg px-2.5 text-xs font-medium hover:bg-gray-50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500';
// The footer of a dialog: always reachable at the bottom while the form scrolls.
export const modalFooter = 'sticky bottom-0 z-10 -mx-4 mt-4 flex flex-wrap justify-end gap-2 border-t border-gray-100 bg-white px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] md:rounded-b-2xl md:pb-3';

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

export function MonthNav({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  return (
    <div className="flex items-center gap-2">
      <button type="button" onClick={() => onChange(shiftMonth(month, -1))} className={`${btn} min-h-10 min-w-10 px-0 text-base leading-none`} aria-label="前の月">‹</button>
      <div className="text-base font-semibold text-gray-900 min-w-28 text-center tabular-nums">{month.slice(0, 4)}年{Number(month.slice(5))}月</div>
      <button type="button" onClick={() => onChange(shiftMonth(month, 1))} className={`${btn} min-h-10 min-w-10 px-0 text-base leading-none`} aria-label="次の月">›</button>
      <button type="button" onClick={() => onChange(currentMonth())} className={`${btn} ml-1 px-3`}>今月</button>
    </div>
  );
}

/** What stands in for the figures while a panel is loading: the same size, so nothing jumps when the real ones arrive. */
export function PanelSkeleton({ cols = 3 }: { cols?: 2 | 3 }) {
  return (
    <div data-testid="panel-skeleton" aria-busy="true" aria-label="読み込み中" className={`grid ${cols === 2 ? 'grid-cols-2 max-w-md' : 'grid-cols-3'} gap-2 sm:gap-3 animate-pulse`}>
      {Array.from({ length: cols }, (_, i) => <div key={i} className="h-[58px] rounded-xl border border-gray-200 bg-gray-100 sm:h-[74px]" />)}
    </div>
  );
}

export function Stat({ label, value, sub, masked, onReveal, revealLabel }: {
  label: string; value: string; sub?: string; masked?: boolean; onReveal?: () => void; revealLabel?: string;
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-2.5 sm:p-3">
      {/* reserve two lines on phones so the figures line up when a label wraps */}
      <div className="min-h-7 sm:min-h-0 text-[11px] sm:text-xs text-gray-500 leading-tight">{label}</div>
      <div className="text-base sm:text-xl font-bold text-gray-900 mt-0.5 tabular-nums">
        {masked && onReveal
          ? <button type="button" onClick={onReveal} aria-label={revealLabel ?? `${label}の金額を表示`} className="rounded underline decoration-gray-300 decoration-dotted underline-offset-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1">{value}</button>
          : value}
      </div>
      {sub && <div className="hidden sm:block text-[11px] text-gray-500 mt-0.5">{sub}</div>}
    </div>
  );
}

/** A failed load, with a way to try again. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
      <span>{message}</span>
      <button type="button" onClick={onRetry} className="inline-flex min-h-10 items-center rounded-md px-2 text-sm font-medium underline underline-offset-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1">再読み込み</button>
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const panelRef = useRef<HTMLDivElement>(null);
  // Use the same dialog stack as the shared Modal: only the top dialog takes Escape, the page behind does not
  // scroll, and keyboard focus stays inside the dialog (and goes back where it was when it closes).
  useModalLayer(true, onClose);
  useFocusTrap(panelRef, true);
  return (
    <div className="fixed inset-0 z-70 flex items-end md:items-center justify-center bg-black/40 p-0 md:p-4" onClick={onClose}>
      <div ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className="w-full md:max-w-xl max-h-[90vh] overflow-y-auto overscroll-contain rounded-t-2xl md:rounded-2xl bg-white px-4 pt-4 pb-0 shadow-xl focus:outline-hidden" onClick={e => e.stopPropagation()}>
        <div aria-hidden className="mx-auto mb-3 h-1 w-10 rounded-full bg-gray-300 md:hidden" />
        <h3 className="text-base font-semibold text-gray-900 mb-3">{title}</h3>
        {children}
      </div>
    </div>
  );
}

export function Notice({ msg }: { msg: { type: 'success' | 'error'; text: string } | null }) {
  if (!msg) return null;
  return <div role={msg.type === 'error' ? 'alert' : 'status'} className={`text-sm rounded-lg px-3 py-2 ${msg.type === 'success' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'}`}>{msg.text}</div>;
}

export async function api(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  return res;
}
