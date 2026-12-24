'use client';
import PageHeader from '@/components/ui/PageHeader';
import Tabs from '@/components/ui/Tabs';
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
            <h1 className="text-xl font-bold text-ink">人事評価</h1>
            <p className="mt-0.5 hidden text-xs text-ink-3 md:block">自己評価 → 上長の評価 → 人事が確定、の順で進みます。結果は確定後に本人へ公開されます</p>
          </div>
          <div className="border-y border-line px-4 py-10 text-center" role="alert">
            <p className="text-sm text-alert">人事評価の情報を読み込めませんでした。時間をおいてもう一度お試しください。</p>
            <button type="button" onClick={load} className="btn btn-secondary btn-sm mt-3 max-md:min-h-10 max-md:h-10">再読み込み</button>
          </div>
        </div>
      );
    }
    return (
      <div className="space-y-4" aria-busy="true" aria-label="人事評価を読み込み中">
        <div>
          <h1 className="text-xl font-bold text-ink">人事評価</h1>
          <div className="mt-1 hidden h-3 w-80 animate-pulse rounded bg-soft md:block" />
        </div>
        <div className="flex gap-2">
          {[0, 1].map(i => <div key={i} className="h-9 w-24 animate-pulse rounded-lg bg-soft" />)}
        </div>
        <div className="h-40 animate-pulse rounded-lg bg-soft" />
      </div>
    );
  }

  const tabs: { k: TabKey; l: string }[] = [{ k: 'mine', l: '自分の評価' }, ...(me.is_evaluator ? [{ k: 'team' as const, l: 'メンバーの評価' }] : []), ...(me.is_hr ? [{ k: 'hr' as const, l: '評価の運用' }] : [])];
  return (
    <div className="space-y-4">
      <PageHeader title="人事評価" hint="自己評価 → 上長の評価 → 人事が確定、の順で進みます。結果は確定後に本人へ公開されます" />
      {tabs.length > 1 && <Tabs tabs={tabs} value={tab} onChange={setTab} />}
      <div key={tab} className="tab-fade">
        {tab === 'mine' && <EvaluationList scope="mine" />}
        {tab === 'team' && <EvaluationList scope="team" />}
        {tab === 'hr' && <HrPanel />}
      </div>
    </div>
  );
}
