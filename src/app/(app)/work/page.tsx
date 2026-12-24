'use client';
import PageHeader from '@/components/ui/PageHeader';
import Tabs from '@/components/ui/Tabs';
import { useEffect, useState } from 'react';
import AttendancePanel from '@/components/work/AttendancePanel';
import ReportsPanel from '@/components/work/ReportsPanel';
import PayrollPanel from '@/components/work/PayrollPanel';
import AdminPanel from '@/components/work/AdminPanel';
import { TYPE_LABEL, LoadError, type WorkerType } from '@/components/work/ui';
import { paysSalary, usesAttendance, usesReports } from '@/lib/work';

type Me = { id: string; name: string; role: string; worker_type: WorkerType; is_finance?: boolean };
type Tab = { key: string; label: string };

// Which tabs a person gets depends on their 区分: 従業員=勤怠, 業務委託=業務報告, 全員=自分の明細, 管理者=管理.
function tabsFor(me: Me): Tab[] {
  const tabs: Tab[] = [];
  if (usesAttendance(me.worker_type)) tabs.push({ key: 'attendance', label: '勤怠' });
  if (usesReports(me.worker_type)) tabs.push({ key: 'reports', label: '業務報告' });
  tabs.push({ key: 'payroll', label: paysSalary(me.worker_type) ? '給与明細' : '報酬明細' });
  if (me.is_finance) tabs.push({ key: 'admin', label: '管理' }); // administrators and 経理担当
  return tabs;
}

export default function WorkPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState('');
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true; // a late answer (dev mode asks twice) must not undo a tab the person already chose
    setError(false);
    fetch('/api/work/me')
      .then(r => { if (!r.ok) throw new Error('failed'); return r.json(); })
      .then((d: Me) => { if (current) { setMe(d); setTab(t => t || tabsFor(d)[0].key); } })
      .catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [attempt]);

  if (!me) return error
    ? <LoadError message="勤怠・給与の情報を読み込めませんでした。" onRetry={() => setAttempt(n => n + 1)} />
    : <p role="status" className="text-sm text-ink-3">読み込み中…</p>;
  const tabs = tabsFor(me);

  return (
    <div className="space-y-4">
      <PageHeader title="勤怠・給与" hint={`${me.name} さん（${TYPE_LABEL[me.worker_type]}）`} />
      <Tabs tabs={tabs.map(t => ({ k: t.key, l: t.label }))} value={tab} onChange={setTab} />
      <div key={tab} className="tab-fade">
        {tab === 'attendance' && <AttendancePanel />}
        {tab === 'reports' && <ReportsPanel monthly={me.worker_type === 'quasi_contractor'} />}
        {tab === 'payroll' && <PayrollPanel noun={paysSalary(me.worker_type) ? '給与' : '報酬'} />}
        {tab === 'admin' && <AdminPanel isAdmin={me.role === 'admin'} />}
      </div>
    </div>
  );
}
