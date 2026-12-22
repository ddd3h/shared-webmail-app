'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Notice, Stat, api, btn, btnPrimary, inp, yen, PanelSkeleton, modalFooter, textAction, LoadError } from '@/components/work/ui';
import { ClaimDetail, ClaimHeader, type Claim, type Summary } from './shared';

type ByUser = { user_id: string; name: string; count: number; amount: number };
const FILTERS = [{ k: 'pending', l: '承認待ち' }, { k: 'to_reimburse', l: '返金待ち' }, { k: 'in_payslip', l: '給与に合算済' }, { k: 'paid', l: '返金済' }, { k: 'rejected', l: '却下' }, { k: '', l: 'すべて' }];

export default function AdminExpenses({ meId, canReview = true }: { meId: string; canReview?: boolean }) {
  const [filter, setFilter] = useState('pending');
  const [userId, setUserId] = useState('');
  const [items, setItems] = useState<Claim[]>([]);
  const [loaded, setLoaded] = useState(false);   // the first answer has arrived (until then: a placeholder, not "nothing here")
  const [summary, setSummary] = useState<Summary | null>(null);
  const [byUser, setByUser] = useState<ByUser[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reject, setReject] = useState<{ id: string; comment: string } | null>(null);
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [pay, setPay] = useState<{ mode: 'separate' | 'payslip'; date: string; month: string; note: string } | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [loadError, setLoadError] = useState('');

  const seq = useRef(0);
  const load = useCallback(async () => {
    const q = new URLSearchParams({ scope: 'all', ...(filter ? { status: filter } : {}), ...(userId ? { userId } : {}) });
    const mine = ++seq.current;
    setLoadError('');
    try {
      const res = await fetch(`/api/expenses?${q}`);
      // a slower, older request must not overwrite the list of the filter chosen since
      if (mine !== seq.current) return;
      if (res.ok) { const d = await res.json(); setItems(d.items); setSummary(d.summary); setByUser(d.to_reimburse_by_user || []); setSelected(new Set()); }
      else setLoadError('申請の一覧を読み込めませんでした。');
    } catch {
      if (mine !== seq.current) return;
      setLoadError('申請の一覧を読み込めませんでした。');
    } finally {
      if (mine === seq.current) setLoaded(true);
    }
  }, [filter, userId]);
  useEffect(() => { load(); }, [load]);
  function flash(type: 'success' | 'error', text: string) { setMsg({ type, text }); setTimeout(() => setMsg(null), 5000); }

  async function approve(id: string) {
    const res = await api(`/api/expenses/${id}/review`, 'POST', { action: 'approve' });
    if (res.ok) { flash('success', '承認しました'); load(); }
    else { const e = await res.json().catch(() => ({})); flash('error', e.error === 'self_approval' ? '自分の申請は他の管理者が承認してください' : '承認できませんでした（すでに処理済みの可能性があります）'); load(); }
  }
  async function doReject() {
    if (!reject) return;
    setRejectError(null);
    const res = await api(`/api/expenses/${reject.id}/review`, 'POST', { action: 'reject', comment: reject.comment });
    if (res.ok) { setReject(null); setRejectError(null); flash('success', '却下しました'); load(); } else setRejectError('却下にはコメントが必要です');
  }
  async function doPay() {
    if (!pay) return;
    setPayError(null);
    const body = pay.mode === 'payslip'
      ? { ids: [...selected], mode: 'payslip', pay_month: pay.month }
      : { ids: [...selected], mode: 'separate', paid_date: pay.date, note: pay.note || undefined };
    const res = await api('/api/expenses/reimburse', 'POST', body);
    if (res.ok) {
      const d = await res.json(); setPay(null); setPayError(null);
      const skipped = d.skipped ? `（${d.skipped}件は対象外）` : '';
      flash('success', pay.mode === 'payslip' ? `${d.attached}件を${Number(pay.month.slice(5))}月分の給与明細に合算しました${skipped}` : `${d.reimbursed}件を返金済にしました${skipped}`);
      load();
    } else setPayError('返金処理に失敗しました');
  }
  async function unlink() {
    if (!confirm(`選択した${selected.size}件を給与明細から外し、返金待ちに戻しますか？`)) return;
    const res = await api('/api/expenses/unlink', 'POST', { ids: [...selected] });
    if (res.ok) { const d = await res.json(); flash('success', `${d.detached}件を給与明細から外しました${d.skipped ? `（${d.skipped}件は支払済の明細のため外せません）` : ''}`); load(); } else flash('error', '解除に失敗しました');
  }

  const people = useMemo(() => {
    const m = new Map<string, string>();
    items.forEach(i => m.set(i.user.id, i.user.name)); byUser.forEach(b => m.set(b.user_id, b.name));
    return [...m.entries()];
  }, [items, byUser]);
  const selectedTotal = items.filter(i => selected.has(i.id)).reduce((s, i) => s + i.amount, 0);
  const canSelect = filter === 'to_reimburse' || filter === 'in_payslip';
  const toggle = (id: string) => setSelected(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const today = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

  return (
    <div className="space-y-4">
      {!loaded && <PanelSkeleton />}
      {summary && (
        <div className="tab-fade grid grid-cols-3 gap-2 sm:gap-3">
          <Stat label="承認待ち" value={`${summary.pending.count}件`} sub={yen(summary.pending.amount)} />
          <Stat label="返金待ちの立替金（全員）" value={yen(summary.to_reimburse.amount)} sub={`${summary.to_reimburse.count}件${summary.in_payslip.count ? ` ・ 給与に合算済 ${yen(summary.in_payslip.amount)}` : ''}`} />
          <Stat label="返金済みの合計" value={yen(summary.paid.amount)} sub={`${summary.paid.count}件`} />
        </div>
      )}
      <Notice msg={msg} />
      {loadError && <LoadError message={loadError} onRetry={load} />}

      {canSelect && byUser.length > 0 && (
        <div className="rounded-xl border border-gray-200 bg-white p-3">
          <div className="text-xs font-semibold text-gray-500 mb-2">人ごとの返金額</div>
          <div className="flex flex-wrap gap-2">
            {byUser.map(b => (
              <button key={b.user_id} type="button" onClick={() => setUserId(userId === b.user_id ? '' : b.user_id)}
                className={`min-h-11 rounded-lg border px-3 py-2 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 ${userId === b.user_id ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:bg-gray-50'}`}>
                <div className="text-xs text-gray-500">{b.name}（{b.count}件）</div><div className="text-sm font-bold tabular-nums">{yen(b.amount)}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        {/* phones: one horizontally swipeable row, like the other application lists */}
        <div className="-mx-2 flex items-center gap-2 overflow-x-auto px-2 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 scrollbar-none">
          {FILTERS.map(f => (
            <button key={f.k} type="button" onClick={() => { setFilter(f.k); setUserId(''); }} aria-pressed={filter === f.k}
              className={`min-h-10 shrink-0 rounded-full px-3.5 py-2 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 ${filter === f.k ? 'bg-gray-900 text-white' : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50'}`}>{f.l}</button>
          ))}
        </div>
        <div className="hidden flex-1 sm:block" />
        <select className={`${inp} w-full sm:w-auto sm:max-w-48`} value={userId} onChange={e => setUserId(e.target.value)} aria-label="申請者で絞り込み">
          <option value="">全員</option>{people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </div>

      {canSelect && items.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          <div className="flex items-center gap-1">
            <button type="button" className={`${textAction} px-2 text-sm text-blue-600`} onClick={() => setSelected(new Set(items.map(i => i.id)))}>すべて選択</button>
            <button type="button" className={`${textAction} px-2 text-sm text-gray-500`} onClick={() => setSelected(new Set())}>選択解除</button>
          </div>
          <span className="ml-auto text-gray-600">選択中 {selected.size}件 ・ <b className="tabular-nums">{yen(selectedTotal)}</b></span>
          {filter === 'to_reimburse'
            ? <button type="button" className={`${btnPrimary} w-full sm:w-auto`} disabled={selected.size === 0} onClick={() => { setPayError(null); setPay({ mode: 'payslip', date: today(), month: items.filter(i => selected.has(i.id) && i.pay_plan).map(i => i.pay_plan!.period).sort()[0] ?? today().slice(0, 7), note: '' }); }}>返金する…</button>
            : <button type="button" className={`${btn} w-full sm:w-auto`} disabled={selected.size === 0} onClick={unlink}>給与明細から外す</button>}
        </div>
      )}

      <div className={`space-y-2 ${loaded ? 'tab-fade' : ''}`}>
        {loaded && items.length === 0 && !loadError && (
          <div className="rounded-xl border border-dashed border-gray-200 bg-white px-4 py-10 text-center">
            <p className="text-sm font-medium text-gray-700">該当する申請はありません</p>
          </div>
        )}
        {items.map(c => (
          <div key={c.id} className="rounded-xl border border-gray-200 bg-white">
            <div className="flex items-start gap-2 p-3">
              {canSelect && <label className="-m-1 flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-gray-50"><input type="checkbox" className="h-5 w-5 accent-blue-600" checked={selected.has(c.id)} onChange={() => toggle(c.id)} aria-label="選択" /></label>}
              <button type="button" className="min-w-0 flex-1 rounded-lg text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-inset" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? null : c.id)}><ClaimHeader c={c} showUser /></button>
            </div>
            {(open === c.id || c.status === 'pending') && (
              <div className="border-t border-gray-100 p-3 space-y-3">
                <ClaimDetail c={c} />
                {c.status === 'pending' && canReview && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className={btnPrimary} onClick={() => approve(c.id)}>承認</button>
                    <button type="button" className={btn} onClick={() => { setRejectError(null); setReject({ id: c.id, comment: '' }); }}>却下…</button>
                    {c.user.id === meId && <span className="text-xs text-amber-600">自分の申請です（管理者が複数いる場合は他の管理者が承認します）</span>}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {reject && (
        <Modal title="申請を却下" onClose={() => setReject(null)}>
          <label className="text-xs text-gray-600" htmlFor="expense-reject-comment">理由（申請者に表示されます）</label>
          <textarea id="expense-reject-comment" className={inp} rows={3} value={reject.comment} onChange={e => setReject({ ...reject, comment: e.target.value })} placeholder="例: 領収書の宛名が確認できません。再添付してください" />
          <div className={modalFooter}>
            {rejectError && <p role="alert" className="w-full rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{rejectError}</p>}
            <button type="button" className={btn} onClick={() => setReject(null)}>閉じる</button><button type="button" className={btnPrimary} disabled={!reject.comment.trim()} onClick={doReject}>却下する</button>
          </div>
        </Modal>
      )}
      {pay && (
        <Modal title="立替金を返金する" onClose={() => setPay(null)}>
          <p className="text-sm text-gray-700 mb-3">{selected.size}件・合計 <b className="tabular-nums">{yen(selectedTotal)}</b></p>
          <div className="space-y-2 mb-3">
            <label className={`flex cursor-pointer gap-3 rounded-xl border p-3 focus-within:ring-2 focus-within:ring-blue-500 ${pay.mode === 'payslip' ? 'border-blue-500 bg-blue-50' : 'border-gray-200'}`}>
              <input type="radio" className="mt-1 h-4 w-4 shrink-0 accent-blue-600" checked={pay.mode === 'payslip'} onChange={() => setPay({ ...pay, mode: 'payslip' })} />
              <span><span className="block text-sm font-medium text-gray-900">給与明細に合算する</span>
                <span className="block text-xs text-gray-500">その人の対象月の明細に「立替金精算」の行を自動で追加します。明細を支払済にすると、返金済になります。</span></span>
            </label>
            <label className={`flex cursor-pointer gap-3 rounded-xl border p-3 focus-within:ring-2 focus-within:ring-blue-500 ${pay.mode === 'separate' ? 'border-blue-500 bg-blue-50' : 'border-gray-200'}`}>
              <input type="radio" className="mt-1 h-4 w-4 shrink-0 accent-blue-600" checked={pay.mode === 'separate'} onChange={() => setPay({ ...pay, mode: 'separate' })} />
              <span><span className="block text-sm font-medium text-gray-900">別途返金済にする</span>
                <span className="block text-xs text-gray-500">給与とは別に振込・精算した場合。すぐに返金済になります。</span></span>
            </label>
          </div>
          {pay.mode === 'payslip' ? (
            <div><label className="text-xs text-gray-600" htmlFor="reimburse-month">合算する明細の対象月</label><input id="reimburse-month" type="month" className={inp} value={pay.month} onChange={e => setPay({ ...pay, month: e.target.value })} />
              <p className="mt-1 text-[11px] text-gray-500">支払予定の「給与」明細があればそこへ、なければ「立替金精算」の明細を新しく作ります。</p></div>
          ) : (
            <div className="space-y-3">
              <div><label className="text-xs text-gray-600" htmlFor="reimburse-date">返金日</label><input id="reimburse-date" type="date" className={inp} value={pay.date} onChange={e => setPay({ ...pay, date: e.target.value })} /></div>
              <div><label className="text-xs text-gray-600" htmlFor="reimburse-note">メモ（任意）</label><input id="reimburse-note" className={inp} placeholder="例: 現金で精算" value={pay.note} onChange={e => setPay({ ...pay, note: e.target.value })} /></div>
            </div>
          )}
          <div className={modalFooter}>
            {payError && <p role="alert" className="w-full rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{payError}</p>}
            <button type="button" className={btn} onClick={() => setPay(null)}>閉じる</button>
            <button type="button" className={btnPrimary} disabled={pay.mode === 'payslip' && !pay.month} onClick={doPay}>{pay.mode === 'payslip' ? '給与明細に合算する' : '返金済にする'}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
