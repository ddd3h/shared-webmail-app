'use client';
import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

// The screens of the 管理 area. Everything here is for system administrators only (the proxy and every API check it).
export const ADMIN_TABS = [
  { href: '/admin/settings', label: 'システム設定' },
  { href: '/admin/users', label: 'ユーザー' },
  { href: '/admin/mailboxes', label: 'メールアカウント' },
  { href: '/admin/spam', label: '迷惑メール' },
  { href: '/admin/security', label: 'セキュリティ' },
  { href: '/admin/operations', label: '運用ログ' },
] as const;

export default function AdminTabs() {
  const pathname = usePathname();
  const listRef = useRef<HTMLUListElement>(null);
  // on a phone the row is wider than the screen: bring the open screen's name into view
  useEffect(() => {
    const list = listRef.current;
    const current = list?.querySelector<HTMLElement>('[aria-current="page"]');
    if (list && current) list.scrollLeft = current.offsetLeft - (list.clientWidth - current.offsetWidth) / 2;
  }, [pathname]);
  return (
    <nav aria-label="管理メニュー">
      <ul ref={listRef} className="relative -mx-4 flex gap-5 overflow-x-auto border-b border-line px-4 scrollbar-none sm:mx-0 sm:px-0 xl:flex-col xl:gap-0.5 xl:border-b-0">
        {ADMIN_TABS.map(t => {
          const active = pathname === t.href || pathname.startsWith(`${t.href}/`);
          return (
            <li key={t.href} className="shrink-0">
              <Link
                href={t.href} aria-current={active ? 'page' : undefined}
                className={`-mb-px flex min-h-10 items-center whitespace-nowrap border-b-2 px-0.5 text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark xl:mb-0 xl:min-h-9 xl:rounded-md xl:border-b-0 xl:px-2.5 ${active ? 'border-ink font-semibold text-ink xl:bg-soft' : 'border-transparent text-ink-2 hover:text-ink xl:hover:bg-side'}`}
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
