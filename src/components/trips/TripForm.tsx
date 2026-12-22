'use client';
import { useEffect, useState } from 'react';
import { Modal, btn, btnPrimary, inp, modalFooter } from '@/components/work/ui';
import { AllowancePicker, type RateType, type Trip } from './shared';

export type TripDraft = { id?: string; destination: string; purpose: string; start_date: string; end_date: string; daily: string; addons: string[]; unit_id: string };

export function draftFromTrip(t: Trip): TripDraft {
  return {
    id: t.id, unit_id: t.unit?.id ?? '', destination: t.destination, purpose: t.purpose, start_date: t.start_date, end_date: t.end_date,
    daily: t.allowances.find(l => l.kind === 'daily')?.type_id ?? '', addons: t.allowances.filter(l => l.kind === 'addon' && l.type_id).map(l => l.type_id!),
  };
}

const ERRORS: Record<string, string> = {
  overlap: 'その期間は、すでに申請している別の出張と重なっています',
  invalid_dates: '期間が正しくありません（終了日は開始日以降、90日以内）',
  invalid_allowance: '選べない手当が含まれています。画面を開き直してください',
  multiple_daily: '日当は1つしか選べません',
  unit_required: '部門を選んでください',
  invalid_unit: '選んだ部門に所属していません。部門を選び直してください',
};

// New / edit request. With `allowancesOnly` (admin adjusting) only the 日当・加算金 can be changed.
export default function TripForm({ initial, types, allowancesOnly = false, resubmit = false, approvedEdit = false, onClose, onSaved }: {
  initial: TripDraft; types: RateType[]; allowancesOnly?: boolean; resubmit?: boolean; approvedEdit?: boolean; onClose: () => void; onSaved: (msg: string) => void;
}) {
  const [d, setD] = useState(() => {
    const active = new Set(types.map(t => t.id));
    return { ...initial, daily: active.has(initial.daily) ? initial.daily : '', addons: initial.addons.filter(id => active.has(id)) };
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [units, setUnits] = useState<{ id: string; name: string; position: string | null }[]>([]);   // my 部署: the request is made for one of them
  useEffect(() => {
    if (allowancesOnly) return;
    fetch('/api/profile/units').then(r => (r.ok ? r.json() : { units: [] })).then(({ units: us = [] }) => {
      setUnits(us);
      setD(cur => (cur.unit_id || (cur.id && us.length > 1) ? cur : { ...cur, unit_id: us[0]?.id ?? '' }));
    }).catch(() => {});
  }, [allowancesOnly]);
  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

  async function save() {
    setSaving(true); setError('');
    try {
      const body = { destination: d.destination, purpose: d.purpose, start_date: d.start_date, end_date: d.end_date, ...(d.unit_id ? { unit_id: d.unit_id } : {}), daily_type_id: d.daily || null, addon_type_ids: d.addons };
      const res = await fetch(d.id ? `/api/trips/${d.id}` : '/api/trips', {
        method: d.id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (res.ok) { onSaved(allowancesOnly ? '手当を更新しました' : d.id ? (approvedEdit ? '変更を保存しました。再度承認が必要です' : resubmit ? '再申請しました' : '申請を更新しました') : '出張を申請しました'); return; }
      const e = await res.json().catch(() => ({}));
      setError(ERRORS[e.error] ?? '保存に失敗しました。入力内容を確認してください');
    } finally { setSaving(false); }
  }

  const title = allowancesOnly ? '手当を調整' : d.id ? (approvedEdit ? '変更して再承認' : resubmit ? '修正して再申請' : '出張申請を編集') : '出張を申請';
  return (
    <Modal title={title} onClose={onClose}>
      <div className="space-y-3">
        {approvedEdit && (
          <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800">
            承認済みの出張申請です。保存すると承認待ちに戻り、再度承認が必要になります。
          </p>
        )}
        {allowancesOnly ? (
          <p className="text-sm text-gray-700">{d.destination}（{d.start_date} 〜 {d.end_date}）の日当・加算金を調整します。日付や行き先は変更できません。</p>
        ) : (
          <>
            {units.length > 0 && (
              <div><label className="text-xs text-gray-600" htmlFor="trip-unit">部門</label>
                <select id="trip-unit" className={inp} value={d.unit_id} onChange={e => setD({ ...d, unit_id: e.target.value })}>
                  {!d.unit_id && <option value="">選んでください</option>}
                  {units.map(u => <option key={u.id} value={u.id}>{u.name}{u.position ? `（${u.position}）` : ''}</option>)}
                </select>
                <p className="mt-0.5 text-xs text-gray-500">{units.length > 1 ? 'どの部門の出張かを選びます。選んだ部門の承認者が承認します。' : '所属している部門です。この部門の承認者が承認します。'}</p>
              </div>
            )}
            <div><label className="text-xs text-gray-600" htmlFor="trip-destination">出張先</label><input id="trip-destination" className={inp} placeholder="例: 名古屋（A社 本社）" value={d.destination} onChange={e => setD({ ...d, destination: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-2">
              <div><label className="text-xs text-gray-600" htmlFor="trip-start">出発日</label><input id="trip-start" type="date" className={inp} value={d.start_date} onChange={e => setD({ ...d, start_date: e.target.value, end_date: d.end_date < e.target.value ? e.target.value : d.end_date })} /></div>
              <div><label className="text-xs text-gray-600" htmlFor="trip-end">帰着日</label><input id="trip-end" type="date" className={inp} min={d.start_date} value={d.end_date} onChange={e => setD({ ...d, end_date: e.target.value })} /></div>
            </div>
            {d.start_date && d.start_date < today && <p className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2">出発日が過ぎています（事後申請になります）。</p>}
            <div><label className="text-xs text-gray-600" htmlFor="trip-purpose">業務内容・目的</label><textarea id="trip-purpose" className={inp} rows={3} placeholder="例: A社 システム導入の立ち会い、現地での設定作業" value={d.purpose} onChange={e => setD({ ...d, purpose: e.target.value })} /></div>
          </>
        )}
        <AllowancePicker types={types} daily={d.daily} addons={d.addons} start={d.start_date} end={d.end_date} onChange={v => setD({ ...d, daily: v.daily, addons: v.addons })} />
      </div>
      <div className={modalFooter}>
        {error && <p role="alert" className="w-full rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <button type="button" className={btn} onClick={onClose}>閉じる</button>
        <button type="button" className={btnPrimary} disabled={saving || (!allowancesOnly && (!d.destination.trim() || !d.purpose.trim() || !d.start_date || !d.end_date))} onClick={save}>
          {saving ? '送信中…' : allowancesOnly ? '手当を更新' : d.id ? (approvedEdit ? '変更を保存して再承認' : resubmit ? '再申請する' : '更新する') : '申請する'}
        </button>
      </div>
    </Modal>
  );
}
