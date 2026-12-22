'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Notice, api, btnPrimary, textAction, LoadError } from '@/components/work/ui';
import TripForm, { draftFromTrip, type TripDraft } from './TripForm';
import { TripDetail, TripHeader, type RateType, type Trip } from './shared';
import FilterBar from '@/components/mobile/FilterBar';

const FILTERS = [{ k: '', l: 'すべて' }, { k: 'pending', l: '承認待ち' }, { k: 'approved', l: '承認済' }, { k: 'rejected', l: '却下' }, { k: 'cancelled', l: '取消' }];

export default function MyTrips({ types }: { types: RateType[] }) {
  const [items, setItems] = useState<Trip[]>([]);
  const [loaded, setLoaded] = useState(false);   // the first answer has arrived (until then: a placeholder, not "nothing here")
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<{ draft: TripDraft; resubmit: boolean; approvedEdit?: boolean } | null>(null);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [loadError, setLoadError] = useState('');
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoadError('');
    try {
      const res = await fetch(`/api/trips${filter ? `?status=${filter}` : ''}`);
      if (mine !== seq.current) return;
      if (res.ok) setItems((await res.json()).items);
      else setLoadError('出張の申請を読み込めませんでした。');
    } catch {
      if (mine !== seq.current) return;
      setLoadError('出張の申請を読み込めませんでした。');
    } finally {
      if (mine === seq.current) setLoaded(true);
    }
  }, [filter]);
  useEffect(() => { load(); }, [load]);
  function flash(type: 'success' | 'error', text: string) { setMsg({ type, text }); setTimeout(() => setMsg(null), 5000); }

  const blank = (): TripDraft => ({ destination: '', purpose: '', start_date: '', end_date: '', daily: types.find(t => t.kind === 'daily')?.id ?? '', addons: [], unit_id: '' });

  async function withdraw(id: string) {
    if (!confirm('この出張申請を取り下げますか？')) return;
    const res = await api(`/api/trips/${id}`, 'DELETE');
    if (res.ok) { setOpen(null); load(); } else flash('error', '取り下げできませんでした');
  }
  async function cancel(id: string) {
    if (!confirm('承認済みの出張を取り消しますか？（紐付いた経費はそのまま残ります）')) return;
    const res = await api(`/api/trips/${id}/cancel`, 'POST');
    if (res.ok) { flash('success', '出張を取り消しました'); load(); } else flash('error', '取り消せませんでした');
  }

  return (
    <div className="space-y-4">
      <Notice msg={msg} />
      {loadError && <LoadError message={loadError} onRetry={load} />}
      <FilterBar filters={FILTERS} value={filter} onChange={setFilter} action={{ label: '＋ 出張を申請', className: btnPrimary, onClick: () => setForm({ draft: blank(), resubmit: false }) }} />

      {!loaded && !loadError && (
        <p role="status" className="rounded-xl border border-gray-200 bg-white px-4 py-8 text-center text-sm text-gray-500">読み込み中…</p>
      )}
      <div className={`space-y-2 ${loaded ? 'tab-fade' : ''}`}>
        {loaded && items.length === 0 && !loadError && (
          <div className="rounded-xl border border-dashed border-gray-200 bg-white px-4 py-10 text-center">
            <p className="text-sm font-medium text-gray-700">出張の申請はありません</p>
            <p className="mt-1 text-xs text-gray-500">「＋」から新しく申請できます</p>
          </div>
        )}
        {items.map(t => (
          <div key={t.id} className="rounded-xl border border-gray-200 bg-white">
            <button type="button" className="w-full rounded-xl p-3 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-inset" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)}><TripHeader t={t} /></button>
            {open === t.id && (
              <div className="border-t border-gray-100 p-3 space-y-3">
                <TripDetail t={t} />
                <div className="flex flex-wrap gap-1 text-xs">
                  {t.status === 'approved' && <Link className={`${textAction} text-blue-600`} href={`/expenses?trip=${t.id}`}>＋ この出張の経費を申請</Link>}
                  {(t.status === 'pending' || t.status === 'rejected') && (
                    <>
                      <button type="button" className={`${textAction} text-blue-600`} onClick={() => setForm({ draft: draftFromTrip(t), resubmit: t.status === 'rejected' })}>{t.status === 'rejected' ? '修正して再申請' : '編集'}</button>
                      <button type="button" className={`${textAction} text-red-600`} onClick={() => withdraw(t.id)}>取り下げ</button>
                    </>
                  )}
                  {t.status === 'approved' && t.can_edit && (
                    <button type="button" className={`${textAction} text-blue-600`} onClick={() => setForm({ draft: draftFromTrip(t), resubmit: false, approvedEdit: true })}>変更して再承認</button>
                  )}
                  {t.status === 'approved' && <button type="button" className={`${textAction} text-red-600`} onClick={() => cancel(t.id)}>出張を取り消す</button>}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      {form && <TripForm initial={form.draft} types={types} resubmit={form.resubmit} approvedEdit={form.approvedEdit} onClose={() => setForm(null)} onSaved={m => { setForm(null); flash('success', m); load(); }} />}
    </div>
  );
}
