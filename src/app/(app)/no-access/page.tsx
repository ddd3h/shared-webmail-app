'use client';
import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { FEATURE_IDS, FEATURE_LABEL, type FeatureId } from '@/lib/features';

// 機能セット（docs/38）で使わない設定になっている画面を開こうとしたときの着地先。proxy.ts がここへ送る。
// メール・連絡帳・通知・プロフィールはどの設定でも使える。
function NoAccessContent() {
  const sp = useSearchParams();
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => {
    fetch('/api/work/me').then(r => (r.ok ? r.json() : null)).then(d => { if (d?.role === 'admin') setIsAdmin(true); }).catch(() => {});
  }, []);

  const names = (sp.get('feature') ?? '')
    .split(',')
    .filter((f): f is FeatureId => (FEATURE_IDS as readonly string[]).includes(f))
    .map(f => FEATURE_LABEL[f]);

  return (
    <div className="mx-auto max-w-lg py-6">
      <div className="card rounded-2xl p-6 text-center sm:p-8">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-gray-100 text-gray-500 ring-8 ring-gray-50" aria-hidden>
          <svg className="h-7 w-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
        </div>
        <h1 className="text-xl font-bold text-gray-900">この機能は利用できません</h1>
        <p className="mt-2 text-sm leading-relaxed text-gray-600">
          {names.length > 0
            ? <>「{names.join(' / ')}」は、このアカウントでは利用できない設定になっています。</>
            : 'この画面は、このアカウントでは利用できない設定になっています。'}
        </p>
        <p className="mt-2 text-xs leading-relaxed text-gray-500">
          メール・連絡帳・通知・プロフィールは、どのアカウントでも利用できます。
        </p>
        <p className="mt-1 text-xs leading-relaxed text-gray-500">
          使いたい場合は、システム管理者にアカウントの機能設定を変更してもらってください。
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Link href="/threads" className="btn btn-primary max-md:min-h-10">メールを開く</Link>
          {isAdmin && <Link href="/admin/users" className="btn btn-secondary max-md:min-h-10">ユーザーの機能設定を開く</Link>}
        </div>
      </div>
    </div>
  );
}

export default function NoAccessPage() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-lg py-6"><div className="card h-56 animate-pulse rounded-2xl bg-gray-100" /></div>}>
      <NoAccessContent />
    </Suspense>
  );
}
