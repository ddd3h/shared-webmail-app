import type { ReactNode } from 'react';

// 経費・出張・振込 are all the same kind of list: what, when, how far along, how much.
// Wide screens: a table, one line each. Phones: the name and the amount, and under them the rest.
const COLS = 'md:grid-cols-[10.5rem_minmax(0,1fr)_11rem_8.5rem_7.5rem] md:gap-x-4';

export function ApplicationHead({ date = '日付', title = '内容', meta = '区分', amount = '金額', inset = false }: { date?: string; title?: string; meta?: string; amount?: string; inset?: boolean }) {
  return (
    <div aria-hidden className={`hidden px-2 pb-1.5 text-xs font-semibold text-ink-3 md:grid ${COLS} ${inset ? 'md:pl-12' : ''}`}>
      <span>{date}</span><span>{title}</span><span>{meta}</span><span>状態</span><span className="text-right">{amount}</span>
    </div>
  );
}

export function ApplicationLine({ date, title, meta, status, amount }: { date: ReactNode; title: ReactNode; meta?: ReactNode; status: ReactNode; amount: ReactNode }) {
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 ${COLS}`}>
      <div className="min-w-0 text-sm font-semibold text-ink wrap-break-word md:order-2">{title}</div>
      <div className="text-right text-[0.9375rem] font-semibold tabular-nums whitespace-nowrap text-ink md:order-5 md:text-sm">{amount}</div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.8125rem] text-ink-3 md:contents">
        <div className="md:order-1 md:text-ink-2">{date}</div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 md:order-3 md:text-[0.8125rem] md:text-ink-2">{meta}</div>
      </div>
      <div className="justify-self-end md:order-4 md:justify-self-start">{status}</div>
    </div>
  );
}

/** One item: a line that opens (and closes) what is under it. `lead` is a control before the line, a checkbox for example. */
export function ApplicationItem({ line, open, onToggle, lead, children }: { line: ReactNode; open: boolean; onToggle: () => void; lead?: ReactNode; children?: ReactNode }) {
  return (
    <li data-testid="application" className={open ? 'bg-side' : ''}>
      <div className="flex items-center">
        {lead && <div className="pl-2">{lead}</div>}
        <button type="button" aria-expanded={open} onClick={onToggle} className="min-w-0 flex-1 px-4 py-3 text-left transition-colors hover:bg-side focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark sm:px-2">{line}</button>
      </div>
      {children && <div className="space-y-3 px-4 pb-4 pt-1 sm:px-2 md:pl-[12rem]">{children}</div>}
    </li>
  );
}
