'use client';
import { useEffect, useId, useState, type ReactNode } from 'react';
import Icon from '@/components/ui/Icon';

// One section of a settings page. Sections follow each other between lines, without boxes. On a phone the body is folded away
// (tap the title row to open it); on a wide screen it is always open.
// The body stays in the page while folded, so a form inside keeps what was typed. `badge` is a short note shown
// next to the title while folded ("3件", "未設定"), so the closed row still tells something.
// `action` is a small control at the right end of the title row (a link, say); it stays visible while the body is folded.
export default function FoldCard({ id: anchor, title, label, badge, action, defaultOpen = false, bodyClass = 'space-y-2', children }: {
  id?: string; title: ReactNode; label?: string; badge?: ReactNode; action?: ReactNode; defaultOpen?: boolean; bodyClass?: string; children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  const titleId = `${id}-title`;
  // a link such as /profile#bank opens this card (on a phone) and scrolls to it (also when the hash changes on the same page)
  useEffect(() => {
    const openFromHash = () => {
      if (anchor && window.location.hash === `#${anchor}`) {
        setOpen(true);
        requestAnimationFrame(() => document.getElementById(anchor)?.scrollIntoView({ block: 'start' }));
      }
    };
    openFromHash();
    window.addEventListener('hashchange', openFromHash);
    return () => window.removeEventListener('hashchange', openFromHash);
  }, [anchor]);
  return (
    <section id={anchor} aria-label={label} aria-labelledby={label ? undefined : titleId} className="relative scroll-mt-4 border-line max-md:-mx-4 max-md:border-b md:border-t md:py-6 md:first-of-type:border-t-0 md:first-of-type:pt-0">
      <h2 className="text-base font-bold text-ink md:mb-3">
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(v => !v)}
          className="flex w-full items-center gap-2 px-4 py-3.5 text-left focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark active:bg-side md:cursor-default md:rounded-md md:p-0 md:active:bg-transparent">
          <span id={titleId} className={`min-w-0 flex-1 ${action ? 'pr-12 md:pr-10' : ''}`}>{title}</span>
          {badge && <span className="shrink-0 text-[0.8125rem] font-normal text-ink-3 md:hidden">{badge}</span>}
          <Icon name="down" className={`h-4 w-4 text-ink-3 transition-transform md:hidden ${open ? 'rotate-180' : ''}`} strokeWidth={2} />
        </button>
      </h2>
      {action && <div className="absolute right-12 top-3.5 md:right-0 md:top-6 md:[section:first-of-type>&]:top-0">{action}</div>}
      <div id={id} className={`${open ? 'block' : 'hidden'} px-4 pb-5 md:block md:p-0 ${bodyClass}`}>{children}</div>
    </section>
  );
}
