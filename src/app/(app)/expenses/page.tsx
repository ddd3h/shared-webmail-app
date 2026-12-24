'use client';
import PageHeader from '@/components/ui/PageHeader';
import Tabs from '@/components/ui/Tabs';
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
    : <p role="status" className="text-sm text-ink-3">読み込み中…</p>;
  const tabs = [{ k: 'mine' as const, l: '自分の申請' }, ...(me.is_finance ? [{ k: 'admin' as const, l: me.role === 'admin' ? '承認・返金' : '全員の申請・返金' }] : [])];
  return (
    <div className="space-y-4">
      <PageHeader title="経費申請" />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <div key={tab} className="tab-fade">
        {tab === 'mine' ? <MyExpenses initialTripId={tripId} /> : <AdminExpenses meId={me.id} canReview={me.role === 'admin'} />}
      </div>
    </div>
  );
}
