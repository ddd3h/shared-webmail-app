'use client';
import { useEffect, useState } from 'react';
import MyExpenses from '@/components/expenses/MyExpenses';
import AdminExpenses from '@/components/expenses/AdminExpenses';
import { LoadError } from '@/components/work/ui';

type Me = { id: string; name: string; role: string; is_finance?: boolean };

export default function ExpensesPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<'mine' | 'admin'>('mine');
  const [tripId, setTripId] = useState<string | undefined>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { setTripId(new URLSearchParams(window.location.search).get('trip') || undefined); }, []);
  useEffect(() => {
    let current = true;
    setError(false);
    fetch('/api/work/me')
      .then(r => { if (!r.ok) throw new Error('failed'); return r.json(); })
      .then((d: Me) => { if (current) setMe(d); })
      .catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [attempt]);
  if (!me) return error
    ? <LoadError message="経費申請の情報を読み込めませんでした。" onRetry={() => setAttempt(n => n + 1)} />
    : <p role="status" className="text-sm text-gray-500">読み込み中…</p>;
  const tabs = [{ k: 'mine' as const, l: '自分の申請' }, ...(me.is_finance ? [{ k: 'admin' as const, l: me.role === 'admin' ? '承認・返金' : '全員の申請・返金' }] : [])];
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-gray-900">経費申請</h1>
        <p className="hidden md:block text-xs text-gray-500 mt-0.5">経費の申請と承認、立替金の返金</p>
      </div>
      <div className="flex gap-1 overflow-x-auto whitespace-nowrap border-b border-gray-200 scrollbar-none">
        {tabs.map(t => (
          <button key={t.k} type="button" onClick={() => setTab(t.k)} aria-current={tab === t.k ? 'page' : undefined}
            className={`shrink-0 px-4 py-2.5 text-sm font-medium -mb-px border-b-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-inset ${tab === t.k ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>{t.l}</button>
        ))}
      </div>
      <div key={tab} className="tab-fade">
        {tab === 'mine' ? <MyExpenses initialTripId={tripId} /> : <AdminExpenses meId={me.id} canReview={me.role === 'admin'} />}
      </div>
    </div>
  );
}
