'use client';
import PageHeader from '@/components/ui/PageHeader';
import Tabs from '@/components/ui/Tabs';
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

  if (!me) return <div className="space-y-3" role="status" aria-label="読み込み中"><div className="h-7 w-32 animate-pulse rounded bg-soft" /><div className="h-9 w-80 animate-pulse rounded bg-soft" /><div className="grid grid-cols-3 gap-2 sm:gap-3">{[0, 1, 2].map(i => <div key={i} className="h-12 animate-pulse rounded-lg bg-soft" />)}</div></div>;
  if (!me.is_finance) return (
    <div className="space-y-4">
      <PageHeader title="振込データ" />
      <p className="border-t border-line py-14 text-center text-sm text-ink-2">このページは経理担当と管理者だけが使えます。</p>
    </div>
  );
  const tabs: { k: TabKey; l: string }[] = [
    { k: 'monthly', l: '月次まとめ' }, { k: 'payroll', l: '給与の振込' }, { k: 'payment', l: '支払の振込' }, { k: 'history', l: '作成履歴' }, { k: 'freee', l: 'freee連携' },
    { k: 'accounts', l: '受取口座の確認' }, { k: 'settings', l: '全銀の設定' },
  ];
  const created = () => setRefresh(n => n + 1);
  return (
    <div className="space-y-4">
      <PageHeader title="振込データ" />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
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
