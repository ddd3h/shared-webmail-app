'use client';
import { useEffect, useState } from 'react';
import TransferList from '@/components/transfers/TransferList';
import BatchHistory from '@/components/transfers/BatchHistory';
import AccountsReview from '@/components/transfers/AccountsReview';
import ZenginSettingsPanel from '@/components/transfers/ZenginSettingsPanel';
import FreeeSync from '@/components/transfers/FreeeSync';

type Me = { id: string; name: string; role: string; is_finance: boolean };
type TabKey = 'monthly' | 'payroll' | 'payment' | 'history' | 'freee' | 'accounts' | 'settings';

export default function TransfersPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<TabKey>('monthly');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => { fetch('/api/work/me').then(r => r.json()).then(setMe).catch(() => {}); }, []);

  if (!me) return <div className="space-y-3" role="status" aria-label="読み込み中"><div className="h-7 w-32 animate-pulse rounded bg-soft" /><div className="h-9 w-80 animate-pulse rounded bg-soft" /><div className="grid grid-cols-3 gap-2 sm:gap-3">{[0, 1, 2].map(i => <div key={i} className="h-[58px] animate-pulse rounded-xl border border-line bg-soft sm:h-[74px]" />)}</div></div>;
  if (!me.is_finance) return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-ink">振込データ</h1>
        <p className="hidden md:block text-xs text-ink-3 mt-0.5">給与・取引先への支払を、全銀フォーマットのファイルにまとめて銀行の一括振込に使います</p>
      </div>
      <p className="rounded-xl border border-dashed border-line bg-panel px-4 py-8 text-center text-sm text-ink-2">このページは経理担当と管理者だけが使えます。</p>
    </div>
  );
  const tabs: { k: TabKey; l: string }[] = [
    { k: 'monthly', l: '月次まとめ' }, { k: 'payroll', l: '給与の振込' }, { k: 'payment', l: '支払の振込' }, { k: 'history', l: '作成履歴' }, { k: 'freee', l: 'freee連携' },
    { k: 'accounts', l: '受取口座の確認' }, { k: 'settings', l: '全銀の設定' },
  ];
  const created = () => setRefresh(n => n + 1);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-ink">振込データ</h1>
        <p className="hidden md:block text-xs text-ink-3 mt-0.5">給与・取引先への支払を、全銀フォーマットのファイルにまとめて銀行の一括振込に使います</p>
      </div>
      <div className="flex gap-1 border-b border-line overflow-x-auto scrollbar-none">
        {tabs.map(t => (
          <button key={t.k} type="button" onClick={() => setTab(t.k)} className={`min-h-10 shrink-0 px-4 py-2 text-sm font-medium -mb-px border-b-2 whitespace-nowrap focus:outline-hidden focus-visible:ring-2 focus-visible:ring-mark focus-visible:ring-inset ${tab === t.k ? 'border-ink text-ink' : 'border-transparent text-ink-3 hover:text-ink'}`}>{t.l}</button>
        ))}
      </div>
      <div key={tab} className="tab-fade">
        {tab === 'monthly' && <TransferList key="monthly" kind="monthly" onCreated={created} />}
        {tab === 'payroll' && <TransferList key="payroll" kind="payroll" onCreated={created} />}
        {tab === 'payment' && <TransferList key="payment" kind="payment" onCreated={created} />}
        {tab === 'history' && <BatchHistory refreshKey={refresh} />}
        {tab === 'freee' && <FreeeSync />}
        {tab === 'accounts' && <AccountsReview meId={me.id} />}
        {tab === 'settings' && <ZenginSettingsPanel admin={me.role === 'admin'} />}
      </div>
    </div>
  );
}
