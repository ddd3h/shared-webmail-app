import type { ReactNode } from 'react';
import Icon from './Icon';
import type { IconName } from './icons';

// What a list shows when there is nothing in it: what would be here, and how to add the first one.
export default function Empty({ icon, title, hint, children }: { icon: IconName; title: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-4 py-14 text-center">
      <Icon name={icon} className="mb-3 h-7 w-7 text-edge" strokeWidth={1.5} />
      <p className="text-sm text-ink-2">{title}</p>
      {hint && <p className="mt-1 text-[0.8125rem] text-ink-3">{hint}</p>}
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}
