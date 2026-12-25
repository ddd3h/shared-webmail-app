'use client';
import FilterPills from '@/components/ui/FilterPills';
import { useCallback, useEffect, useState } from 'react';
import AttendancePanel from './AttendancePanel';
import ReportsPanel from './ReportsPanel';
import PayrollPanel from './PayrollPanel';
import PayScheduleSettings from './PayScheduleSettings';
import { WITHHOLDING_CLASSES, WITHHOLDING_HELP, WITHHOLDING_LABEL, paysSalary, usesAttendance, usesReports, type WithholdingClass } from '@/lib/work';
import { Notice, TYPE_LABEL, btnPrimary, inp, api, type WorkerType, LoadError } from './ui';

type Member = { id: string; name: string; email: string; role: string; worker_type: WorkerType; is_accounting: boolean; is_hr: boolean; withholding_class: WithholdingClass };
const SECTIONS = [
  { key: 'members', label: '区分・設定', adminOnly: true },
  { key: 'attendance', label: '勤怠の確認' },
  { key: 'reports', label: '業務報告' },
  { key: 'payroll', label: '給与・報酬の管理' },
  { key: 'schedule', label: '締め日・振込日' },
] as const;
type Section = typeof SECTIONS[number]['key'];

// `isAdmin`: 区分 and the 経理担当 / 人事担当 flags are the administrator's to change; 経理担当 sees and handles the rest.
export default function AdminPanel({ isAdmin = true }: { isAdmin?: boolean }) {
  const sections = SECTIONS.filter(s => isAdmin || !('adminOnly' in s));
  const [section, setSection] = useState<Section>(isAdmin ? 'members' : 'attendance');
  const [members, setMembers] = useState<Member[]>([]);
  const [target, setTarget] = useState('');
  const [reportTarget, setReportTarget] = useState('');
  const [settings, setSettings] = useState<{ daily_minutes: string; auto_break_minutes: string; company_name: string; company_name_default: string } | null>(null);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const [u, s] = await Promise.all([fetch('/api/work/users'), fetch('/api/work/settings')]);
      if (u.ok) { const d = await u.json(); setMembers(d.items); }
      if (s.ok) { const d = await s.json(); setSettings({ daily_minutes: String(d.daily_minutes), auto_break_minutes: String(d.auto_break_minutes), company_name: d.company_name ?? '', company_name_default: d.company_name_default ?? '' }); }
      if (!u.ok || !s.ok) setLoadError('メンバーと設定を読み込めませんでした。');
    } catch {
      setLoadError('メンバーと設定を読み込めませんでした。');
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  function flash(type: 'success' | 'error', text: string) { setMsg({ type, text }); setTimeout(() => setMsg(null), 4000); }

  async function setType(id: string, worker_type: WorkerType) {
    const res = await api(`/api/work/users/${id}`, 'PATCH', { worker_type });
    if (res.ok) { setMembers(ms => ms.map(m => m.id === id ? { ...m, worker_type } : m)); flash('success', '区分を更新しました'); } else flash('error', '更新に失敗しました');
  }
  async function setWithholding(id: string, withholding_class: WithholdingClass) {
    const res = await api(`/api/work/users/${id}`, 'PATCH', { withholding_class });
    if (res.ok) { setMembers(ms => ms.map(m => m.id === id ? { ...m, withholding_class } : m)); flash('success', `源泉徴収を${WITHHOLDING_LABEL[withholding_class]}にしました${withholding_class === 'otsu' ? '（年末調整の対象から外れます）' : ''}`); } else flash('error', '更新に失敗しました');
  }
  async function setAccounting(id: string, is_accounting: boolean) {
    const res = await api(`/api/work/users/${id}`, 'PATCH', { is_accounting });
    if (res.ok) { setMembers(ms => ms.map(m => m.id === id ? { ...m, is_accounting } : m)); flash('success', is_accounting ? '経理担当にしました（経費・出張・勤怠・給与・振込など、お金まわりを全社分扱えます）' : '経理担当を外しました'); } else flash('error', '更新に失敗しました');
  }
  async function setHr(id: string, is_hr: boolean) {
    const res = await api(`/api/work/users/${id}`, 'PATCH', { is_hr });
    if (res.ok) { setMembers(ms => ms.map(m => m.id === id ? { ...m, is_hr } : m)); flash('success', is_hr ? '人事担当にしました（全員の人事評価を見て、確定できます）' : '人事担当を外しました'); } else flash('error', '更新に失敗しました');
  }
  async function saveSettings() {
    if (!settings) return;
    const res = await api('/api/work/settings', 'PUT', { daily_minutes: Number(settings.daily_minutes), auto_break_minutes: Number(settings.auto_break_minutes), company_name: settings.company_name });
    flash(res.ok ? 'success' : 'error', res.ok ? '設定を保存しました' : '保存に失敗しました。0以上の整数を入力してください');
  }

  const employees = members.filter(m => usesAttendance(m.worker_type));
  const contractors = members.filter(m => usesReports(m.worker_type));
  useEffect(() => { if (!target && employees[0]) setTarget(employees[0].id); }, [employees, target]);

  return (
    <div className="space-y-4">
      <FilterPills label="管理の項目" filters={sections.map(s => ({ k: s.key, l: s.label }))} value={section} onChange={setSection} />
      <Notice msg={msg} />
      {loadError && <LoadError message={loadError} onRetry={load} />}

      {section === 'members' && (
        <div className="space-y-4">
          <div className="border-y border-line max-sm:-mx-4 md:overflow-x-auto">
            <table className="block w-full text-sm md:table">
              <thead className="hidden border-b border-line text-xs text-ink-3 md:table-header-group"><tr><th className="px-3 py-2 text-left">名前</th><th className="px-3 py-2 text-left">区分</th><th className="px-3 py-2 text-left">源泉徴収</th><th className="px-3 py-2 text-left">経理担当</th><th className="px-3 py-2 text-left">人事担当</th><th className="px-3 py-2 text-left hidden md:table-cell">使える機能</th></tr></thead>
              <tbody className="block divide-y divide-line md:table-row-group">
                {members.map(m => (
                  <tr key={m.id} className="grid grid-cols-2 gap-x-3 gap-y-2 px-4 py-3 md:table-row md:p-0">
                    <td className="col-span-2 md:table-cell md:px-3 md:py-2">
                      <div className="font-semibold text-ink break-words">{m.name}{m.role === 'admin' && <span className="ml-1 rounded-sm bg-soft px-1 text-[10px] text-ink-2">管理者</span>}</div>
                      <div className="text-xs text-ink-3 break-all">{m.email}</div>
                    </td>
                    <td className="md:table-cell md:px-3 md:py-2">
                      <span className="mb-0.5 block text-[11px] text-ink-3 md:hidden">区分</span>
                      <select className={`${inp} md:max-w-36`} value={m.worker_type} onChange={e => setType(m.id, e.target.value as WorkerType)} aria-label={`${m.name}の区分`}>
                        {(Object.keys(TYPE_LABEL) as WorkerType[]).map(t => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
                      </select>
                    </td>
                    <td className="md:table-cell md:px-3 md:py-2">
                      <span className="mb-0.5 block text-[11px] text-ink-3 md:hidden">源泉徴収</span>
                      {paysSalary(m.worker_type) || m.worker_type === 'executive'
                        ? (
                          <select className={`${inp} md:max-w-24`} value={m.withholding_class} onChange={e => setWithholding(m.id, e.target.value as WithholdingClass)} aria-label={`${m.name}の源泉徴収`} title={WITHHOLDING_HELP[m.withholding_class]}>
                            {WITHHOLDING_CLASSES.map(c => <option key={c} value={c}>{WITHHOLDING_LABEL[c]}</option>)}
                          </select>
                        ) : <span className="flex min-h-10 items-center text-xs text-ink-3 md:min-h-0 md:block md:py-2" title="給与・役員報酬の人だけ選びます">—</span>}
                    </td>
                    <td className="md:table-cell md:px-3 md:py-2">
                      <span className="mb-0.5 block text-[11px] text-ink-3 md:hidden">経理担当</span>
                      {m.role === 'admin'
                        ? <span className="flex min-h-10 items-center text-xs text-ink-3 md:min-h-0 md:block md:py-2">管理者</span>
                        : <label className="-m-1 flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg hover:bg-side focus-within:ring-2 focus-within:ring-mark md:m-0 md:h-auto md:w-auto md:justify-start md:py-2"><input type="checkbox" className="h-5 w-5 accent-primary md:h-4 md:w-4" checked={m.is_accounting} onChange={e => setAccounting(m.id, e.target.checked)} aria-label={`${m.name}を経理担当にする`} /></label>}
                    </td>
                    <td className="md:table-cell md:px-3 md:py-2">
                      <span className="mb-0.5 block text-[11px] text-ink-3 md:hidden">人事担当</span>
                      {m.role === 'admin'
                        ? <span className="flex min-h-10 items-center text-xs text-ink-3 md:min-h-0 md:block md:py-2">管理者</span>
                        : <label className="-m-1 flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg hover:bg-side focus-within:ring-2 focus-within:ring-mark md:m-0 md:h-auto md:w-auto md:justify-start md:py-2"><input type="checkbox" className="h-5 w-5 accent-primary md:h-4 md:w-4" checked={m.is_hr} onChange={e => setHr(m.id, e.target.checked)} aria-label={`${m.name}を人事担当にする`} /></label>}
                    </td>
                    <td className="hidden md:table-cell md:px-3 md:py-2 text-xs text-ink-3">{[usesAttendance(m.worker_type) && '打刻・勤怠', usesReports(m.worker_type) && '業務報告書', paysSalary(m.worker_type) ? '給与明細' : '報酬明細'].filter(Boolean).join('・')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {settings && (
            <div className="max-w-xl space-y-3 pt-4">
              <h3 className="text-base font-bold text-ink">勤怠の設定</h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div><label className="label" htmlFor="work-daily-minutes">所定労働時間（分/日）</label><input id="work-daily-minutes" type="number" min={0} max={1440} className={inp} value={settings.daily_minutes} onChange={e => setSettings({ ...settings, daily_minutes: e.target.value })} /><p className="text-[11px] text-ink-3 mt-1">これを超えた分を残業として集計します（480 = 8時間）</p></div>
                <div><label className="label" htmlFor="work-auto-break">自動休憩（分）</label><input id="work-auto-break" type="number" min={0} max={240} className={inp} value={settings.auto_break_minutes} onChange={e => setSettings({ ...settings, auto_break_minutes: e.target.value })} /><p className="text-[11px] text-ink-3 mt-1">休憩を打刻しなかった6時間以上の勤務から差し引きます（0で無効）</p></div>
              </div>
              <h3 className="pt-3 text-base font-bold text-ink">明細書の設定</h3>
              <div><label className="label" htmlFor="work-company-name">会社名</label><input id="work-company-name" maxLength={100} className={inp} value={settings.company_name} placeholder={settings.company_name_default || '株式会社サンプル'} onChange={e => setSettings({ ...settings, company_name: e.target.value })} /><p className="mt-1 text-[11px] text-ink-3">{settings.company_name_default ? `給与・報酬明細のPDFに載ります。空なら、freee の会社名（${settings.company_name_default}）を使います` : '給与・報酬明細のPDFに載ります。空なら載りません'}</p></div>
              <button className={btnPrimary} onClick={saveSettings}>設定を保存</button>
            </div>
          )}
        </div>
      )}

      {section === 'attendance' && (
        <div className="space-y-3">
          <select className={`${inp} max-w-[16rem]`} value={target} onChange={e => setTarget(e.target.value)}>
            {employees.length === 0 && <option value="">従業員がいません</option>}
            {employees.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          {target && <AttendancePanel key={target} userId={target} />}
        </div>
      )}

      {section === 'reports' && (
        <div className="space-y-3">
          <select className={`${inp} max-w-[16rem]`} value={reportTarget} onChange={e => setReportTarget(e.target.value)}>
            <option value="">業務委託の全員</option>
            {contractors.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <ReportsPanel key={reportTarget} admin userId={reportTarget || undefined} />
        </div>
      )}

      {section === 'payroll' && <PayrollPanel manage members={members} />}
      {section === 'schedule' && <PayScheduleSettings />}
    </div>
  );
}
