'use client';
import FilterPills, { type Filter } from '@/components/ui/FilterPills';
import Fab from './Fab';

// The row above a list: status filters, and the button that makes a new one. On a phone the button becomes the round "＋" above the bottom bar.
export type { Filter };

export default function FilterBar({ filters, value, onChange, action }: {
  filters: Filter[]; value: string; onChange: (k: string) => void; action?: { label: string; onClick: () => void; className?: string };
}) {
  return (
    <>
      <div className="flex items-center gap-2">
        <FilterPills filters={filters} value={value} onChange={onChange} className="flex-1" />
        {action && <button type="button" className={`hidden md:inline-flex ${action.className ?? 'btn-primary min-h-9'}`} onClick={action.onClick}>{action.label}</button>}
      </div>
      {action && <Fab label={action.label.replace(/^＋\s*/, '')} onClick={action.onClick} />}
    </>
  );
}
