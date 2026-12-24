import { Suspense } from 'react';
import type { ReactNode } from 'react';
import AdminTabs from '@/components/admin/AdminTabs';

// 管理: one place, with a list of screens on the left (rows above the content when there is no room beside it; they wrap, so that every name is in sight on a phone) (システム設定 / ユーザー / メールアカウント / 迷惑メール / セキュリティ / 運用ログ).
// Only system administrators get in (proxy.ts sends everybody else back to the top page; every /api/admin route checks too).
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="gap-x-10 space-y-5 xl:grid xl:grid-cols-[10rem_minmax(0,1fr)] xl:items-start xl:space-y-0">
      <div className="xl:sticky xl:top-6">
        <p className="mb-1 text-[0.8125rem] text-ink-3 xl:mb-2 xl:px-2.5">管理<span className="xl:hidden">（システム管理者専用）</span></p>
        <Suspense fallback={<div aria-hidden className="h-10 border-b border-line xl:border-b-0" />}><AdminTabs /></Suspense>
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
