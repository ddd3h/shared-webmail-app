'use client';
import { useCallback, useEffect, useState } from 'react';
import { Modal, Notice, api, btn, btnPrimary, inp, yen } from '@/components/work/ui';

type Expense = { id: string; user: { name: string }; unit?: { name: string } | null; receipts?: { id: string; filename: string }[]; title: string; category: string; amount: number; payment_method: string; expense_date: string; trip?: { id: string; destination: string; start_date: string; end_date: string } | null };
type Trip = { id: string; user: { name: string }; unit?: { name: string } | null; destination: string; purpose: string; start_date: string; end_date: string };
type Data = { allowed: boolean; expenses: Expense[]; trips: Trip[] };
type Target = { kind: 'expenses' | 'trips'; id: string; label: string };

const REVIEW_ERRORS: Record<string, string> = { not_pending: 'すでに処理されています', forbidden: 'この申請を承認する権限がありません', self_approval: '自分の申請は他の人が承認してください', comment_required: '却下の理由を入力してください' };

// 自分の役職が承認の権限を持つ部署（と配下）のメンバー（管理者は全員）の、承認待ちの経費・出張
export default function ApprovalsPage() {
  const [data, setData] = useState<Data | null>(null);
  const [reject, setReject] = useState<(Target & { comment: string }) | null>(null);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const load = useCallback(async () => { const r = await fetch('/api/approvals'); if (r.ok) setData(await r.json()); }, []);
  useEffect(() => { load(); }, [load]);

  async function review(t: Target, action: 'approve' | 'reject', comment?: string) {
    const res = await api(`/api/${t.kind}/${t.id}/review`, 'POST', { action, comment });
    if (res.ok) setMsg({ type: 'success', text: `${t.label}を${action === 'approve' ? '承認' : '却下'}しました` });
    else setMsg({ type: 'error', text: REVIEW_ERRORS[(await res.json().catch(() => ({}))).error] ?? '処理できませんでした' });
    setReject(null); load();
  }

  if (!data) return <div className="space-y-3" role="status" aria-label="読み込み中"><div className="h-7 w-40 animate-pulse rounded bg-gray-100" /><div className="h-24 animate-pulse rounded-xl border border-gray-200 bg-gray-100" /><div className="h-24 animate-pulse rounded-xl border border-gray-200 bg-gray-100" /></div>;
  const empty = data.expenses.length === 0 && data.trips.length === 0;
  const total = data.expenses.length + data.trips.length;
  const row = (t: Target, title: string, who: string, detail: string, amount?: number, extra?: React.ReactNode) => (
    <li key={`${t.kind}-${t.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-gray-200 bg-white p-3">
      <div className="min-w-0 flex-1 sm:min-w-48">
        <div className="text-xs text-gray-500">{who}</div>
        <div className="text-sm font-medium text-gray-900 wrap-break-word">{title}</div>
        <div className="text-xs text-gray-500 wrap-break-word">{detail}</div>
        {extra}
      </div>
      {amount !== undefined && <div className="shrink-0 text-base font-bold tabular-nums whitespace-nowrap">{yen(amount)}</div>}
      <div className="flex w-full justify-end gap-2 border-t border-gray-100 pt-2 sm:w-auto sm:border-0 sm:pt-0">
        <button className={`${btnPrimary} min-h-10 sm:min-h-0`} onClick={() => review(t, 'approve')}>承認</button>
        <button className={`${btn} min-h-10 sm:min-h-0`} onClick={() => setReject({ ...t, comment: '' })}>却下…</button>
      </div>
    </li>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold text-gray-900">チームの承認</h1>
          <p className="hidden md:block text-xs text-gray-500 mt-0.5">担当している部署で選ばれた、承認待ちの経費・出張</p>
        </div>
        {data.allowed && total > 0 && <span className="shrink-0 rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800">承認待ち {total}件</span>}
      </div>
      <Notice msg={msg} />
      {!data.allowed && <p className="rounded-xl border border-dashed border-gray-200 bg-white px-4 py-8 text-center text-sm text-gray-500">承認できるメンバーがいません。部署に所属していて、その部署での役職に「部下の経費・出張を承認する」権限があると、ここに表示されます。</p>}
      {data.allowed && empty && <p className="rounded-xl border border-dashed border-gray-200 bg-white px-4 py-10 text-center text-sm text-gray-400">承認待ちの申請はありません</p>}
      {data.expenses.length > 0 && (
        <section className="space-y-2"><h2 className="text-sm font-semibold text-gray-700">経費（{data.expenses.length}件）</h2>
          <ul className="space-y-2">{data.expenses.map(c => row({ kind: 'expenses', id: c.id, label: `${c.user.name}さんの経費` }, c.title, c.unit ? `${c.user.name} ・ ${c.unit.name}` : c.user.name, `${c.expense_date} ・ ${c.category}・${c.payment_method === 'personal' ? '立替' : '会社負担'}`, c.amount,
            <>
              {c.trip && <div className="mt-1 text-xs text-sky-700">✈ 出張: {c.trip.destination}（{c.trip.start_date.slice(5).replace('-', '/')}〜{c.trip.end_date.slice(5).replace('-', '/')}）</div>}
              {c.receipts && c.receipts.length > 0 ? (
                <div className="mt-1 flex flex-wrap gap-1.5">{c.receipts.map(r => <a key={r.id} href={`/api/expenses/receipts/${r.id}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center rounded-lg border border-gray-200 px-2.5 py-1 text-xs text-blue-600 hover:bg-blue-50 md:min-h-0 md:px-2 md:py-0.5" title="新しいタブで開きます">📎 {r.filename.length > 24 ? `${r.filename.slice(0, 21)}…` : r.filename}</a>)}</div>
              ) : <div className="mt-1 text-xs text-gray-400">領収書なし</div>}
            </>))}</ul></section>
      )}
      {data.trips.length > 0 && (
        <section className="space-y-2"><h2 className="text-sm font-semibold text-gray-700">出張（{data.trips.length}件）</h2>
          <ul className="space-y-2">{data.trips.map(t => row({ kind: 'trips', id: t.id, label: `${t.user.name}さんの出張` }, `${t.destination} 出張`, t.unit ? `${t.user.name} ・ ${t.unit.name}` : t.user.name, `${t.start_date} 〜 ${t.end_date} ・ ${t.purpose}`))}</ul></section>
      )}
      {reject && (
        <Modal title="却下する" onClose={() => setReject(null)}>
          <label className="text-xs text-gray-600">理由（申請者に表示されます）</label>
          <textarea className={inp} rows={3} placeholder="例: 領収書の金額が申請と一致しません" value={reject.comment} onChange={e => setReject({ ...reject, comment: e.target.value })} />
          <div className="sticky -bottom-4 z-10 -mx-4 mt-4 -mb-[calc(env(safe-area-inset-bottom)+1rem)] flex justify-end gap-2 border-t border-gray-100 bg-white px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3 md:-mb-4 md:pb-3"><button className={`${btn} min-h-10 md:min-h-0`} onClick={() => setReject(null)}>閉じる</button><button className={`${btnPrimary} min-h-10 md:min-h-0`} disabled={!reject.comment.trim()} onClick={() => review(reject, 'reject', reject.comment)}>却下する</button></div>
        </Modal>
      )}
    </div>
  );
}
