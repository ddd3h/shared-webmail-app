'use client';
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

  if (!me) return <div className="space-y-3" role="status" aria-label="読み込み中"><div className="h-7 w-32 animate-pulse rounded bg-gray-100" /><div className="h-9 w-72 animate-pulse rounded bg-gray-100" /><div className="h-24 max-w-2xl animate-pulse rounded-xl border border-gray-200 bg-gray-100" /></div>;
  if (!me.is_finance) return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-gray-900">オートフロー</h1>
        <p className="hidden md:block text-xs text-gray-500 mt-0.5">業務報告書・経費・振込日を、期限に合わせてMattermostのDMで自動でお知らせし、役員・社員・準業務委託の固定報酬の下書き（控除の自動計算つき）を作ります</p>
      </div>
      <p className="rounded-xl border border-dashed border-gray-200 bg-white px-4 py-8 text-center text-sm text-gray-600">このページは経理担当と管理者だけが使えます。</p>
    </div>
  );
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-gray-900">オートフロー</h1>
        <p className="hidden md:block text-xs text-gray-500 mt-0.5">業務報告書・経費・振込日を、期限に合わせてMattermostのDMで自動でお知らせし、役員・社員・準業務委託の固定報酬の下書き（控除の自動計算つき）を作ります</p>
      </div>
      <div className="flex gap-1 border-b border-gray-200 overflow-x-auto scrollbar-none">
        {TABS.map(t => (
          <button key={t.k} type="button" onClick={() => setTab(t.k)} className={`min-h-10 shrink-0 px-4 py-2 text-sm font-medium -mb-px border-b-2 whitespace-nowrap focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-inset ${tab === t.k ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>{t.l}</button>
        ))}
      </div>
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
