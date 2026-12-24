'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useFocusTrap } from '@/components/Modal';
import Icon from '@/components/ui/Icon';
import { ADMIN_ITEM, NOTIFICATIONS_ITEM, ORG_GROUP_LABEL, PROFILE_ITEM, SCHEDULED_ITEM, TODO_ITEM, WORK_GROUP_LABEL, groupItems, iconPath, isActivePath, showsItem, type NavItem } from './items';
import { logout, type NavUser } from './useNavUser';
import CountBadge from './CountBadge';
import { useNotificationCount } from '@/hooks/useNotificationCount';
import { APP_VERSION } from '@/lib/app-version';

const SHEET_MS = 280;
const SWIPE_CLOSE_PX = 80;

// The bottom bar has only the three things used all day; everything else is in the sheet behind メニュー.
const BAR_ITEMS: NavItem[] = [
  { href: '/threads', label: 'メール', icon: iconPath('mail') },
  { href: '/calendar', label: 'カレンダー', icon: iconPath('calendar'), feature: 'calendar' },
  { href: '/contacts', label: '連絡先', icon: iconPath('people') },
];

function BarLink({ item, active }: { item: NavItem; active: boolean }) {
  return (
    <Link href={item.href} aria-current={active ? 'page' : undefined} className={`flex-1 flex flex-col items-center justify-center gap-0.5 pb-1.5 pt-2.5 text-[11px] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark ${active ? 'font-bold text-ink' : 'font-medium text-ink-3'}`}>
      <Icon d={item.icon} className="h-6 w-6" strokeWidth={active ? 2.2 : 1.6} />
      {item.label}
    </Link>
  );
}

function SheetLink({ item, active, badge = 0 }: { item: NavItem; active: boolean; badge?: number }) {
  return (
    <Link href={item.href} aria-current={active ? 'page' : undefined} className={`flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 py-2 text-[0.9375rem] transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark ${active ? 'bg-soft font-semibold text-ink' : 'text-ink-2 active:bg-soft'}`}>
      <Icon d={item.icon} />
      {item.label}
      <CountBadge count={badge} className="ml-auto" />
    </Link>
  );
}

const SectionTitle = ({ children }: { children: ReactNode }) => (
  <p className="px-2.5 pb-0.5 pt-3 text-xs font-semibold text-ink-3">{children}</p>
);

// Slides up from the bottom; drag down to dismiss.
function useSheet(pathname: string) {
  const [mounted, setMounted] = useState(false);
  const [shown, setShown] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const startY = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function open() {
    if (timer.current) clearTimeout(timer.current);
    setMounted(true);
    requestAnimationFrame(() => requestAnimationFrame(() => setShown(true))); // paint once before animating in
  }
  function close() {
    setShown(false);
    timer.current = setTimeout(() => setMounted(false), SHEET_MS);
  }
  useEffect(() => { if (mounted) close(); }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  // While the sheet is up: Escape closes it and the page underneath does not scroll.
  useEffect(() => {
    if (!mounted) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKey);
    };
  }, [mounted]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const touch = {
    onTouchStart: (e: React.TouchEvent) => { startY.current = e.touches[0].clientY; if (sheetRef.current) sheetRef.current.style.transition = 'none'; },
    onTouchMove: (e: React.TouchEvent) => { if (sheetRef.current) sheetRef.current.style.transform = `translateY(${Math.max(0, e.touches[0].clientY - startY.current)}px)`; },
    onTouchEnd: (e: React.TouchEvent) => {
      if (sheetRef.current) { sheetRef.current.style.transition = ''; sheetRef.current.style.transform = ''; }
      if (e.changedTouches[0].clientY - startY.current > SWIPE_CLOSE_PX) close();
    },
  };
  return { mounted, shown, open, close, sheetRef, touch };
}

