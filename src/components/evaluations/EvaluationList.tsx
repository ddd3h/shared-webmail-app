'use client';
import { useCallback, useEffect, useState } from 'react';
import EvaluationForm from './EvaluationForm';
import { STAGE_LABEL, STAGE_STYLE, type Row } from './types';

const EMPTY = { mine: '自分の評価はまだありません。評価期間が始まると、ここに自己評価の入力欄が出ます。', team: '評価を担当している人はいません。', all: '評価はまだありません。' };

// A list of evaluation forms (about me / of my team / everybody's) that opens a form on click.
export default function EvaluationList({ scope, cycleId, refreshKey = 0, onChanged }: { scope: 'mine' | 'team' | 'all'; cycleId?: string; refreshKey?: number; onChanged?: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const res = await fetch(`/api/evaluations?scope=${scope}${cycleId ? `&cycle_id=${cycleId}` : ''}`);
      if (!res.ok) throw new Error('failed');
      setRows((await res.json()).items ?? []);
    } catch {
      setRows([]);
      setLoadError(true);
    }
  }, [scope, cycleId]);
  useEffect(() => { load(); }, [load, refreshKey]);

  if (!rows) {
    return (
      <div className="space-y-2" aria-busy="true" aria-label="評価を読み込み中">
        <div className="h-16 animate-pulse rounded-xl border border-gray-200 bg-white" />
        <div className="h-16 animate-pulse rounded-xl border border-gray-200 bg-white" />
      </div>
    );
  }
  if (loadError) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white px-4 py-8 text-center" role="alert">
        <p className="text-sm text-red-700">評価を読み込めませんでした。時間をおいてもう一度お試しください。</p>
        <button type="button" onClick={() => void load()} className="btn btn-secondary btn-sm mt-3 max-md:min-h-10 max-md:h-10">再読み込み</button>
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-gray-200 bg-white px-4 py-10 text-center">
        <p className="text-sm text-gray-500">{EMPTY[scope]}</p>
      </div>
    );
  }
  return (
    <>
      <ul className="space-y-2">
        {rows.map(r => (
          <li key={r.id}>
            <button onClick={() => setOpenId(r.id)} className="flex w-full items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 text-left transition-colors hover:border-gray-300 hover:bg-gray-50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-sm font-medium text-gray-900">{scope === 'mine' ? r.cycle.name : r.user.name}</span>
                  {r.unit && <span className="rounded-sm bg-gray-100 px-1.5 py-0.5 text-[11px] font-normal text-gray-600">{r.unit.name}</span>}
                </div>
                <div className="mt-0.5 text-xs text-gray-500">{scope === 'mine' ? `評価者: ${r.evaluator?.name ?? '未設定'}` : `${r.cycle.name} ・ 評価者: ${r.evaluator?.name ?? '未設定'}`}</div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {r.grade && <span className="text-lg font-bold text-gray-900" aria-label={`等級 ${r.grade}`}>{r.grade}</span>}
                <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${STAGE_STYLE[r.stage]}`}>{STAGE_LABEL[r.stage]}</span>
              </div>
            </button>
          </li>
        ))}
      </ul>
      {openId && <EvaluationForm id={openId} onClose={() => setOpenId(null)} onChanged={() => { load(); onChanged?.(); }} />}
    </>
  );
}
