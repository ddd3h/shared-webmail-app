'use client';
import { Suspense, useState, useEffect } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import useSWR from 'swr';
import Link from 'next/link';
import OutsideShell from '@/components/OutsideShell';
import Icon from '@/components/ui/Icon';

const fetcher = (url: string) => fetch(url).then(r => r.json());

type AffectedMailbox = {
  name: string;
  email: string;
  count: number;
};

function ApproveActionForm() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const id = searchParams.get('id');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ success: boolean; message: string } | null>(null);
  const [timeLeft, setTimeLeft] = useState<string | null>(null);
  const [isExpired, setIsExpired] = useState(false);

  const { data: request, error } = useSWR(id ? `/api/admin/approve-action?id=${id}` : null, fetcher);

  useEffect(() => {
    if (error) {
      router.replace('/invalid-link?reason=invalid');
      return;
    }
    if (request && request.error) {
      router.replace('/invalid-link?reason=used');
      return;
    }
  }, [request, error, router]);

  useEffect(() => {
    if (!request?.expires_at || result) return;

    const timer = setInterval(() => {
      const now = new Date().getTime();
      const end = new Date(request.expires_at).getTime();
      const diff = end - now;

      if (diff <= 0) {
        clearInterval(timer);
        setTimeLeft('0:00');
        setIsExpired(true);
        router.replace('/invalid-link?reason=expired');
      } else {
        const mins = Math.floor(diff / 60000);
        const secs = Math.floor((diff % 60000) / 1000);
        setTimeLeft(`${mins}:${secs.toString().padStart(2, '0')}`);
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [request?.expires_at, result, router]);

  async function handleApprove() {
    if (!id || isExpired) return;
    setLoading(true);
    try {
      const res = await fetch('/api/admin/approve-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
      });
      const data = await res.json();
      if (res.ok) {
        setResult({ success: true, message: `${data.requesterName} さんによる削除リクエストを承認しました。` });
      } else {
        if (data.error === 'expired') {
          router.replace('/invalid-link?reason=expired');
        } else {
          setResult({ success: false, message: '承認に失敗しました。' });
        }
      }
    } catch (e) {
      setResult({ success: false, message: '通信エラーが発生しました。' });
    } finally {
      setLoading(false);
    }
  }

  if (!id) return null;
  if (!request && !result) return <div role="status" className="text-sm text-ink-3">リクエストを確認中…</div>;

  if (result) {
    return (
      <div className="tab-fade">
        <Icon name={result.success ? 'check' : 'warning'} className={`mb-3 h-7 w-7 ${result.success ? 'text-ok' : 'text-alert'}`} />
        <h1 className="text-xl font-bold text-ink">{result.success ? '承認完了' : 'エラー'}</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-2">{result.message}</p>
        <button onClick={() => window.close()} className="btn btn-secondary mt-6 min-h-11 w-full">画面を閉じる</button>
      </div>
    );
  }

  return (
    <div className="tab-fade">
      <h1 className="text-xl font-bold text-ink">大量削除の承認</h1>
      <p className="mt-2 text-sm leading-relaxed text-ink-2">
        承認すると、下のアカウントの対象メールは<strong className="font-bold text-alert">永久に削除</strong>されます。復元することはできません。
      </p>

      <dl className="mt-5 divide-y divide-line border-y border-line text-sm">
        <div className="flex items-center justify-between gap-3 py-2.5">
          <dt className="text-[0.8125rem] text-ink-3">申請者</dt>
          <dd className="font-semibold text-ink">{request.user?.name}</dd>
        </div>
        <div className="py-2.5">
          <dt className="text-[0.8125rem] text-ink-3">対象メールアカウント</dt>
          <dd className="mt-1.5 max-h-40 space-y-2 overflow-y-auto">
            {(request.affectedMailboxes as AffectedMailbox[] || []).map((mb, i) => (
              <div key={i} className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-ink">{mb.name}</p>
                  <p className="truncate text-xs text-ink-3">{mb.email}</p>
                </div>
                <span className="shrink-0 tabular-nums text-ink">{mb.count}件</span>
              </div>
            ))}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-2.5">
          <dt className="text-[0.8125rem] text-ink-3">合計件数</dt>
          <dd className="text-base font-bold tabular-nums text-alert">{request.count} 件</dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-2.5">
          <dt className="text-[0.8125rem] text-ink-3">承認期限</dt>
          <dd className={`font-semibold tabular-nums ${isExpired ? 'text-alert' : 'text-wait'}`}>{timeLeft || '--:--'}</dd>
        </div>
      </dl>

      <div className="mt-6 space-y-2">
        <button onClick={handleApprove} disabled={loading || isExpired} className="btn btn-danger min-h-11 w-full">
          {isExpired ? '有効期限切れ' : loading ? '処理中…' : '承認して永久削除を実行'}
        </button>
        <button onClick={() => window.close()} className="btn btn-ghost min-h-11 w-full">キャンセルして閉じる</button>
      </div>
    </div>
  );
}

export default function ApproveActionPage() {
  return (
    <OutsideShell>
      <Suspense fallback={<div className="text-sm text-ink-3">読み込み中…</div>}>
        <ApproveActionForm />
      </Suspense>
    </OutsideShell>
  );
}
