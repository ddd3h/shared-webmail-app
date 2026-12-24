'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import UserAvatar from '@/components/UserAvatar';
import { APP_VERSION } from '@/lib/app-version';
import Icon from '@/components/ui/Icon';
import { PROFILE_ITEM, iconPath, isActivePath } from './items';
import { logout } from './useNavUser';

const ROW = 'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark';

// The person's own name at the bottom of the side menu. It opens upwards: profile, logout, version.
// Closes on a click outside, Escape, a click on an entry, and navigation.
export default function AccountMenu({ name }: { name: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  const active = isActivePath(pathname, PROFILE_ITEM.href);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); triggerRef.current?.focus(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      {/* the panel comes after the button in the page, so Tab goes from the button into it */}
      <button ref={triggerRef} type="button" aria-haspopup="true" aria-expanded={open} aria-label="アカウントメニュー" title={name || undefined} onClick={() => setOpen(o => !o)}
        className={`flex w-full items-center justify-center gap-2.5 rounded-md px-1.5 py-1.5 text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark lg:justify-start lg:px-2 ${
          open || active ? 'bg-soft font-semibold text-ink' : 'text-ink-2 hover:bg-soft hover:text-ink'}`}>
        <UserAvatar name={name} />
        <span className="hidden min-w-0 truncate lg:block">{name || '　'}</span>
      </button>
      {open && (
        <div onClick={e => { if ((e.target as HTMLElement).closest('a,button')) setOpen(false); }}
          className="absolute bottom-full left-0 z-10 mb-1.5 w-56 rounded-2xl border border-line bg-panel p-1.5 shadow-lg">
          {name && <p className="truncate px-2.5 pb-1.5 pt-1 text-xs text-ink-3">{name} さん</p>}
          <Link href={PROFILE_ITEM.href} aria-current={active ? 'page' : undefined} className={`${ROW} ${active ? 'bg-soft font-semibold text-ink' : 'text-ink-2 hover:bg-soft hover:text-ink'}`}>
            <Icon d={PROFILE_ITEM.icon} className="h-4.5 w-4.5" />{PROFILE_ITEM.label}
          </Link>
          <div className="my-1.5 border-t border-line" />
          <button type="button" onClick={logout} className={`${ROW} text-alert hover:bg-alert-soft`}>
            <Icon d={iconPath('logout')} className="h-4.5 w-4.5" />ログアウト
          </button>
          {APP_VERSION && <p className="px-2.5 pb-0.5 pt-1.5 text-[11px] text-ink-3">v{APP_VERSION}</p>}
        </div>
      )}
    </div>
  );
}
