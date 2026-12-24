'use client';
import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { FEATURE_IDS, FEATURE_LABEL, type FeatureId } from '@/lib/features';
import Icon from '@/components/ui/Icon';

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
    <div className="max-w-lg py-2">
        <Icon name="shield" className="mb-3 h-7 w-7 text-ink-3" />
        <h1 className="text-xl font-bold text-ink">この機能は利用できません</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-2">
          {names.length > 0
            ? <>「{names.join(' / ')}」は、このアカウントでは利用できない設定になっています。</>
            : 'この画面は、このアカウントでは利用できない設定になっています。'}
        </p>
        <p className="mt-3 text-[0.8125rem] leading-relaxed text-ink-3">
          メール・連絡帳・通知・プロフィールは、どのアカウントでも利用できます。
        </p>
        <p className="mt-1 text-[0.8125rem] leading-relaxed text-ink-3">
          使いたい場合は、システム管理者にアカウントの機能設定を変更してもらってください。
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Link href="/threads" className="btn btn-primary max-md:min-h-10">メールを開く</Link>
          {isAdmin && <Link href="/admin/users" className="btn btn-secondary max-md:min-h-10">ユーザーの機能設定を開く</Link>}
        </div>
    </div>
  );
}

export default function NoAccessPage() {
  return (
    <Suspense fallback={<div className="h-56 max-w-lg animate-pulse rounded-lg bg-soft" />}>
      <NoAccessContent />
    </Suspense>
  );
}