export default function MobileNav({ user }: { user: NavUser }) {
  const pathname = usePathname();
  const unreadNotifications = useNotificationCount();
  const sheet = useSheet(pathname);
  useFocusTrap(sheet.sheetRef, sheet.mounted);
  const active = (href: string) => isActivePath(pathname, href);
  // 機能セット（docs/38）で使わないものは出さない。下部バーは残ったものだけで並べる（メール・連絡先は常にある）。
  const barItems = BAR_ITEMS.filter(i => showsItem(i, user.features));
  const inBar = barItems.some(i => active(i.href));
  const menuActive = sheet.mounted || !inBar; // when the current page lives inside the menu sheet, keep 「メニュー」 lit
  const { work: workItems, org: orgItems } = groupItems(user);
  const otherItems = [TODO_ITEM, NOTIFICATIONS_ITEM, SCHEDULED_ITEM, PROFILE_ITEM, ...(user.isAdmin ? [ADMIN_ITEM] : [])].filter(i => showsItem(i, user.features));

  return (
    <>
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-50 border-t border-line bg-panel" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 12px)' }}>
        <div className="flex">
          {barItems.map(i => <BarLink key={i.href} item={i} active={active(i.href)} />)}
          <button type="button" onClick={sheet.open} aria-haspopup="dialog" aria-expanded={sheet.mounted} aria-controls="mobile-menu-sheet" className={`flex-1 flex flex-col items-center justify-center gap-0.5 pb-1.5 pt-2.5 text-[11px] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark ${menuActive ? 'font-bold text-ink' : 'font-medium text-ink-3'}`}>
            <span className="relative">
              <Icon d={iconPath('menu')} className="h-6 w-6" strokeWidth={menuActive ? 2.2 : 1.6} />
              {unreadNotifications > 0 && <span aria-hidden className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-alert ring-2 ring-white" />}
            </span>
            メニュー
          </button>
        </div>
      </nav>

      {sheet.mounted && (
        <div className="md:hidden fixed inset-0 z-60 flex flex-col justify-end">
          <div className={`absolute inset-0 bg-black/40 transition-opacity duration-300 ${sheet.shown ? 'opacity-100' : 'opacity-0'}`} onClick={sheet.close} />
          <div
            ref={sheet.sheetRef} {...sheet.touch}
            id="mobile-menu-sheet" role="dialog" aria-modal="true" aria-label="メニュー" tabIndex={-1}
            className={`relative bg-panel rounded-t-sheet shadow-xl transition-transform duration-300 ease-out will-change-transform max-h-[85dvh] overflow-y-auto overscroll-contain focus:outline-hidden ${sheet.shown ? 'translate-y-0' : 'translate-y-full'}`}
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 1.25rem)' }}
          >
            <div className="flex justify-center pt-3 pb-2"><div className="w-10 h-1 rounded-full bg-edge" /></div>
            <div className="px-4 pb-2">
              <p className="px-2 pb-1 text-sm font-semibold text-ink">メニュー{user.name && <span className="ml-2 text-xs font-normal text-ink-3">{user.name} さん</span>}</p>
              {workItems.length > 0 && (
                <>
                  <SectionTitle>{WORK_GROUP_LABEL}</SectionTitle>
                  <nav className="grid grid-cols-2 gap-x-2">{workItems.map(i => <SheetLink key={i.href} item={i} active={active(i.href)} />)}</nav>
                </>
              )}
              {orgItems.length > 0 && (
                <>
                  <SectionTitle>{ORG_GROUP_LABEL}</SectionTitle>
                  <nav className="grid grid-cols-2 gap-x-2">{orgItems.map(i => <SheetLink key={i.href} item={i} active={active(i.href)} />)}</nav>
                </>
              )}
              <SectionTitle>その他</SectionTitle>
              <nav className="grid grid-cols-2 gap-x-2">{otherItems.map(i => <SheetLink key={i.href} item={i} active={active(i.href)} badge={i.href === NOTIFICATIONS_ITEM.href ? unreadNotifications : 0} />)}</nav>
              <div className="border-t border-line mt-2 pt-2">
                <button onClick={logout} className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[0.9375rem] text-alert active:bg-alert-soft focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark transition-colors">
                  <Icon d={iconPath('logout')} />ログアウト
                </button>
                {APP_VERSION && <p className="px-3 pt-2 pb-1 text-center text-[11px] text-ink-3">v{APP_VERSION}</p>}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
