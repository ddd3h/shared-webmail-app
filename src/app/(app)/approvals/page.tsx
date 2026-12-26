'use client';
import { useCallback, useEffect, useState } from 'react';
import Empty from '@/components/ui/Empty';
import Icon from '@/components/ui/Icon';
import PageHeader from '@/components/ui/PageHeader';
import StatusMark from '@/components/ui/StatusMark';
import { Modal, Notice, api, btn, btnPrimary, inp, yen } from '@/components/work/ui';
import { BudgetOverNote, type BudgetNote } from '@/components/expenses/shared';

type Expense = { budget?: BudgetNote | null; id: string; user: { name: string }; unit?: { name: string } | null; receipts?: { id: string; filename: string }[]; title: string; category: string; amount: number; payment_method: string; expense_date: string; trip?: { id: string; destination: string; start_date: string; end_date: string } | null };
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

  if (!data) return <div className="space-y-3" role="status" aria-label="読み込み中"><div className="h-7 w-40 animate-pulse rounded bg-soft" /><div className="h-16 animate-pulse rounded-lg bg-soft" /><div className="h-16 animate-pulse rounded-lg bg-soft" /></div>;
  const empty = data.expenses.length === 0 && data.trips.length === 0;
  const total = data.expenses.length + data.trips.length;
  const row = (t: Target, title: string, who: string, detail: string, amount?: number, extra?: React.ReactNode) => (
    <li key={`${t.kind}-${t.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-2">
      <div className="min-w-0 flex-1 sm:min-w-48">
        <div className="text-sm font-semibold text-ink wrap-break-word">{title}</div>
        <div className="mt-0.5 text-[0.8125rem] text-ink-2">{who}</div>
        <div className="text-[0.8125rem] text-ink-3 wrap-break-word">{detail}</div>
        {extra}
      </div>
      {amount !== undefined && <div className="shrink-0 text-[0.9375rem] font-semibold tabular-nums whitespace-nowrap">{yen(amount)}</div>}
      <div className="flex w-full justify-end gap-2 sm:w-auto">
        <button className={btnPrimary} onClick={() => review(t, 'approve')}>承認</button>
        <button className={btn} onClick={() => setReject({ ...t, comment: '' })}>却下…</button>
      </div>
    </li>
  );

  return (
    <div className="space-y-4">
      <PageHeader title="チームの承認" hint="担当している部署で選ばれた、承認待ちの経費・出張"
        actions={data.allowed && total > 0 ? <StatusMark chip progress="doing" label={`承認待ち ${total}件`} /> : undefined} />
      <Notice msg={msg} />
      {!data.allowed && <div className="border-t border-line"><Empty icon="check" title="承認できるメンバーがいません。" hint="部署に所属していて、その部署での役職に「部下の経費・出張を承認する」権限があると、ここに表示されます。" /></div>}
      {data.allowed && empty && <div className="border-t border-line"><Empty icon="check" title="承認待ちの申請はありません" /></div>}
      {data.expenses.length > 0 && (
        <section className="space-y-2"><h2 className="text-xs font-semibold text-ink-3">経費（{data.expenses.length}件）</h2>
          <ul className="rows">{data.expenses.map(c => row({ kind: 'expenses', id: c.id, label: `${c.user.name}さんの経費` }, c.title, c.unit ? `${c.user.name} ・ ${c.unit.name}` : c.user.name, `${c.expense_date} ・ ${c.category}・${c.payment_method === 'personal' ? '立替' : '会社負担'}`, c.amount,
            <>
              {c.budget && <div className="mt-1.5 max-w-xl"><BudgetOverNote note={c.budget} /></div>}
              {c.trip && <div className="mt-1 text-[0.8125rem] text-ink-3">出張: {c.trip.destination}（{c.trip.start_date.slice(5).replace('-', '/')}〜{c.trip.end_date.slice(5).replace('-', '/')}）</div>}
              {c.receipts && c.receipts.length > 0 ? (
                <div className="mt-1 flex flex-wrap gap-1.5">{c.receipts.map(r => <a key={r.id} href={`/api/expenses/receipts/${r.id}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-line bg-panel px-2.5 text-[0.8125rem] text-ink-2 hover:bg-soft hover:text-ink md:min-h-8" title="新しいタブで開きます"><Icon name="clip" className="h-3.5 w-3.5" />{r.filename.length > 24 ? `${r.filename.slice(0, 21)}…` : r.filename}</a>)}</div>
              ) : <div className="mt-1 text-xs text-ink-3">領収書なし</div>}
            </>))}</ul></section>
      )}
      {data.trips.length > 0 && (
        <section className="space-y-2"><h2 className="text-xs font-semibold text-ink-3">出張（{data.trips.length}件）</h2>
          <ul className="rows">{data.trips.map(t => row({ kind: 'trips', id: t.id, label: `${t.user.name}さんの出張` }, `${t.destination} 出張`, t.unit ? `${t.user.name} ・ ${t.unit.name}` : t.user.name, `${t.start_date} 〜 ${t.end_date} ・ ${t.purpose}`))}</ul></section>
      )}
      {reject && (
        <Modal title="却下する" onClose={() => setReject(null)}>
          <label className="label">理由（申請者に表示されます）</label>
          <textarea className={inp} rows={3} placeholder="例: 領収書の金額が申請と一致しません" value={reject.comment} onChange={e => setReject({ ...reject, comment: e.target.value })} />
          <div className="sticky -bottom-4 z-10 -mx-4 mt-4 -mb-[calc(env(safe-area-inset-bottom)+1rem)] flex justify-end gap-2 border-t border-line bg-panel px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3 md:-mb-4 md:pb-3"><button className={btn} onClick={() => setReject(null)}>閉じる</button><button className={btnPrimary} disabled={!reject.comment.trim()} onClick={() => review(reject, 'reject', reject.comment)}>却下する</button></div>
        </Modal>
      )}
    </div>
  );
}
