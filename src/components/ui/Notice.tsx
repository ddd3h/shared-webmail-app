import type { ReactNode } from 'react';
import Icon from './Icon';

const TONE = {
  success: { box: 'bg-ok-soft text-ok-strong', icon: 'check' },
  error: { box: 'bg-alert-soft text-alert-strong', icon: 'warning' },
  warning: { box: 'bg-wait-soft text-wait-strong', icon: 'warning' },
  info: { box: 'bg-soft text-ink-2', icon: 'bell' },
} as const;

// One line that says how something went. `action` is a button or a link at its right end.
export default function Notice({ type, children, action, className = '' }: { type: keyof typeof TONE; children: ReactNode; action?: ReactNode; className?: string }) {
  const tone = TONE[type];
  return (
    <div role={type === 'error' ? 'alert' : 'status'} className={`flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg px-3 py-2 text-sm ${tone.box} ${className}`}>
      <Icon name={tone.icon} className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 wrap-break-word">{children}</span>
      {action}
    </div>
  );
}
