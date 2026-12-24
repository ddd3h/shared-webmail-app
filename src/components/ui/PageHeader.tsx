import type { ReactNode } from 'react';

// The top of every screen: the name on the left, the main action on the right. `hint` is one short line, shown on wide screens only.
export default function PageHeader({ title, hint, actions, children }: { title: string; hint?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="min-w-0 flex-1">
        <h1 className="text-xl font-bold text-ink">{title}</h1>
        {hint && <p className="mt-0.5 hidden text-[0.8125rem] text-ink-3 md:block">{hint}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      {children}
    </div>
  );
}
