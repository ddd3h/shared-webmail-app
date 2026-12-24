'use client';
import PageHeader from '@/components/ui/PageHeader';
import Tabs from '@/components/ui/Tabs';
import { useCallback, useEffect, useState } from 'react';
import MyTrips from '@/components/trips/MyTrips';
import AdminTrips from '@/components/trips/AdminTrips';
import AllowanceSettings from '@/components/trips/AllowanceSettings';
import type { RateType } from '@/components/trips/shared';
import { LoadError } from '@/components/work/ui';

type Me = { id: string; name: string; role: string; is_finance?: boolean };
type TabKey = 'mine' | 'admin' | 'settings';

export default function TripsPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [types, setTypes] = useState<RateType[] | null>(null);
  const [tab, setTab] = useState<TabKey>('mine');
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const loadTypes = useCallback(async () => {
    const res = await fetch('/api/trips/allowance-types').catch(() => null);
    if (res?.ok) setTypes((await res.json()).items);
  }, []);
  useEffect(() => {
    let current = true;
    setError(false);
    Promise.all([
      fetch('/api/work/me').then(r => { if (!r.ok) throw new Error('failed'); return r.json(); }),
      fetch('/api/trips/allowance-types').then(r => { if (!r.ok) throw new Error('failed'); return r.json(); }),
    ]).then(([m, t]) => {
      if (!current) return;
      setMe(m); setTypes(t.items);
    }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [attempt]);

  if (!me || !types) return error
    ? <LoadError message="出張申請の情報を読み込めませんでした。" onRetry={() => setAttempt(n => n + 1)} />
    : <p role="status" className="text-sm text-ink-3">読み込み中…</p>;
  const tabs: { k: TabKey; l: string }[] = [{ k: 'mine', l: '自分の出張' }, ...(me.is_finance ? [{ k: 'admin' as const, l: me.role === 'admin' ? '承認' : '全員の出張' }, { k: 'settings' as const, l: '手当の設定' }] : [])];
  return (
    <div className="space-y-4">
      <PageHeader title="出張申請" />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <div key={tab} className="tab-fade">
        {tab === 'mine' && <MyTrips types={types} />}
        {tab === 'admin' && <AdminTrips meId={me.id} types={types} canReview={me.role === 'admin'} />}
        {tab === 'settings' && <AllowanceSettings onChanged={loadTypes} />}
      </div>
    </div>
  );
}
