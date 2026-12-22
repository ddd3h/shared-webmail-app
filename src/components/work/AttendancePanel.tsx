'use client';
import { useCallback, useEffect, useState } from 'react';
import { MonthNav, Modal, Notice, Stat, btn, btnPrimary, currentMonth, dateLabel, fmtMin, fmtTime, fromJstInput, inp, toJstInput, api, PanelSkeleton, modalFooter, textAction, LoadError } from './ui';

type Rec = {
  id: string; work_date: string; clock_in_at: string | null; clock_out_at: string | null; break_started_at: string | null;
  break_minutes: number; worked_minutes: number | null; note: string | null; edited: boolean;
};
type Data = {
  user: { id: string; name: string };
  records: Rec[];
  today: { clock_in_at: string | null; clock_out_at: string | null; break_started_at: string | null; allowed: string[] } | null;
  summary: { days: number; workedMinutes: number; overtimeMinutes: number };
  settings: { daily_minutes: number; auto_break_minutes: number };
};

const PUNCH_LABEL: Record<string, string> = { clock_in: '出勤', break_start: '休憩開始', break_end: '休憩終了', clock_out: '退勤' };

// Employees punch in/out here. With `userId` (admin) it shows and corrects that person's records.
export default function AttendancePanel({ userId }: { userId?: string }) {
  const [month, setMonth] = useState('');
  const [data, setData] = useState<Data | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{ id?: string; work_date: string; in: string; out: string; brk: string; note: string } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState('');
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => { setMonth(currentMonth()); setNow(new Date()); const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);

  const load = useCallback(async () => {
    if (!month) return;
    setLoadError('');
    const q = new URLSearchParams({ month, ...(userId ? { userId } : {}) });
    try {
      const res = await fetch(`/api/work/attendance?${q}`);
      if (res.ok) setData(await res.json());
      else { setData(null); setLoadError('勤怠の記録を読み込めませんでした。'); }
    } catch {
      setData(null); setLoadError('勤怠の記録を読み込めませんでした。');
    }
  }, [month, userId]);
  useEffect(() => { load(); }, [load]);

  function flash(type: 'success' | 'error', text: string) { setMsg({ type, text }); setTimeout(() => setMsg(null), 4000); }

  async function punch(action: string) {
    setBusy(true);
    try {
      const res = await api('/api/work/attendance/punch', 'POST', { action });
      if (res.ok) { flash('success', `${PUNCH_LABEL[action]}を記録しました`); await load(); }
      else flash('error', '打刻できませんでした。画面を更新して状態を確認してください');
    } finally { setBusy(false); }
  }

  async function saveEdit() {
    if (!edit || !userId) return;
    setEditError(null);
    const res = await api('/api/work/attendance', 'PUT', {
      userId, work_date: edit.work_date, clock_in_at: fromJstInput(edit.in), clock_out_at: fromJstInput(edit.out),
      break_minutes: Number(edit.brk) || 0, note: edit.note || null,
    });
    if (res.ok) { setEdit(null); setEditError(null); flash('success', '保存しました'); load(); } else setEditError('保存に失敗しました。時刻を確認してください');
  }
  async function remove(id: string) {
    if (!confirm('この日の記録を削除しますか？')) return;
    const res = await api(`/api/work/attendance?id=${id}`, 'DELETE');
    if (res.ok) load(); else flash('error', '削除に失敗しました');
  }

  const t = data?.today;
  const status = !t ? '' : t.clock_out_at ? '退勤済み' : t.break_started_at ? '休憩中' : t.clock_in_at ? '勤務中' : '未出勤';
  const statusColor = status === '勤務中' ? 'bg-emerald-100 text-emerald-700' : status === '休憩中' ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-600';

  return (
    <div className="space-y-4">
      {!userId && t && (
        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="min-w-40">
              <div className="text-xs text-gray-500">{now ? now.toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric', weekday: 'short' }) : ''}</div>
              <div className="text-3xl font-bold tabular-nums text-gray-900">{now ? now.toLocaleTimeString('ja-JP', { timeZone: 'Asia/Tokyo', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '--:--:--'}</div>
              <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${statusColor}`}>{status}</span>
              {t.clock_in_at && <span className="ml-2 text-xs text-gray-500">出勤 {fmtTime(t.clock_in_at)}{t.clock_out_at ? ` / 退勤 ${fmtTime(t.clock_out_at)}` : ''}</span>}
            </div>
            <div className="grid w-full grid-cols-2 gap-2 sm:ml-auto sm:flex sm:w-auto sm:flex-wrap">
              {(['clock_in', 'break_start', 'break_end', 'clock_out'] as const).map(a => (
                <button key={a} type="button" disabled={busy || !t.allowed.includes(a)} onClick={() => punch(a)}
                  className={`rounded-xl px-5 py-4 text-base sm:py-3 sm:text-sm font-semibold focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:opacity-30 ${a === 'clock_in' ? 'bg-blue-600 text-white' : a === 'clock_out' ? 'bg-gray-800 text-white' : 'border border-gray-300 text-gray-700 bg-white'}`}>
                  {PUNCH_LABEL[a]}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {month && <MonthNav month={month} onChange={setMonth} />}
        {userId && data && <span className="text-sm text-gray-600">{data.user.name} さんの勤怠</span>}
        <div className="flex-1" />
        {userId && month && <button type="button" className={btn} onClick={() => { setEditError(null); setEdit({ work_date: `${month}-01`, in: '', out: '', brk: '60', note: '' }); }}>＋ 日を追加・修正</button>}
      </div>
      <Notice msg={msg} />

      {loadError ? <LoadError message={loadError} onRetry={load} /> : !data ? <PanelSkeleton /> : (
        <>
          <div className="tab-fade grid grid-cols-3 gap-3">
            <Stat label="出勤日数" value={`${data.summary.days}日`} />
            <Stat label="総労働時間" value={fmtMin(data.summary.workedMinutes)} />
            <Stat label="残業時間" value={fmtMin(data.summary.overtimeMinutes)} sub={`所定 ${fmtMin(data.settings.daily_minutes)}/日 超過分`} />
          </div>
          <div className="rounded-xl border border-gray-200 bg-white overflow-hidden md:overflow-x-auto">
            <table className="block w-full text-sm md:table">
              <thead className="hidden bg-gray-50 text-xs text-gray-500 md:table-header-group">
                <tr><th className="px-3 py-2 text-left">日付</th><th className="px-3 py-2 text-right">出勤</th><th className="px-3 py-2 text-right">退勤</th><th className="px-3 py-2 text-right">休憩</th><th className="px-3 py-2 text-right">実働</th><th className="px-3 py-2 text-left">備考</th>{userId && <th />}</tr>
              </thead>
              <tbody className="block divide-y divide-gray-100 md:table-row-group">
                {data.records.length === 0 && <tr className="block md:table-row"><td colSpan={userId ? 7 : 6} className="block px-3 py-8 text-center text-gray-500 md:table-cell">この月の記録はありません</td></tr>}
                {data.records.map(r => {
                  const inProgress = !!r.clock_in_at && !r.clock_out_at;
                  const hasNote = r.edited || !!r.note;
                  return (
                  <tr key={r.id} className="grid grid-cols-12 items-center gap-x-3 gap-y-1 px-3 py-3 md:table-row md:p-0">
                    <td className="col-span-8 col-start-1 row-start-1 text-sm font-semibold text-gray-900 md:table-cell md:px-3 md:py-2 md:font-normal md:whitespace-nowrap">{dateLabel(r.work_date)}</td>
                    <td className="col-span-4 col-start-1 row-start-2 md:table-cell md:px-3 md:py-2 md:text-right md:whitespace-nowrap">
                      <span className="block text-[11px] leading-tight text-gray-500 md:hidden">出勤</span>
                      <span className="tabular-nums">{fmtTime(r.clock_in_at)}</span>
                    </td>
                    <td className="col-span-4 col-start-5 row-start-2 text-right md:table-cell md:px-3 md:py-2 md:text-right md:whitespace-nowrap">
                      <span className="block text-[11px] leading-tight text-gray-500 md:hidden">退勤</span>
                      {inProgress ? <span className="text-emerald-600">勤務中</span> : <span className="tabular-nums">{fmtTime(r.clock_out_at)}</span>}
                    </td>
                    <td className="col-span-4 col-start-9 row-start-2 text-right md:table-cell md:px-3 md:py-2 md:text-right md:whitespace-nowrap">
                      <span className="block text-[11px] leading-tight text-gray-500 md:hidden">休憩</span>
                      <span className="tabular-nums">{r.break_minutes ? `${r.break_minutes}分` : '–'}</span>
                    </td>
                    <td className="col-span-4 col-start-9 row-start-1 text-right md:table-cell md:px-3 md:py-2 md:text-right md:whitespace-nowrap">
                      <span className="block text-[11px] leading-tight text-gray-500 md:hidden">実働</span>
                      <span className="text-base font-bold tabular-nums md:text-sm md:font-medium">{fmtMin(r.worked_minutes)}</span>
                    </td>
                    <td className={`${hasNote ? 'col-span-12 col-start-1 row-start-3' : 'hidden md:table-cell'} px-0 text-xs text-gray-500 md:table-cell md:px-3 md:py-2 md:text-sm md:whitespace-normal md:min-w-32 md:break-words`}>
                      {r.edited && <span className="mr-1 inline-block rounded-sm bg-amber-50 px-1 text-amber-700">修正済</span>}
                      <span className="wrap-break-word">{r.note}</span>
                    </td>
                    {userId && (
                      <td className="col-span-12 col-start-1 row-start-4 flex justify-end gap-1 md:table-cell md:px-3 md:py-2 md:text-right md:whitespace-nowrap">
                        <button type="button" className={`${textAction} text-blue-600`} onClick={() => { setEditError(null); setEdit({ id: r.id, work_date: r.work_date, in: toJstInput(r.clock_in_at), out: toJstInput(r.clock_out_at), brk: String(r.break_minutes), note: r.note || '' }); }}>修正</button>
                        <button type="button" className={`${textAction} text-red-600`} onClick={() => remove(r.id)}>削除</button>
                      </td>
                    )}
                  </tr>
                )})}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-gray-500">休憩を打刻しなかった6時間以上の勤務は、自動で{data.settings.auto_break_minutes}分の休憩を差し引いて表示します（管理者が設定できます）。</p>
        </>
      )}

      {edit && (
        <Modal title="勤怠の追加・修正" onClose={() => setEdit(null)}>
          <div className="space-y-3">
            <div><label className="text-xs text-gray-600" htmlFor="att-date">日付</label><input id="att-date" type="date" className={inp} value={edit.work_date} disabled={!!edit.id} onChange={e => setEdit({ ...edit, work_date: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-2">
              <div><label className="text-xs text-gray-600" htmlFor="att-in">出勤</label><input id="att-in" type="datetime-local" className={inp} value={edit.in} onChange={e => setEdit({ ...edit, in: e.target.value })} /></div>
              <div><label className="text-xs text-gray-600" htmlFor="att-out">退勤</label><input id="att-out" type="datetime-local" className={inp} value={edit.out} onChange={e => setEdit({ ...edit, out: e.target.value })} /></div>
            </div>
            <div><label className="text-xs text-gray-600" htmlFor="att-break">休憩（分）</label><input id="att-break" type="number" min={0} className={inp} value={edit.brk} onChange={e => setEdit({ ...edit, brk: e.target.value })} /></div>
            <div><label className="text-xs text-gray-600" htmlFor="att-note">備考（修正理由など）</label><input id="att-note" className={inp} value={edit.note} onChange={e => setEdit({ ...edit, note: e.target.value })} /></div>
          </div>
          <div className={modalFooter}>
            {editError && <p role="alert" className="w-full rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{editError}</p>}
            <button type="button" className={btn} onClick={() => setEdit(null)}>閉じる</button><button type="button" className={btnPrimary} onClick={saveEdit}>保存</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
