'use client';
import { useState } from 'react';
import { yen } from '@/components/work/ui';

export type TransferSummary = { who: string; bank: string; last4: string; amount: number; items: { what: string; amount: number }[] };
export type PreviewData = { count: number; source_count: number | null; total: number; transfers: TransferSummary[] };

/** One transfer: who gets how much, and (when several lines were merged) what it is made of. */
function TransferRow({ t }: { t: TransferSummary }) {
  return (
    <li className="rounded-lg border border-gray-200 bg-white px-3 py-2" data-testid="transfer-row">
      <div className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 text-sm font-medium text-gray-900 wrap-break-word">{t.who}</span>
        <b className="tabular-nums text-sm" data-testid="transfer-amount">{yen(t.amount)}</b>
      </div>
      <div className="text-[11px] text-gray-500">{t.bank} ****{t.last4}</div>
      {t.items.length > 1 && (
        <ul className="mt-1 space-y-0.5 border-l-2 border-blue-100 pl-2 text-xs text-gray-600">
          {t.items.map((i, n) => <li key={n} className="flex gap-2"><span className="min-w-0 flex-1 wrap-break-word">{i.what}</span><span className="tabular-nums">{yen(i.amount)}</span></li>)}
        </ul>
      )}
    </li>
  );
}

/**
 * What a file pays, transfer by transfer. The merged transfers (several lines to one account) are listed first with
 * their breakdown, so the person sees how much each one will receive; the single ones are behind 「すべて見る」.
 * `all`: list every transfer from the start (the breakdown of a file already made).
 */
export default function TransferPreview({ data, all = false }: { data: PreviewData; all?: boolean }) {
  const merged = data.transfers.filter(t => t.items.length > 1);
  // Show every transfer straight away when there is nothing merged; only collapse single transfers behind the toggle when merged ones exist.
  const [open, setOpen] = useState(all);
  const showAll = open || merged.length === 0;
  const saved = data.source_count != null ? data.source_count - data.count : 0;
  const shown = showAll ? data.transfers : merged;
  return (
    <div className="space-y-2" data-testid="transfer-preview">
      <p className="text-sm text-gray-700" data-testid="transfer-preview-count">
        {saved > 0
          ? <>明細 {data.source_count}件を、振込 <b>{data.count}件</b>にまとめます（振込が{saved}件減ります）。</>
          : <>振込 <b>{data.count}件</b>。</>}
        合計 <b className="tabular-nums">{yen(data.total)}</b>
      </p>
      {merged.length > 0 && !showAll && <p className="text-xs text-gray-500">同じ口座にまとめて振り込む人（{merged.length}人）:</p>}
      {shown.length > 0 && <ul className="max-h-72 space-y-1.5 overflow-y-auto">{shown.map((t, i) => <TransferRow key={i} t={t} />)}</ul>}
      {!all && merged.length > 0 && data.transfers.length > merged.length && (
        <button type="button" className="inline-flex min-h-10 items-center text-xs text-blue-600 hover:underline md:min-h-0" onClick={() => setOpen(o => !o)}>
          {open ? 'まとめた振込だけを見る' : `すべての振込を見る（${data.transfers.length}件）`}
        </button>
      )}
    </div>
  );
}
