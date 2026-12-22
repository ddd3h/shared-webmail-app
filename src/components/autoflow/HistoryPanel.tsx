'use client';
import { useCallback, useEffect, useState } from 'react';
import { RULE_LABEL, STAGE_LABEL, jstTime } from './labels';

type Row = { id: string; rule: string; stage: string; title: string; delivered: boolean; created_at: string; user_name: string };

// 自動で送った通知の履歴（新しい順）。Mattermostに届かなかったものは「アプリ内のみ」。
export default function HistoryPanel({ refreshKey }: { refreshKey: number }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const r = await fetch('/api/autoflow/notices');
      if (!r.ok) throw new Error('failed');
      setRows((await r.json()).items ?? []);
    } catch {
      setRows([]);
      setLoadError(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load, refreshKey]);
  if (!rows) return <p className="text-sm text-gray-400">読み込み中…</p>;
  if (loadError) return (
    <div className="rounded-xl border border-gray-200 bg-white px-4 py-10 text-center" role="alert">
      <p className="text-sm text-red-700">送信履歴を読み込めませんでした。時間をおいてもう一度お試しください。</p>
      <button type="button" onClick={() => { setRows(null); void load(); }} className="mt-3 inline-flex min-h-10 items-center rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 md:min-h-0">再読み込み</button>
    </div>
  );
  if (rows.length === 0) return <p className="rounded-xl border border-dashed border-gray-200 bg-white px-4 py-8 text-center text-sm text-gray-400">まだ自動で送った通知はありません</p>;
  const delivery = (r: Row) => <span className={`shrink-0 rounded-sm px-1.5 py-0.5 text-[11px] ${r.delivered ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{r.delivered ? 'Mattermost' : 'アプリ内のみ'}</span>;
  return (
    <div>
      {/* Phones: one compact card per notice instead of a sideways-scrolling table */}
      <ul className="space-y-1.5 md:hidden">
        {rows.map(r => (
          <li key={r.id} className="rounded-xl border border-gray-200 bg-white p-3 text-sm">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-gray-500">{jstTime(r.created_at)}</span>
              <span className="rounded-sm bg-blue-50 px-1.5 py-0.5 text-blue-700">{RULE_LABEL[r.rule] ?? r.rule}</span>
              <span className="rounded-sm bg-gray-100 px-1.5 py-0.5 text-gray-600">{STAGE_LABEL[r.stage] ?? r.stage}</span>
              <span className="ml-auto">{delivery(r)}</span>
            </div>
            <div className="mt-1 text-sm font-medium text-gray-900">{r.user_name}</div>
            <div className="mt-0.5 text-xs text-gray-600 wrap-break-word">{r.title}</div>
          </li>
        ))}
      </ul>
      <div className="card hidden overflow-hidden md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[560px]">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>{['日時', '流れ', '段階', '宛先', '内容', '届き方'].map(h => <th key={h} className="text-left px-3 py-2 text-xs font-semibold text-gray-500 whitespace-nowrap">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map(r => (
                <tr key={r.id}>
                  <td className="px-3 py-2 text-xs text-gray-500 whitespace-nowrap">{jstTime(r.created_at)}</td>
                  <td className="px-3 py-2 text-xs whitespace-nowrap">{RULE_LABEL[r.rule] ?? r.rule}</td>
                  <td className="px-3 py-2 text-xs whitespace-nowrap">{STAGE_LABEL[r.stage] ?? r.stage}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{r.user_name}</td>
                  <td className="px-3 py-2 text-xs text-gray-600">{r.title}</td>
                  <td className="px-3 py-2 text-xs whitespace-nowrap">{delivery(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
