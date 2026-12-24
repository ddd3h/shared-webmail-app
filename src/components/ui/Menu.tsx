'use client';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import Icon from './Icon';
import type { IconName } from './icons';

// A button that opens a small panel under itself. It closes on a choice, a click outside and Escape.
// `keepOpen` on an element inside (data-keep-open) leaves the panel open, for a checkbox next to the choices.
export default function Menu({ button, label, title, className = '', align = 'left', width = 'min-w-48', testId, disabled, children }: {
  button: ReactNode;
  /** The accessible name, when the button shows only an icon */
  label?: string;
  title?: string;
  className?: string;
  align?: 'left' | 'right';
  width?: string;
  testId?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // the page may be kept, hidden, when the person goes to another one: do not come back to an open menu
  useLayoutEffect(() => () => setOpen(false), []);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); buttonRef.current?.focus(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div ref={ref} className="relative shrink-0">
      <button ref={buttonRef} type="button" aria-haspopup="true" aria-expanded={open} aria-label={label} title={title} disabled={disabled} data-testid={testId}
        onClick={() => setOpen(v => !v)} className={`focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark ${className}`}>
        {button}
      </button>
      {open && (
        <div onClick={e => { const el = e.target as HTMLElement; if (el.closest('button,a') && !el.closest('[data-keep-open]')) setOpen(false); }}
          className={`absolute top-full z-50 mt-1 max-h-[70vh] max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-xl border border-line bg-panel p-1.5 shadow-lg ${width} ${align === 'right' ? 'right-0' : 'left-0'}`}>
          {children}
        </div>
      )}
    </div>
  );
}

const TONE = { plain: 'text-ink-2 hover:bg-soft hover:text-ink', danger: 'text-alert hover:bg-alert-soft' };

/** One choice. `selected` draws a check mark: use it on every choice of a list where one is in effect. */
export function MenuItem({ icon, tone = 'plain', selected, onClick, disabled, title, testId, children }: {
  icon?: IconName; tone?: keyof typeof TONE; selected?: boolean; onClick: () => void; disabled?: boolean; title?: string; testId?: string; children: ReactNode;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title} data-testid={testId} aria-pressed={selected}
      className={`flex min-h-10 w-full items-center gap-2.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-left text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark disabled:opacity-50 md:min-h-8 ${TONE[tone]} ${selected ? 'font-semibold !text-ink' : ''}`}>
      {icon && <Icon name={icon} className="h-4 w-4" />}
      {selected !== undefined && (selected ? <Icon name="tick" className="h-4 w-4" strokeWidth={2.4} /> : <span aria-hidden className="w-4 shrink-0" />)}
      <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
    </button>
  );
}

export const MenuLabel = ({ children }: { children: ReactNode }) => <p className="px-2.5 pb-1 pt-1.5 text-xs font-semibold text-ink-3">{children}</p>;
export const MenuLine = () => <div className="mx-1 my-1.5 border-t border-line" />;
