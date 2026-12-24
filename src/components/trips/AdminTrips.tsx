'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Notice, Stat, Stats, api, btn, btnPrimary, inp, PanelSkeleton, modalFooter, LoadError } from '@/components/work/ui';
import Empty from '@/components/ui/Empty';
import { ApplicationHead, ApplicationItem } from '@/components/ui/ApplicationRow';
import FilterPills from '@/components/ui/FilterPills';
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
      <Stats>
        <Stat label="承認待ちの出張" value={`${pending}件`} />
        {filter === 'pending' && <Stat label="承認待ちの手当合計" value={`¥${totalPending.toLocaleString('ja-JP')}`} />}
      </Stats>
      ) : null}
      <Notice msg={msg} />
      {loadError && <LoadError message={loadError} onRetry={load} />}
      <FilterPills filters={FILTERS} value={filter} onChange={setFilter} />
      <div className={loaded ? 'tab-fade' : ''}>
        {items.length > 0 && <ApplicationHead date="期間" title="行き先" meta="申請者・日数" amount="手当" />}
        <ul className="rows">
        {loaded && items.length === 0 && !loadError && <li><Empty icon="trip" title="該当する出張はありません" /></li>}
        {items.map(t => (
          <ApplicationItem key={t.id} open={open === t.id} onToggle={() => setOpen(open === t.id ? null : t.id)} line={<TripHeader t={t} showUser />}>
            {(open === t.id || t.status === 'pending') && (
              <>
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
                  {t.status === 'pending' && canReview && t.user.id === meId && <span className="text-xs text-wait">自分の申請です（管理者が複数いる場合は他の管理者が承認します）</span>}
                </div>
              </>
            )}
          </ApplicationItem>
        ))}
        </ul>
      </div>

      {reject && (
        <Modal title={reject.fromApproved ? '承認を取り消して却下' : '出張申請を却下'} onClose={() => setReject(null)}>
          {reject.fromApproved && <p className="mb-3 rounded-lg bg-wait-soft px-3 py-2 text-xs text-wait">承認済みの出張を却下に戻します。申請者に理由が表示されます。紐付いた経費はそのまま残ります。</p>}
          <label className="label" htmlFor="trip-reject-comment">理由（申請者に表示されます）</label>
          <textarea id="trip-reject-comment" className={inp} rows={3} value={reject.comment} onChange={e => setReject({ ...reject, comment: e.target.value })} placeholder="例: 日程を調整してください" />
          <div className={modalFooter}>
            {rejectError && <p role="alert" className="w-full rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert">{rejectError}</p>}
            <button type="button" className={btn} onClick={() => setReject(null)}>閉じる</button>
            <button type="button" className={btnPrimary} disabled={!reject.comment.trim()} onClick={doReject}>{reject.fromApproved ? '承認を取り消して却下する' : '却下する'}</button>
          </div>
        </Modal>
      )}
      {adjust && <TripForm initial={adjust} types={types} allowancesOnly onClose={() => setAdjust(null)} onSaved={m => { setAdjust(null); flash('success', m); load(); }} />}
    </div>
  );
}
