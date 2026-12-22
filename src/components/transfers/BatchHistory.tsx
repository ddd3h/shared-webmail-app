'use client';
import { useCallback, useEffect, useState } from 'react';
import { Modal, Notice, api, btn, btnPrimary, inp, yen } from '@/components/work/ui';
import { todayJst } from '@/components/payments/shared';
import { CATEGORY_LABEL, type CategoryCode } from '@/lib/zengin';
import TransferPreview, { type PreviewData } from './TransferPreview';

type Batch = {
  id: string; kind: 'payment' | 'payroll' | 'monthly'; category_code: CategoryCode; transfer_date: string; item_count: number; source_count: number | null; total_amount: number;
  file_name: string; created_at: string; paid_at: string | null; creator: string | null; downloaded: boolean;
};
type Problem = { id: string; label: string; reason: string };

const kindLabel = (b: Batch) => (b.kind === 'payroll' ? '給与' : b.kind === 'monthly' ? '月次まとめ' : '支払');
/** 「振込 9件（明細 12件を合算）」 when transfers were merged; otherwise the count as before. */
const countLabel = (b: Batch) =>
  b.source_count != null && b.source_count > b.item_count ? `${kindLabel(b)} 振込 ${b.item_count}件（明細 ${b.source_count}件を合算）` : `${kindLabel(b)} ${b.item_count}件`;

/** The breakdown saved with a file: who receives how much, and what each merged transfer is made of. */
function Breakdown({ batch, onClose }: { batch: Batch; onClose: () => void }) {
  const [data, setData] = useState<(PreviewData & { summary: PreviewData['transfers'] | null }) | null>(null);
  useEffect(() => {
    fetch(`/api/transfers/batches/${batch.id}`).then(r => (r.ok ? r.json() : null)).then(d => d && setData({ ...d, transfers: d.summary ?? [] })).catch(() => {});
  }, [batch.id]);
  return (
    <Modal title="振込の内訳" onClose={onClose}>
      {!data ? <p className="text-sm text-gray-400">読み込み中…</p>
        : data.summary ? <TransferPreview data={data} all />
        : <p className="text-sm text-gray-600">このデータは、内訳を残す前に作られたため、内訳がありません。</p>}
      <div className="sticky -bottom-4 z-10 -mx-4 mt-4 -mb-[calc(env(safe-area-inset-bottom)+1rem)] flex justify-end gap-2 border-t border-gray-100 bg-white px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3 md:-mb-4 md:pb-3"><button className={`${btn} min-h-10 md:min-h-0`} onClick={onClose}>閉じる</button></div>
    </Modal>
  );
}

/**
 * Makes the chosen files (not paid yet) again as ONE file, merging transfers to the same account. The old files are
 * deleted, so the person must say none of them went to the bank (a file uploaded twice would be paid twice).
 */
