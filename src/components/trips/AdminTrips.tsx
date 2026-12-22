'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Notice, Stat, api, btn, btnPrimary, inp, PanelSkeleton, modalFooter, LoadError } from '@/components/work/ui';
import TripForm, { draftFromTrip, type TripDraft } from './TripForm';
import { TripDetail, TripHeader, type RateType, type Trip } from './shared';

const FILTERS = [{ k: 'pending', l: '承認待ち' }, { k: 'approved', l: '承認済' }, { k: 'rejected', l: '却下' }, { k: 'cancelled', l: '取消' }, { k: '', l: 'すべて' }];

// `canReview`: approving is for administrators; 経理担当 sees every trip and adjusts the allowances
export default function AdminTrips({ meId, types, canReview = true }: { meId: string; types: RateType[]; canReview?: boolean }) {
  const [filter, setFilter] = useState('pending');
  const [items, setItems] = useState<Trip[]>([]);
  const [loaded, setLoaded] = useState(false);   // the first answer has arrived (until then: a placeholder, not "nothing here")
  const [pending, setPending] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [reject, setReject] = useState<{ id: string; comment: string; fromApproved?: boolean } | null>(null);
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [adjust, setAdjust] = useState<TripDraft | null>(null);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [loadError, setLoadError] = useState('');
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoadError('');
    try {
      const res = await fetch(`/api/trips?scope=all${filter ? `&status=${filter}` : ''}`);
      if (mine !== seq.current) return;
      if (res.ok) { const d = await res.json(); setItems(d.items); setPending(d.pending_count); }
      else setLoadError('出張の一覧を読み込めませんでした。');
    } catch {
      if (mine !== seq.current) return;
      setLoadError('出張の一覧を読み込めませんでした。');
    } finally {
      if (mine === seq.current) setLoaded(true);
    }
  }, [filter]);
  useEffect(() => { load(); }, [load]);
  function flash(type: 'success' | 'error', text: string) { setMsg({ type, text }); setTimeout(() => setMsg(null), 5000); }

  async function approve(id: string) {
    const res = await api(`/api/trips/${id}/review`, 'POST', { action: 'approve' });
    if (res.ok) flash('success', '承認しました');
    else { const e = await res.json().catch(() => ({})); flash('error', e.error === 'self_approval' ? '自分の申請は他の管理者が承認してください' : '承認できませんでした（すでに処理済みの可能性があります）'); }
    load();
  }
  async function doReject() {
    if (!reject) return;
    setRejectError(null);
    const res = await api(`/api/trips/${reject.id}/review`, 'POST', { action: 'reject', comment: reject.comment });
    if (res.ok) { setReject(null); setRejectError(null); flash('success', reject.fromApproved ? '承認を取り消して却下しました' : '却下しました'); load(); } else setRejectError('却下にはコメントが必要です');
  }

  const totalPending = items.filter(t => t.status === 'pending').reduce((s, t) => s + t.allowance_total, 0);
  return (
    <div className="space-y-4">
      {!loaded ? <PanelSkeleton cols={2} /> : !loadError ? (
      <div className="tab-fade grid grid-cols-2 gap-2 sm:gap-3 max-w-md">
        <Stat label="承認待ちの出張" value={`${pending}件`} />
        {filter === 'pending' && <Stat label="承認待ちの手当合計" value={`¥${totalPending.toLocaleString('ja-JP')}`} />}
      </div>
      ) : null}
      <Notice msg={msg} />
      {loadError && <LoadError message={loadError} onRetry={load} />}
      <div className="-mx-2 flex items-center gap-2 overflow-x-auto px-2 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 scrollbar-none">
        {FILTERS.map(f => (
          <button key={f.k} type="button" onClick={() => setFilter(f.k)} aria-pressed={filter === f.k}
            className={`min-h-10 shrink-0 rounded-full px-3.5 py-2 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 ${filter === f.k ? 'bg-gray-900 text-white' : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50'}`}>{f.l}</button>
        ))}
      </div>
      <div className={`space-y-2 ${loaded ? 'tab-fade' : ''}`}>
        {loaded && items.length === 0 && !loadError && (
          <div className="rounded-xl border border-dashed border-gray-200 bg-white px-4 py-10 text-center">
            <p className="text-sm font-medium text-gray-700">該当する出張はありません</p>
          </div>
        )}
        {items.map(t => (
          <div key={t.id} className="rounded-xl border border-gray-200 bg-white">
            <button type="button" className="w-full rounded-xl p-3 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-inset" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)}><TripHeader t={t} showUser /></button>
            {(open === t.id || t.status === 'pending') && (
              <div className="border-t border-gray-100 p-3 space-y-3">
                <TripDetail t={t} />
                <div className="flex flex-wrap items-center gap-2">
                  {t.status === 'pending' && canReview && (
                    <>
                      <button type="button" className={btnPrimary} onClick={() => approve(t.id)}>承認</button>
                      <button type="button" className={btn} onClick={() => { setRejectError(null); setReject({ id: t.id, comment: '' }); }}>却下…</button>
                    </>
                  )}
                  {(t.status === 'pending' || t.status === 'approved') && <button type="button" className={btn} onClick={() => setAdjust(draftFromTrip(t))}>手当を調整</button>}
                  {t.status === 'approved' && canReview && (
                    <button type="button" className={btn} onClick={() => { setRejectError(null); setReject({ id: t.id, comment: '', fromApproved: true }); }}>承認を取り消して却下…</button>
                  )}
                  {t.status === 'pending' && canReview && t.user.id === meId && <span className="text-xs text-amber-600">自分の申請です（管理者が複数いる場合は他の管理者が承認します）</span>}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      {reject && (
        <Modal title={reject.fromApproved ? '承認を取り消して却下' : '出張申請を却下'} onClose={() => setReject(null)}>
          {reject.fromApproved && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">承認済みの出張を却下に戻します。申請者に理由が表示されます。紐付いた経費はそのまま残ります。</p>}
          <label className="text-xs text-gray-600" htmlFor="trip-reject-comment">理由（申請者に表示されます）</label>
          <textarea id="trip-reject-comment" className={inp} rows={3} value={reject.comment} onChange={e => setReject({ ...reject, comment: e.target.value })} placeholder="例: 日程を調整してください" />
          <div className={modalFooter}>
            {rejectError && <p role="alert" className="w-full rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{rejectError}</p>}
            <button type="button" className={btn} onClick={() => setReject(null)}>閉じる</button>
            <button type="button" className={btnPrimary} disabled={!reject.comment.trim()} onClick={doReject}>{reject.fromApproved ? '承認を取り消して却下する' : '却下する'}</button>
          </div>
        </Modal>
      )}
      {adjust && <TripForm initial={adjust} types={types} allowancesOnly onClose={() => setAdjust(null)} onSaved={m => { setAdjust(null); flash('success', m); load(); }} />}
    </div>
  );
}
