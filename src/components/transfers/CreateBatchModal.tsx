'use client';
import { useEffect, useState } from 'react';
import { Modal, api, btn, btnPrimary, inp, yen } from '@/components/work/ui';
import { todayJst } from '@/components/payments/shared';
import TransferPreview, { type PreviewData } from './TransferPreview';

type Problem = { id: string; label: string; reason: string };

// Asks for the 振込指定日 and makes the 全銀 file. If any line can't go into the file, nothing is made and every problem is listed.
// 「同じ口座への振込を合算する」 (on at first) makes lines to the same account one transfer, so one fee is paid; the
// preview below shows, before anything is made, how much each person will receive and what it is made of.
export default function CreateBatchModal({ kind, ids, items, total, hasBatched, suggestedDate, onClose, onCreated }: {
  kind: 'payment' | 'payroll' | 'monthly'; ids: string[]; items?: { type: string; ids: string[] }[]; total: number; hasBatched: boolean; suggestedDate?: string; onClose: () => void; onCreated: (batchId: string, fileName: string) => void;
}) {
  // the statements' own pay date (set from 締め日・振込日) when it is still ahead; otherwise today
  const [date, setDate] = useState(suggestedDate && suggestedDate >= todayJst() ? suggestedDate : todayJst());
  const [category, setCategory] = useState<'11' | '12'>('11');
  const [force, setForce] = useState(false);
  const [merge, setMerge] = useState(true);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const source = { kind, ids: kind === 'monthly' ? [] : ids, ...(kind === 'monthly' ? { items } : {}), force, merge };
  const sourceKey = JSON.stringify(source);
  useEffect(() => {
    let live = true;
    setPreview(null);
    api('/api/transfers/batches/preview', 'POST', JSON.parse(sourceKey)).then(async res => {
      if (!live || !res.ok) return;
      const p = await res.json();
      if (!live) return;
      setPreview(p);
      setProblems(p.problems ?? []);
    }).catch(() => {});
    return () => { live = false; };
  }, [sourceKey]);

  async function create() {
    setBusy(true); setError(''); setProblems([]);
    try {
      const res = await api('/api/transfers/batches', 'POST', { ...source, transfer_date: date, ...(kind === 'payroll' ? { category } : {}) });
      if (res.ok) { const b = await res.json(); onCreated(b.id, b.file_name); return; }
      const e = await res.json().catch(() => ({}));
      if (e.problems) setProblems(e.problems);
      else if (e.error === 'zengin_settings') setError(e.message);
      else setError('全銀データを作れませんでした。振込指定日は今日から60日以内で指定してください');
    } finally { setBusy(false); }
  }

  return (
    <Modal title={kind === 'monthly' ? '振込を承認して確定' : '全銀データを作成'} onClose={onClose}>
      <p className="text-sm text-gray-700 mb-3">{ids.length}件・合計 <b className="tabular-nums">{yen(total)}</b>{kind === 'monthly' ? ' を、1つの総合振込データにまとめます。' : ` の${kind === 'payroll' ? '給与' : '総合'}振込データを作ります。`}</p>
      {kind === 'monthly' && <p className="text-xs text-gray-500 mb-3">「承認して確定」を押すと、全銀データができて、ダウンロードできるようになります。確定のあとは、同じ明細をもう一度ファイルにするのに「作成済みも含める」が要ります。（「振込の確定の通知」をオートフローでONにしていると、振り込まれる人にMattermostで知らせます）</p>}
      <div className="space-y-3">
        <div><label className="text-xs text-gray-600">振込指定日（銀行が振り込む日）</label><input type="date" className={inp} value={date} min={todayJst()} onChange={e => setDate(e.target.value)} /></div>
        {kind === 'payroll' && (
          <div><label className="text-xs text-gray-600">種別</label>
            <select className={inp} value={category} onChange={e => setCategory(e.target.value as '11' | '12')}><option value="11">給与振込</option><option value="12">賞与振込</option></select></div>
        )}
        <label className="flex cursor-pointer items-start gap-2 rounded-lg bg-blue-50 px-3 py-2.5 text-xs text-blue-900">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-blue-600" checked={merge} onChange={e => setMerge(e.target.checked)} data-testid="merge-transfers" />
          <span>同じ口座への振込を合算する（同じ人の給与と経費の立替金などを1回の振込にして、振込手数料を減らします）</span>
        </label>
        {preview ? <TransferPreview data={preview} /> : <p className="text-xs text-gray-400">振込の内容を計算しています…</p>}
        {hasBatched && (
          <label className="flex cursor-pointer items-start gap-2 rounded-lg bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
            <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-amber-600" checked={force} onChange={e => setForce(e.target.checked)} />
            <span>作成済みの全銀データに含まれる分も含める（銀行にまだ送っていない場合だけ。二重に振り込まないよう注意してください）</span>
          </label>
        )}
        {error && <p role="alert" className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
        {problems.length > 0 && (
          <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 space-y-1" role="alert">
            <p className="font-medium">次の{problems.length}件を直すまで、全銀データは作れません（一部だけのデータは作りません）</p>
            <ul className="list-disc pl-5 text-xs space-y-0.5">{problems.map(p => <li key={p.id}><b>{p.label}</b>: {p.reason}</li>)}</ul>
          </div>
        )}
      </div>
      <div className="sticky -bottom-4 z-10 -mx-4 mt-4 -mb-[calc(env(safe-area-inset-bottom)+1rem)] flex justify-end gap-2 border-t border-gray-100 bg-white px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3 md:-mb-4 md:pb-3"><button className={`${btn} min-h-10 md:min-h-0`} onClick={onClose}>閉じる</button><button className={`${btnPrimary} min-h-10 md:min-h-0`} disabled={busy || !date} onClick={create}>{busy ? (kind === 'monthly' ? '確定中…' : '作成中…') : (kind === 'monthly' ? '承認して確定' : '作成する')}</button></div>
    </Modal>
  );
}
