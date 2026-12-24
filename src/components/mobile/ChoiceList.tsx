'use client';
import type { ReactNode } from 'react';

// Big, thumb-sized rows for picking one thing out of a few (shown inside a sheet). The chosen row has a check.
export type Choice = { value: string; label: ReactNode; hint?: string };

export default function ChoiceList({ choices, value, onPick }: { choices: Choice[]; value?: string; onPick: (value: string) => void }) {
  return (
    <ul className="-mx-1 divide-y divide-line" role="listbox">
      {choices.map(c => (
        <li key={c.value} role="option" aria-selected={c.value === value}>
          <button onClick={() => onPick(c.value)} className="flex w-full items-center gap-3 rounded-lg px-3 py-3.5 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark active:bg-soft">
            <span className="min-w-0 flex-1">
              <span className="block text-base text-ink">{c.label}</span>
              {c.hint && <span className="block text-xs text-ink-3">{c.hint}</span>}
            </span>
            {c.value === value && <span aria-hidden className="text-mark">✓</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}
