'use client';
import { useCallback, useEffect, useState } from 'react';
import { Notice, api, btn, btnPrimary } from '@/components/work/ui';
import CycleEditor, { blankCycle, draftFromCycle, type CycleDraft } from './CycleEditor';
import EvaluationList from './EvaluationList';
import { CYCLE_LABEL, type Cycle } from './types';

const ERRORS: Record<string, string> = { no_criteria: '評価項目がありません', not_draft: '開始前の期間だけ変更できます', unfinalized: '確定していない評価があります' };
const CYCLE_STYLE: Record<Cycle['status'], string> = {
  draft: 'bg-amber-50 text-amber-700',
  open: 'bg-blue-50 text-blue-700',
  closed: 'bg-gray-100 text-gray-600',
};

// 人事の画面: 評価期間をつくる → 開始する → 進み具合を見て確定する → 終了する
export default function HrPanel() {
  const [cycles, setCycles] = useState<Cycle[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [editing, setEditing] = useState<CycleDraft | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const r = await fetch('/api/evaluations/cycles');
      if (!r.ok) throw new Error('failed');
      setCycles((await r.json()).items);
    } catch {
      setLoadError(true);
      setCycles(prev => prev ?? []);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  const bump = () => { load(); setRefresh(n => n + 1); };

  async function edit(c: Cycle) {
    const res = await fetch(`/api/evaluations/cycles/${c.id}`);
    if (res.ok) setEditing(draftFromCycle(await res.json()));
  }
  async function act(c: Cycle, path: 'open' | 'close' | '', method: string, body: unknown, ok: string) {
    const res = await api(`/api/evaluations/cycles/${c.id}${path ? `/${path}` : ''}`, method, body);
    if (res.ok) { setMsg({ type: 'success', text: ok }); if (path !== '') setSelected(c.id); bump(); return; }
    const e = await res.json().catch(() => ({}));
    if (e.error === 'unfinalized' && confirm(`確定していない評価が${e.count}件あります。このまま終了しますか？（未確定の人には結果が出ません）`)) return act(c, path, method, { force: true }, ok);
    setMsg({ type: 'error', text: ERRORS[e.error] ?? '処理できませんでした' });
  }

  if (!cycles) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="評価期間を読み込み中">
        <div className="h-4 w-72 max-w-full animate-pulse rounded bg-gray-200" />
        <div className="h-20 animate-pulse rounded-xl border border-gray-200 bg-white" />
        <div className="h-20 animate-pulse rounded-xl border border-gray-200 bg-white" />
      </div>
    );
  }
  if (loadError) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white px-4 py-10 text-center" role="alert">
        <p className="text-sm text-red-700">評価期間を読み込めませんでした。時間をおいてもう一度お試しください。</p>
        <button type="button" onClick={() => void load()} className="btn btn-secondary btn-sm mt-3 max-md:min-h-10 max-md:h-10">再読み込み</button>
      </div>
    );
  }
  const current = cycles.find(c => c.id === selected);
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2.5 md:flex-row md:items-start md:gap-3">
        <div className="min-w-0 flex-1">
          <p className="hidden text-xs text-gray-500 md:block">評価期間を作り、開始すると全員分の評価票ができます。複数の部署に所属する人には、部署ごとに1枚ずつできます。評価者は、その部署で一つ上の役職の人（評価の権限があるとき）から自動で決まります（個別に変更もできます）。</p>
          <p className="text-xs text-gray-500 md:hidden">評価期間を作り、開始すると全員分の評価票ができます。評価者は自動で決まります（個別に変更もできます）。</p>
        </div>
        <button className={`${btnPrimary} shrink-0 max-md:min-h-10 max-md:w-full sm:w-auto`} onClick={() => setEditing(blankCycle())}>＋ 評価期間を作成</button>
      </div>
      <Notice msg={msg} />
      {cycles.length === 0 && <p className="rounded-xl border border-dashed border-gray-200 bg-white px-4 py-8 text-center text-sm text-gray-500">評価期間がありません</p>}
      <ul className="space-y-2">
        {cycles.map(c => (
          <li key={c.id} className={`rounded-xl border bg-white p-3 transition-colors ${selected === c.id ? 'border-blue-300 ring-1 ring-blue-100' : 'border-gray-200'}`}>
            <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-base font-semibold text-gray-900 md:text-sm">{c.name}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${CYCLE_STYLE[c.status]}`}>{CYCLE_LABEL[c.status]}</span>
                </div>
                <p className="text-xs text-gray-500">{c.period_start} 〜 {c.period_end} ・ 項目{c.criteria_count}</p>
                {c.progress && c.status !== 'draft' && (
                  <p className="text-xs text-gray-500 tabular-nums">{c.progress.total}人中 ・ 自己評価 {c.progress.self} ・ 上長評価 {c.progress.manager} ・ 確定 {c.progress.finalized}</p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
                {c.status === 'draft' && <>
                  <button className="inline-flex min-h-10 items-center rounded-lg px-2.5 text-sm text-blue-600 transition-colors hover:bg-blue-50 md:min-h-0 md:px-0 md:hover:bg-transparent md:hover:underline" onClick={() => edit(c)}>編集</button>
                  <button className="inline-flex min-h-10 items-center rounded-lg px-2.5 text-sm text-red-600 transition-colors hover:bg-red-50 md:min-h-0 md:px-0 md:hover:bg-transparent md:hover:underline" onClick={() => confirm('削除しますか？') && act(c, '', 'DELETE', undefined, '削除しました')}>削除</button>
                  <button className={`${btnPrimary} max-md:min-h-10 max-sm:ml-auto`} onClick={() => confirm('開始すると全員分の評価票を作り、全員に通知します。開始しますか？') && act(c, 'open', 'POST', undefined, '評価期間を開始しました')}>開始する</button>
                </>}
                {c.status !== 'draft' && <button className={`${btn} max-md:min-h-10`} onClick={() => setSelected(selected === c.id ? null : c.id)}>{selected === c.id ? '閉じる' : '進み具合を見る'}</button>}
                {c.status === 'open' && <button className={`${btn} max-md:min-h-10`} onClick={() => act(c, 'close', 'POST', {}, '評価期間を終了しました')}>終了する</button>}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {current && <section aria-label={`${current.name}の評価一覧`} className="space-y-2"><h3 className="text-sm font-semibold text-gray-700">{current.name} の評価一覧</h3><EvaluationList scope="all" cycleId={current.id} refreshKey={refresh} onChanged={bump} /></section>}
      {editing && <CycleEditor initial={editing} onClose={() => setEditing(null)} onSaved={t => { setEditing(null); setMsg({ type: 'success', text: t }); bump(); }} />}
    </div>
  );
}
