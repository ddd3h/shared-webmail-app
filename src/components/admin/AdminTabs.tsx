'use client';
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
  return (
    <nav aria-label="管理メニュー" className="border-b border-gray-200">
      <ul className="flex flex-wrap gap-x-1">
        {ADMIN_TABS.map(t => {
          const active = pathname === t.href || pathname.startsWith(`${t.href}/`);
          return (
            <li key={t.href} className="shrink-0">
              <Link
                href={t.href} aria-current={active ? 'page' : undefined}
                className={`flex min-h-10 items-center whitespace-nowrap border-b-2 px-2.5 py-2.5 text-sm font-medium transition-colors -mb-px focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 sm:px-3 ${active ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-600 hover:text-gray-900'}`}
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
