'use client';

// Narrows the list below by one thing (all / waiting / done ...). One row; on phones it is swiped sideways instead of folding into a second line.
export type Filter<K extends string = string> = { k: K; l: string };

export default function FilterPills<K extends string>({ filters, value, onChange, label = '絞り込み', className = '' }: {
  filters: readonly Filter<K>[]; value: K; onChange: (k: K) => void; label?: string; className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={`-mx-4 flex min-w-0 items-center gap-1 overflow-x-auto px-3 scrollbar-none sm:-mx-1 sm:flex-wrap sm:overflow-visible sm:px-0 ${className}`}>
      {filters.map(f => (
        <button key={f.k} type="button" onClick={() => onChange(f.k)} aria-pressed={value === f.k}
          className={`min-h-10 shrink-0 rounded-md px-2.5 text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark md:min-h-7.5 ${
            value === f.k ? 'bg-soft font-semibold text-ink' : 'text-ink-2 hover:bg-side hover:text-ink'}`}>
          {f.l}
        </button>
      ))}
    </div>
  );
}
