'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import useSWR from 'swr';
import { useNotificationCount } from '@/hooks/useNotificationCount';
import { UNREAD_KEY, unreadFetcher } from '@/lib/unread-client';
import AccountMenu from './AccountMenu';
import CountBadge from './CountBadge';
import Icon from '@/components/ui/Icon';
import { ADMIN_ITEM, MAIN_ITEMS, NOTIFICATIONS_ITEM, ORG_GROUP_LABEL, WORK_GROUP_LABEL, groupItems, isActivePath, showsItem, type NavItem } from './items';
import type { NavUser } from './useNavUser';

// One entry. Under 1024px only the icon is drawn; the name is then the tooltip and the accessible name.
function SideLink({ item, pathname, unread = 0, alerts = 0 }: { item: NavItem; pathname: string; unread?: number; alerts?: number }) {
  const active = isActivePath(pathname, item.href);
  return (
    <Link href={item.href} aria-label={item.label} title={item.hint ? `${item.label}（${item.hint}）` : item.label} aria-current={active ? 'page' : undefined}
      className={`relative flex items-center justify-center gap-2.5 rounded-md px-2.5 py-2 text-sm whitespace-nowrap transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark lg:justify-start lg:py-1.5 ${
        active ? 'bg-soft font-semibold text-ink' : 'text-ink-2 hover:bg-soft hover:text-ink'}`}>
      <Icon d={item.icon} className="h-4.5 w-4.5" strokeWidth={active ? 2 : 1.6} />
      <span className="hidden min-w-0 flex-1 truncate lg:block">{item.label}</span>
      {unread > 0 && <span data-testid="mail-unread" className="hidden text-xs font-semibold tabular-nums text-ink-3 lg:block">{unread > 999 ? '999+' : unread}</span>}
      <CountBadge count={alerts} className="absolute right-0 top-0 lg:static" />
    </Link>
  );
}

function Group({ label, items, pathname }: { label: string; items: NavItem[]; pathname: string }) {
  if (items.length === 0) return null;
  return (
    <div role="group" aria-label={label} className="mt-2 border-t border-line pt-2 lg:mt-3 lg:border-0 lg:pt-0">
      <p aria-hidden className="hidden px-2.5 pb-1 text-xs font-semibold text-ink-3 lg:block">{label}</p>
      {items.map(i => <SideLink key={i.href} item={i} pathname={pathname} />)}
    </div>
  );
}

// The menu of wide screens: every entry is in view, nothing to open first. Which entries exist depends on who is signed in
// and on the account's feature set (docs/38).
export default function Sidebar({ user }: { user: NavUser }) {
  const pathname = usePathname();
  const notifications = useNotificationCount();
  const { data: unread } = useSWR(UNREAD_KEY, unreadFetcher);
  const mail = (unread?.personal || 0) + (unread?.team || 0);
  const { work, org } = groupItems(user);

  return (
    <aside aria-label="メニュー" data-testid="sidebar" className="fixed inset-y-0 left-0 z-40 hidden w-14 flex-col border-r border-line bg-side md:flex lg:w-54">
      <div className="flex items-center justify-center gap-2.5 px-2 pb-2.5 pt-3.5 lg:justify-start lg:px-4">
        <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary text-xs font-bold text-white">M</span>
        <span className="hidden truncate text-sm font-bold text-ink lg:block">共有メール</span>
      </div>
      <nav aria-label="画面" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3 [scrollbar-width:thin]">
        {MAIN_ITEMS.filter(i => showsItem(i, user.features)).map(i => <SideLink key={i.href} item={i} pathname={pathname} unread={i.href === '/threads' ? mail : 0} />)}
        <Group label={WORK_GROUP_LABEL} items={work} pathname={pathname} />
        <Group label={ORG_GROUP_LABEL} items={org} pathname={pathname} />
      </nav>
      <div className="border-t border-line p-2">
        <SideLink item={NOTIFICATIONS_ITEM} pathname={pathname} alerts={notifications} />
        {user.isAdmin && <SideLink item={ADMIN_ITEM} pathname={pathname} />}
        <AccountMenu name={user.name} />
      </div>
    </aside>
  );
}
