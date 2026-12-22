'use client';
import { useEffect, useState } from 'react';
import EvaluationList from '@/components/evaluations/EvaluationList';
import HrPanel from '@/components/evaluations/HrPanel';

type Me = { is_hr: boolean; is_evaluator: boolean };
type TabKey = 'mine' | 'team' | 'hr';

export default function EvaluationsPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [tab, setTab] = useState<TabKey>('mine');
  const load = () => {
    setLoadError(false);
    fetch('/api/work/me')
      .then(r => { if (!r.ok) throw new Error('failed'); return r.json(); })
      .then(setMe)
      .catch(() => setLoadError(true));
  };
  useEffect(() => { load(); }, []);
  if (!me) {
    if (loadError) {
      return (
        <div className="space-y-4">
          <div>
            <h1 className="text-xl font-bold text-gray-900">人事評価</h1>
            <p className="mt-0.5 hidden text-xs text-gray-500 md:block">自己評価 → 上長の評価 → 人事が確定、の順で進みます。結果は確定後に本人へ公開されます</p>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white px-4 py-10 text-center" role="alert">
            <p className="text-sm text-red-700">人事評価の情報を読み込めませんでした。時間をおいてもう一度お試しください。</p>
            <button type="button" onClick={load} className="btn btn-secondary btn-sm mt-3 max-md:min-h-10 max-md:h-10">再読み込み</button>
          </div>
        </div>
      );
    }
    return (
      <div className="space-y-4" aria-busy="true" aria-label="人事評価を読み込み中">
        <div>
          <h1 className="text-xl font-bold text-gray-900">人事評価</h1>
          <div className="mt-1 hidden h-3 w-80 animate-pulse rounded bg-gray-200 md:block" />
        </div>
        <div className="flex gap-2">
          {[0, 1].map(i => <div key={i} className="h-9 w-24 animate-pulse rounded-lg bg-gray-200" />)}
        </div>
        <div className="h-40 animate-pulse rounded-xl border border-gray-200 bg-white" />
      </div>
    );
  }

  const tabs: { k: TabKey; l: string }[] = [{ k: 'mine', l: '自分の評価' }, ...(me.is_evaluator ? [{ k: 'team' as const, l: 'メンバーの評価' }] : []), ...(me.is_hr ? [{ k: 'hr' as const, l: '評価の運用' }] : [])];
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-gray-900">人事評価</h1>
        <p className="mt-0.5 hidden text-xs text-gray-500 md:block">自己評価 → 上長の評価 → 人事が確定、の順で進みます。結果は確定後に本人へ公開されます</p>
      </div>
      {tabs.length > 1 && (
        <div className="flex flex-wrap gap-1.5 md:flex-nowrap md:gap-1 md:overflow-x-auto md:border-b md:border-gray-200 md:scrollbar-none">
          {tabs.map(t => (
            <button
              key={t.k}
              type="button"
              onClick={() => setTab(t.k)}
              className={`inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-lg border px-3.5 text-sm font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 md:min-h-0 md:-mb-px md:rounded-none md:border-x-0 md:border-t-0 md:border-b-2 md:px-4 md:py-2 ${tab === t.k ? 'border-blue-200 bg-blue-50 text-blue-700 md:border-blue-600 md:bg-transparent' : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50 md:border-transparent md:bg-transparent md:text-gray-500 md:hover:text-gray-800'}`}
            >
              {t.l}
            </button>
          ))}
        </div>
      )}
      <div key={tab} className="tab-fade">
        {tab === 'mine' && <EvaluationList scope="mine" />}
        {tab === 'team' && <EvaluationList scope="team" />}
        {tab === 'hr' && <HrPanel />}
      </div>
    </div>
  );
}
