'use client';

export type Tab<K extends string = string> = { k: K; l: string };

// The parts of one screen (自分の申請 / 承認・返金 ...). One row with a line under it; on phones it scrolls sideways without a scrollbar.
export default function Tabs<K extends string>({ tabs, value, onChange, label }: { tabs: Tab<K>[]; value: K; onChange: (k: K) => void; label?: string }) {
  return (
    <div role="group" aria-label={label} className="-mx-4 flex gap-5 overflow-x-auto whitespace-nowrap border-b border-line px-4 scrollbar-none sm:mx-0 sm:px-0">
      {tabs.map(t => (
        <button key={t.k} type="button" onClick={() => onChange(t.k)} aria-current={value === t.k ? 'page' : undefined}
          className={`-mb-px min-h-10 shrink-0 border-b-2 px-0.5 text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark ${
            value === t.k ? 'border-ink font-semibold text-ink' : 'border-transparent text-ink-2 hover:text-ink'}`}>
          {t.l}
        </button>
      ))}
    </div>
  );
}
