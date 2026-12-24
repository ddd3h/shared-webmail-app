'use client';
import type { ReactNode } from 'react';

// Two to four ways to look at the same thing (日 / 週 / 月). The chosen one is the raised one.
export default function Segmented<K extends string>({ options, value, onChange, label, className = '' }: {
  options: { k: K; l: ReactNode; testId?: string }[]; value: K; onChange: (k: K) => void; label?: string; className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={`inline-flex rounded-lg bg-soft p-0.5 ${className}`}>
      {options.map(o => (
        <button key={o.k} type="button" onClick={() => onChange(o.k)} aria-pressed={value === o.k} data-testid={o.testId}
          className={`inline-flex min-h-10 min-w-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:min-h-7.5 ${
            value === o.k ? 'bg-panel font-semibold text-ink shadow-[0_1px_2px_rgb(23_27_34/0.14)]' : 'text-ink-2 hover:text-ink'}`}>
          {o.l}
        </button>
      ))}
    </div>
  );
}
