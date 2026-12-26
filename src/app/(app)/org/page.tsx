'use client';
import PageHeader from '@/components/ui/PageHeader';
import Tabs from '@/components/ui/Tabs';
import { useCallback, useEffect, useState } from 'react';
import OrgChart from '@/components/org/OrgChart';
import UnitsPanel from '@/components/org/UnitsPanel';
import PositionsPanel from '@/components/org/PositionsPanel';
import MembersPanel from '@/components/org/MembersPanel';
import DesignationsPanel from '@/components/org/DesignationsPanel';
import BudgetsPanel from '@/components/org/BudgetsPanel';
import YearEndPanel from '@/components/org/YearEndPanel';
import type { OrgData } from '@/components/org/types';

type TabKey = 'chart' | 'units' | 'positions' | 'members' | 'designations' | 'budgets' | 'yearend';
const TABS: { k: TabKey; l: string; admin?: boolean; yearEnd?: boolean; designate?: boolean; budgets?: boolean }[] = [
  { k: 'chart', l: '組織図' }, { k: 'units', l: '部署', admin: true }, { k: 'positions', l: '役職と権限', admin: true }, { k: 'members', l: 'メンバー配置', admin: true },
  { k: 'designations', l: '承認者・評価者', designate: true }, // 管理者・人事
  { k: 'budgets', l: '予算', budgets: true }, // 管理者・経理・「下位の部署の予算を決める」役職
  { k: 'yearend', l: '年末調整', yearEnd: true }, // 経理・人事・管理者
];

export default function OrgPage() {
  const [data, setData] = useState<OrgData | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [tab, setTab] = useState<TabKey>('chart');
  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const r = await fetch('/api/org');
      if (!r.ok) throw new Error('failed');
      setData(await r.json());
    } catch {
      setLoadError(true);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!data) {
    if (loadError) {
      return (
        <div className="space-y-4">
          <div>
            <h1 className="text-xl font-bold text-ink">組織</h1>
            <p className="mt-0.5 hidden text-xs text-ink-3 md:block">部署・役職・権限を登録します。承認や人事評価の担当は、ここから決まります</p>
          </div>
          <div className="border-y border-line px-4 py-10 text-center" role="alert">
            <p className="text-sm text-alert">組織の情報を読み込めませんでした。時間をおいてもう一度お試しください。</p>
            <button type="button" onClick={() => void load()} className="btn btn-secondary btn-sm mt-3 max-md:min-h-10 max-md:h-10">再読み込み</button>
          </div>
        </div>
      );
    }
    return (
      <div className="space-y-4" aria-busy="true" aria-label="組織を読み込み中">
        <div>
          <h1 className="text-xl font-bold text-ink">組織</h1>
          <div className="mt-1 hidden h-3 w-72 animate-pulse rounded bg-soft md:block" />
        </div>
        <div className="flex gap-2">
          {[0, 1, 2].map(i => <div key={i} className="h-9 w-20 animate-pulse rounded-lg bg-soft" />)}
        </div>
        <div className="h-64 animate-pulse rounded-lg bg-soft" />
      </div>
    );
  }
  const tabs = TABS.filter(t => (!t.admin || data.me.is_admin) && (!t.yearEnd || data.me.can_year_end) && (!t.designate || data.me.can_designate) && (!t.budgets || data.me.can_see_budgets));
  return (
    <div className="space-y-4">
      <PageHeader title="組織" />
      {tabs.length > 1 && <Tabs tabs={tabs} value={tab} onChange={setTab} />}
      <div key={tab} className="tab-fade">
        {tab === 'chart' && <OrgChart data={data} onChanged={load} />}
        {tab === 'units' && <UnitsPanel data={data} onChanged={load} />}
        {tab === 'positions' && <PositionsPanel data={data} onChanged={load} />}
        {tab === 'members' && <MembersPanel data={data} onChanged={load} />}
        {tab === 'designations' && <DesignationsPanel data={data} onChanged={load} />}
        {tab === 'budgets' && <BudgetsPanel data={data} />}
        {tab === 'yearend' && <YearEndPanel />}
      </div>
    </div>
  );
}
