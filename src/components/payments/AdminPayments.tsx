'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Notice, api, btn, btnPrimary, inp, yen, PanelSkeleton, Stat, Stats, textAction } from '@/components/work/ui';
import Empty from '@/components/ui/Empty';
import { ApplicationHead, ApplicationItem } from '@/components/ui/ApplicationRow';
import FilterPills from '@/components/ui/FilterPills';
import { RequestDetail, RequestHeader, todayJst, type Request, type Summary } from './shared';

const FILTERS = [{ k: 'pending', l: '承認待ち' }, { k: 'approved', l: '振込待ち' }, { k: 'paid', l: '振込済' }, { k: 'rejected', l: '却下' }, { k: '', l: 'すべて' }];

// `canReview`: approving is for administrators; 経理担当 sees every request and makes the transfers
export default function AdminPayments({ meId, onVendorsChanged, canReview = true }: { meId: string; onVendorsChanged: () => void; canReview?: boolean }) {
  const [filter, setFilter] = useState('pending');
  const [items, setItems] = useState<Request[]>([]);
  const [loaded, setLoaded] = useState(false);   // the first answer has arrived (until then: a placeholder, not "nothing here")
  const [summary, setSummary] = useState<Summary | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reject, setReject] = useState<{ id: string; comment: string } | null>(null);
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [pay, setPay] = useState<{ date: string; note: string } | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const res = await fetch(`/api/payments?scope=all${filter ? `&status=${filter}` : ''}`);
    if (mine !== seq.current) return;
    if (res.ok) { const d = await res.json(); setItems(d.items); setSummary(d.summary); setSelected(new Set()); }
    setLoaded(true);
  }, [filter]);
  useEffect(() => { load(); }, [load]);
  function flash(type: 'success' | 'error', text: string) { setMsg({ type, text }); setTimeout(() => setMsg(null), 6000); }

  async function approve(id: string) {
    const res = await api(`/api/payments/${id}/review`, 'POST', { action: 'approve' });
    if (res.ok) flash('success', '承認しました');
    else {
      const e = await res.json().catch(() => ({}));
      flash('error', e.error === 'self_approval' ? '自分の申請は他の管理者が承認してください' : e.error === 'vendor_unverified' ? '振込先の口座が未確認です。先に口座を確認済にしてください' : '承認できませんでした（すでに処理済みの可能性があります）');
    }
    load();
  }
  async function reconfirm(id: string) {
    const res = await api(`/api/payments/${id}/reconfirm`, 'POST');
    if (res.ok) flash('success', '新しい口座で振り込めるようにしました'); else flash('error', (await res.json().catch(() => ({}))).error === 'self_approval' ? '自分の申請は他の管理者が確認してください' : '確認できませんでした');
    load();
  }
  async function verify(vendorId: string) {
    const res = await api(`/api/payments/vendors/${vendorId}/verify`, 'POST');
    if (res.ok) { flash('success', '口座を確認済にしました'); onVendorsChanged(); load(); } else flash('error', '確認できませんでした');
  }
  async function doReject() {
    if (!reject) return;
    setRejectError(null);
    const res = await api(`/api/payments/${reject.id}/review`, 'POST', { action: 'reject', comment: reject.comment });
    if (res.ok) { setReject(null); setRejectError(null); flash('success', '却下しました'); load(); } else setRejectError('却下にはコメントが必要です');
  }
  async function doPay() {
    if (!pay) return;
    setPayError(null);
    const res = await api('/api/payments/mark-paid', 'POST', { ids: [...selected], paid_date: pay.date, note: pay.note || undefined });
    if (res.ok) { const d = await res.json(); setPay(null); setPayError(null); flash('success', `${d.paid}件を振込済にしました${d.skipped ? `（${d.skipped}件は対象外。口座が未確認の可能性があります）` : ''}`); load(); } else setPayError('処理に失敗しました');
  }
  function exportCsv() {
    const ids = selected.size ? `?ids=${[...selected].join(',')}` : '';
    window.location.href = `/api/payments/export${ids}`;
  }

  const canSelect = filter === 'approved';
  const toggle = (id: string) => setSelected(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const selectedTotal = items.filter(i => selected.has(i.id)).reduce((s, i) => s + i.transfer_amount, 0);

  return (
    <div className="space-y-4">
      {!loaded && <PanelSkeleton />}
      {summary && (
        <Stats>
          <Stat label="承認待ち" value={`${summary.pending.count}件`} sub={yen(summary.pending.amount)} />
          <Stat label="振込待ち（全員）" value={yen(summary.approved.amount)} sub={`${summary.approved.count}件${summary.overdue ? ` ・ 期日超過 ${summary.overdue}件` : ''}`} />
          <Stat label="振込済の合計" value={yen(summary.paid.amount)} sub={`${summary.paid.count}件`} />
        </Stats>
      )}
      <Notice msg={msg} />
      <FilterPills filters={FILTERS} value={filter} onChange={setFilter} />

      {canSelect && items.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <button className={`${textAction} text-ink-2 hover:text-ink`} onClick={() => setSelected(new Set(items.map(i => i.id)))}>すべて選択</button>
          <button className={`${textAction} text-ink-3`} onClick={() => setSelected(new Set())}>選択解除</button>
          <div className="hidden flex-1 md:block" />
          <span className="text-ink-2">選択中 {selected.size}件 ・ <b className="tabular-nums">{yen(selectedTotal)}</b></span>
          <button className={btn} onClick={exportCsv}>CSV出力{selected.size ? '（選択分）' : '（全件）'}</button>
          <button className={btnPrimary} disabled={selected.size === 0} onClick={() => { setPayError(null); setPay({ date: todayJst(), note: '' }); }}>振込済にする</button>
        </div>
      )}

      <div className={loaded ? 'tab-fade' : ''}>
        {items.length > 0 && <ApplicationHead date="支払期日" title="振込先・件名" meta="申請者・振込日" amount="振込額" inset={canSelect} />}
        <ul className="rows">
        {loaded && items.length === 0 && <li><Empty icon="bank" title="該当する申請はありません" /></li>}
        {items.map(r => (
          <ApplicationItem key={r.id} open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} line={<RequestHeader r={r} showUser />}
            lead={canSelect && <label className="grid h-10 w-10 cursor-pointer place-items-center rounded-lg hover:bg-soft"><input type="checkbox" className="h-4.5 w-4.5 accent-primary" checked={selected.has(r.id)} onChange={() => toggle(r.id)} aria-label="選択" /></label>}>
            {(open === r.id || r.status === 'pending') && (
              <>
                <RequestDetail r={r} />
                {r.account_changed && (
                  <div className="rounded-lg bg-alert-soft px-3 py-2 text-xs text-alert flex flex-wrap items-center gap-2" data-testid="account-changed">
                    <span>承認のあとに、振込先の口座が変更されています。新しい口座を請求書と照合して、問題がなければ確認してください（それまで振り込めません）。</span>
                    {canReview && <button className="btn-danger btn-sm min-h-10 md:min-h-8" onClick={() => reconfirm(r.id)}>新しい口座で、振り込んでよいと確認する</button>}
                  </div>
                )}
                {r.status === 'pending' && (
                  <div className="space-y-2">
                    {!r.vendor.verified && (
                      <div className="rounded-lg bg-wait-soft px-3 py-2 text-xs text-wait flex flex-wrap items-center gap-2">
                        <span>この口座は未確認です。請求書の記載と照合してから確認済にしてください。</span>
                        <button className="btn-secondary btn-sm min-h-10 md:min-h-8" onClick={() => verify(r.vendor.id)}>口座を確認済にする</button>
                      </div>
                    )}
                    {canReview && <div className="flex flex-wrap items-center gap-2">
                      <button className={btnPrimary} disabled={!r.vendor.verified} onClick={() => approve(r.id)}>承認</button>
                      <button className={btn} onClick={() => { setRejectError(null); setReject({ id: r.id, comment: '' }); }}>却下…</button>
                      {r.user.id === meId && <span className="text-xs text-wait">自分の申請です（管理者が複数いる場合は他の管理者が承認します）</span>}
                    </div>}
                  </div>
                )}
              </>
            )}
          </ApplicationItem>
        ))}
        </ul>
      </div>

      {reject && (
        <Modal title="振込申請を却下" onClose={() => setReject(null)}>
          <label className="label">理由（申請者に表示されます）</label>
          <textarea className={inp} rows={3} value={reject.comment} onChange={e => setReject({ ...reject, comment: e.target.value })} placeholder="例: 請求書の金額と一致しません" />
          {rejectError && <p role="alert" className="mt-2 rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert">{rejectError}</p>}
          <div className="sticky -bottom-4 z-10 -mx-4 mt-4 -mb-[calc(env(safe-area-inset-bottom)+1rem)] flex justify-end gap-2 border-t border-line bg-panel px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3 md:-mb-4 md:pb-3"><button className={btn} onClick={() => setReject(null)}>閉じる</button><button className={btnPrimary} disabled={!reject.comment.trim()} onClick={doReject}>却下する</button></div>
        </Modal>
      )}
      {pay && (
        <Modal title="振込済にする" onClose={() => setPay(null)}>
          <p className="text-sm text-ink-2 mb-3">{selected.size}件・合計 <b className="tabular-nums">{yen(selectedTotal)}</b> を振込済にします。実際の振込は、銀行側で済ませてから記録してください。</p>
          <div className="space-y-3">
            <div><label className="label">振込日</label><input type="date" className={inp} value={pay.date} onChange={e => setPay({ ...pay, date: e.target.value })} /></div>
            <div><label className="label">メモ（任意）</label><input className={inp} placeholder="例: 総合振込 10/31分" value={pay.note} onChange={e => setPay({ ...pay, note: e.target.value })} /></div>
          </div>
          {payError && <p role="alert" className="mt-2 rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert">{payError}</p>}
          <div className="sticky -bottom-4 z-10 -mx-4 mt-4 -mb-[calc(env(safe-area-inset-bottom)+1rem)] flex justify-end gap-2 border-t border-line bg-panel px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3 md:-mb-4 md:pb-3"><button className={btn} onClick={() => setPay(null)}>閉じる</button><button className={btnPrimary} onClick={doPay}>振込済にする</button></div>
        </Modal>
      )}
    </div>
  );
}
