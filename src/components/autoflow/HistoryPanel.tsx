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
  if (!rows) return <p className="text-sm text-ink-3">読み込み中…</p>;
  if (loadError) return (
    <div className="rounded-xl border border-line bg-panel px-4 py-10 text-center" role="alert">
      <p className="text-sm text-alert">送信履歴を読み込めませんでした。時間をおいてもう一度お試しください。</p>
      <button type="button" onClick={() => { setRows(null); void load(); }} className="mt-3 inline-flex min-h-10 items-center rounded-lg border border-edge bg-panel px-3 py-1.5 text-sm text-ink-2 hover:bg-side md:min-h-0">再読み込み</button>
    </div>
  );
  if (rows.length === 0) return <p className="rounded-xl border border-dashed border-line bg-panel px-4 py-8 text-center text-sm text-ink-3">まだ自動で送った通知はありません</p>;
  const delivery = (r: Row) => <span className={`shrink-0 rounded-sm px-1.5 py-0.5 text-[11px] ${r.delivered ? 'bg-ok-soft text-ok' : 'bg-wait-soft text-wait'}`}>{r.delivered ? 'Mattermost' : 'アプリ内のみ'}</span>;
  return (
    <div>
      {/* Phones: one compact card per notice instead of a sideways-scrolling table */}
      <ul className="space-y-1.5 md:hidden">
        {rows.map(r => (
          <li key={r.id} className="rounded-xl border border-line bg-panel p-3 text-sm">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-ink-3">{jstTime(r.created_at)}</span>
              <span className="rounded-sm bg-mark-soft px-1.5 py-0.5 text-mark">{RULE_LABEL[r.rule] ?? r.rule}</span>
              <span className="rounded-sm bg-soft px-1.5 py-0.5 text-ink-2">{STAGE_LABEL[r.stage] ?? r.stage}</span>
              <span className="ml-auto">{delivery(r)}</span>
            </div>
            <div className="mt-1 text-sm font-medium text-ink">{r.user_name}</div>
            <div className="mt-0.5 text-xs text-ink-2 wrap-break-word">{r.title}</div>
          </li>
        ))}
      </ul>
      <div className="card hidden overflow-hidden md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[560px]">
            <thead className="bg-side border-b border-line">
              <tr>{['日時', '流れ', '段階', '宛先', '内容', '届き方'].map(h => <th key={h} className="text-left px-3 py-2 text-xs font-semibold text-ink-3 whitespace-nowrap">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map(r => (
                <tr key={r.id}>
                  <td className="px-3 py-2 text-xs text-ink-3 whitespace-nowrap">{jstTime(r.created_at)}</td>
                  <td className="px-3 py-2 text-xs whitespace-nowrap">{RULE_LABEL[r.rule] ?? r.rule}</td>
                  <td className="px-3 py-2 text-xs whitespace-nowrap">{STAGE_LABEL[r.stage] ?? r.stage}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{r.user_name}</td>
                  <td className="px-3 py-2 text-xs text-ink-2">{r.title}</td>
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
