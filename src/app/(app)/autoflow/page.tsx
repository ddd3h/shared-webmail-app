'use client';
import PageHeader from '@/components/ui/PageHeader';
import Tabs from '@/components/ui/Tabs';
import { useEffect, useState } from 'react';
import SettingsPanel from '@/components/autoflow/SettingsPanel';
import PreviewPanel from '@/components/autoflow/PreviewPanel';
import HistoryPanel from '@/components/autoflow/HistoryPanel';
import PlansPanel from '@/components/autoflow/PlansPanel';
import DeductionsPanel from '@/components/autoflow/DeductionsPanel';

type Me = { is_finance: boolean };
type TabKey = 'settings' | 'preview' | 'history' | 'plans' | 'deductions';
const TABS: { k: TabKey; l: string }[] = [{ k: 'settings', l: '流れの設定' }, { k: 'preview', l: 'プレビュー' }, { k: 'plans', l: '固定報酬・賞与' }, { k: 'deductions', l: '控除' }, { k: 'history', l: '送信履歴' }];

export default function AutoflowPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<TabKey>('settings');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => { fetch('/api/work/me').then(r => r.json()).then(setMe).catch(() => {}); }, []);

  if (!me) return <div className="space-y-3" role="status" aria-label="読み込み中"><div className="h-7 w-32 animate-pulse rounded bg-soft" /><div className="h-9 w-72 animate-pulse rounded bg-soft" /><div className="h-24 max-w-2xl animate-pulse rounded-lg bg-soft" /></div>;
  if (!me.is_finance) return (
    <div className="space-y-4">
      <PageHeader title="オートフロー" />
      <p className="border-t border-line py-14 text-center text-sm text-ink-2">このページは経理担当と管理者だけが使えます。</p>
    </div>
  );
  return (
    <div className="space-y-4">
      <PageHeader title="オートフロー" />
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      <div key={tab} className="tab-fade">
        {tab === 'settings' && <SettingsPanel />}
        {tab === 'preview' && <PreviewPanel onSent={() => setRefresh(n => n + 1)} />}
        {tab === 'plans' && <PlansPanel />}
        {tab === 'deductions' && <DeductionsPanel />}
        {tab === 'history' && <HistoryPanel refreshKey={refresh} />}
      </div>
    </div>
  );
}