function RebuildModal({ batches, onClose, onDone }: { batches: Batch[]; onClose: () => void; onDone: (text: string) => void }) {
  const first = batches.map(b => b.transfer_date).sort()[0];
  const [date, setDate] = useState(first && first >= todayJst() ? first : todayJst());
  const [merge, setMerge] = useState(true);
  const [notSent, setNotSent] = useState(false);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ids = batches.map(b => b.id);
  const idsKey = ids.join(',');
  const downloaded = batches.filter(b => b.downloaded).length;

  useEffect(() => {
    let live = true;
    setPreview(null); setError('');
    api('/api/transfers/batches/preview', 'POST', { batch_ids: idsKey.split(','), merge }).then(async res => {
      if (!live) return;
      const p = await res.json().catch(() => ({}));
      if (!res.ok) { setError(p.message || 'データを読み込めませんでした。画面を開き直してください'); return; }
      setPreview(p); setProblems(p.problems ?? []);
    }).catch(() => {});
    return () => { live = false; };
  }, [idsKey, merge]);

  async function rebuild() {
    setBusy(true); setError(''); setProblems([]);
    try {
      const res = await api('/api/transfers/batches/rebuild', 'POST', { batch_ids: ids, merge, transfer_date: date, confirm_not_sent: true });
      if (res.ok) { const b = await res.json(); onDone(`作り直しました（${b.file_name}）。振込 ${b.count}件・${yen(b.total)}。新しいデータをダウンロードして銀行に送ってください`); return; }
      const e = await res.json().catch(() => ({}));
      if (e.problems) setProblems(e.problems);
      else setError(e.message || '作り直せませんでした。振込指定日は今日から60日以内で指定してください');
    } finally { setBusy(false); }
  }

  return (
    <Modal title="合算して作り直す" onClose={onClose}>
      <p className="text-sm text-gray-700 mb-3">選んだ{batches.length}件の全銀データを、1つのデータに作り直します。元のデータは消えます。</p>
      <div className="space-y-3">
        <div><label className="text-xs text-gray-600">振込指定日（銀行が振り込む日）</label><input type="date" className={inp} value={date} min={todayJst()} onChange={e => setDate(e.target.value)} /></div>
        <label className="flex cursor-pointer items-start gap-2 rounded-lg bg-blue-50 px-3 py-2.5 text-xs text-blue-900">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-blue-600" checked={merge} onChange={e => setMerge(e.target.checked)} data-testid="rebuild-merge" />
          <span>同じ口座への振込を合算する（振込手数料を減らします）</span>
        </label>
        {preview ? <TransferPreview data={preview} /> : !error && <p className="text-xs text-gray-400">振込の内容を計算しています…</p>}
        <label className="flex cursor-pointer items-start gap-2 rounded-lg bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-amber-600" checked={notSent} onChange={e => setNotSent(e.target.checked)} data-testid="rebuild-not-sent" />
          <span>
            元のデータは、どれもまだ銀行に送っていません（送ったあとに作り直すと、二重に振り込まれます）
            {downloaded > 0 && <b className="block mt-0.5">このうち{downloaded}件はダウンロード済みです。銀行の画面で、取り込んでいないことを確かめてください。</b>}
          </span>
        </label>
        {error && <p role="alert" className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
        {problems.length > 0 && (
          <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 space-y-1" role="alert">
            <p className="font-medium">次の{problems.length}件を直すまで、作り直せません（元のデータはそのままです）</p>
            <ul className="list-disc pl-5 text-xs space-y-0.5">{problems.map(p => <li key={p.id}><b>{p.label}</b>: {p.reason}</li>)}</ul>
          </div>
        )}
      </div>
      <div className="sticky -bottom-4 z-10 -mx-4 mt-4 -mb-[calc(env(safe-area-inset-bottom)+1rem)] flex justify-end gap-2 border-t border-gray-100 bg-white px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3 md:-mb-4 md:pb-3">
        <button className={`${btn} min-h-10 md:min-h-0`} onClick={onClose}>閉じる</button>
        <button className={`${btnPrimary} min-h-10 md:min-h-0`} disabled={busy || !date || !notSent || !preview || problems.length > 0} onClick={rebuild}>{busy ? '作り直し中…' : '作り直す'}</button>
      </div>
    </Modal>
  );
}

export default function BatchHistory({ refreshKey }: { refreshKey: number }) {
  const [items, setItems] = useState<Batch[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [pay, setPay] = useState<Batch | null>(null);
  const [payDate, setPayDate] = useState(todayJst());
  const [cancel, setCancel] = useState<Batch | null>(null);
  const [detail, setDetail] = useState<Batch | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [rebuilding, setRebuilding] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const res = await fetch('/api/transfers/batches');
      if (!res.ok) throw new Error('failed');
      setItems((await res.json()).items);
      setPicked(new Set());
    } catch {
      setLoadError(true);
    }
  }, []);
  useEffect(() => { load(); }, [load, refreshKey]);
  function flash(type: 'success' | 'error', text: string) { setMsg({ type, text }); setTimeout(() => setMsg(null), 6000); }

  async function markPaid() {
    if (!pay) return;
    setBusy(true);
    try {
      const res = await api(`/api/transfers/batches/${pay.id}/mark-paid`, 'POST', { paid_date: payDate });
      if (res.ok) { const d = await res.json(); flash('success', `${d.paid}件を${pay.kind === 'payroll' ? '支払済' : '振込済'}にしました`); }
      else flash('error', res.status === 409 ? 'すでに処理済みです' : '処理に失敗しました');
      setPay(null); load();
    } finally { setBusy(false); }
  }
  async function doCancel() {
    if (!cancel) return;
    setBusy(true);
    try {
      const res = await api(`/api/transfers/batches/${cancel.id}`, 'DELETE');
      flash(res.ok ? 'success' : 'error', res.ok ? '取り消しました。対象は再び選べるようになります' : '取り消せませんでした（すでに振込済みの可能性があります）');
      setCancel(null); load();
    } finally { setBusy(false); }
  }

  if (!items) return loadError ? (
    <div className="rounded-xl border border-gray-200 bg-white px-4 py-10 text-center" role="alert">
      <p className="text-sm text-red-700">作成履歴を読み込めませんでした。時間をおいてもう一度お試しください。</p>
      <button type="button" onClick={() => { setItems(null); void load(); }} className={`${btn} mt-3 min-h-10 md:min-h-0`}>再読み込み</button>
    </div>
  ) : <p className="text-sm text-gray-400">読み込み中…</p>;
  const open = items.filter(b => !b.paid_at);
  const togglePick = (id: string) => setPicked(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  return (
    <div className="space-y-3">
      <Notice msg={msg} />
      {items.length === 0 && <div className="rounded-xl border border-dashed border-gray-200 bg-white px-4 py-10 text-center"><p className="text-sm text-gray-500">まだ全銀データを作成していません</p><p className="mt-1 text-xs text-gray-400">「月次まとめ」「給与の振込」「支払の振込」で作ったデータを、ここからダウンロード・振込済の記録ができます</p></div>}
      {open.length > 0 && (
        <div className="flex flex-col gap-2 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600 sm:flex-row sm:flex-wrap sm:items-center">
          <span className="min-w-0 flex-1">銀行に送る前のデータは、選んで1つにまとめ直せます（同じ口座への振込を合算して、振込手数料を減らせます）</span>
          <button className={`${btnPrimary} min-h-10 w-full md:min-h-0 sm:w-auto`} disabled={picked.size === 0} onClick={() => setRebuilding(true)} data-testid="rebuild-open">選んだ{picked.size}件を合算して作り直す…</button>
        </div>
      )}
      {items.map(b => (
        <div key={b.id} className="rounded-xl border border-gray-200 bg-white p-3 space-y-2" data-testid="batch-row">
          <div className="flex flex-wrap items-center gap-2">
            {!b.paid_at && <label className="-m-2 flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-gray-50"><input type="checkbox" className="h-5 w-5 accent-blue-600" checked={picked.has(b.id)} onChange={() => togglePick(b.id)} aria-label={`${b.file_name} を選ぶ`} /></label>}
            <span className="rounded-sm bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-700">{CATEGORY_LABEL[b.category_code] ?? b.category_code}</span>
            <span className="text-sm font-medium text-gray-900" data-testid="batch-count">{countLabel(b)}</span>
            <span className="text-sm font-bold tabular-nums">{yen(b.total_amount)}</span>
            <div className="flex-1" />
            {b.paid_at
              ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] text-emerald-700">{b.paid_at} 振込済</span>
              : <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] text-blue-700">銀行へ送付待ち{b.downloaded ? '（ダウンロード済み）' : ''}</span>}
          </div>
          <div className="text-xs text-gray-500 wrap-break-word">振込指定日 {b.transfer_date} ・ 作成 {new Date(b.created_at).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}{b.creator ? `（${b.creator}）` : ''} ・ <span className="break-all font-mono">{b.file_name}</span></div>
          <div className="flex flex-wrap gap-2">
            <a className={`${btn} inline-flex min-h-10 items-center justify-center md:min-h-0`} href={`/api/transfers/batches/${b.id}/download`} download>ダウンロード</a>
            {b.source_count != null && <button className={`${btn} min-h-10 md:min-h-0`} onClick={() => setDetail(b)}>内訳</button>}
            {!b.paid_at && <button className={`${btnPrimary} min-h-10 md:min-h-0`} onClick={() => { setPayDate(todayJst()); setPay(b); }}>振込済にする</button>}
            {!b.paid_at && <button className={`${btn} min-h-10 md:min-h-0`} onClick={() => setCancel(b)}>取り消す</button>}
          </div>
        </div>
      ))}
      {pay && (
        <Modal title="振込済にする" onClose={() => setPay(null)}>
          <p className="text-sm text-gray-700 mb-3">{pay.item_count}件・合計 <b className="tabular-nums">{yen(pay.total_amount)}</b> を一括で{pay.kind === 'payroll' ? '支払済' : '振込済'}にします。銀行にデータを送り、振込が実行されたことを確認してから記録してください。
            {(pay.kind === 'payroll' || pay.kind === 'monthly') && ' 給与明細に合算した経費の立替金も、あわせて精算済みになります。'}{pay.kind === 'monthly' && ' 振込申請は振込済、経費の立替金は返金済になります。'}</p>
          <div><label className="text-xs text-gray-600">振込日</label><input type="date" className={inp} value={payDate} onChange={e => setPayDate(e.target.value)} /></div>
          <div className="sticky -bottom-4 z-10 -mx-4 mt-4 -mb-[calc(env(safe-area-inset-bottom)+1rem)] flex justify-end gap-2 border-t border-gray-100 bg-white px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3 md:-mb-4 md:pb-3"><button className={`${btn} min-h-10 md:min-h-0`} onClick={() => setPay(null)}>閉じる</button><button className={`${btnPrimary} min-h-10 md:min-h-0`} disabled={busy || !payDate} onClick={markPaid}>記録する</button></div>
        </Modal>
      )}
      {detail && <Breakdown batch={detail} onClose={() => setDetail(null)} />}
      {rebuilding && (
        <RebuildModal batches={items.filter(b => picked.has(b.id) && !b.paid_at)} onClose={() => setRebuilding(false)}
          onDone={text => { setRebuilding(false); flash('success', text); load(); }} />
      )}
      {cancel && (
        <Modal title="全銀データを取り消す" onClose={() => setCancel(null)}>
          <p className="text-sm text-gray-700">{cancel.item_count}件・{yen(cancel.total_amount)} のデータを取り消します。すでに銀行へ送ったファイルは取り消せないので、未送付の場合だけ行ってください。</p>
          <div className="sticky -bottom-4 z-10 -mx-4 mt-4 -mb-[calc(env(safe-area-inset-bottom)+1rem)] flex justify-end gap-2 border-t border-gray-100 bg-white px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3 md:-mb-4 md:pb-3"><button className={`${btn} min-h-10 md:min-h-0`} onClick={() => setCancel(null)}>閉じる</button><button className={`${btnPrimary} min-h-10 md:min-h-0`} disabled={busy} onClick={doCancel}>取り消す</button></div>
        </Modal>
      )}
    </div>
  );
}
