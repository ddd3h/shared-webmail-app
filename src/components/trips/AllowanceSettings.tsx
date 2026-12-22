'use client';
import { useCallback, useEffect, useState } from 'react';
import { Modal, Notice, api, btn, btnPrimary, inp, yen, modalFooter, LoadError } from '@/components/work/ui';
import { KIND_LABEL, UNIT_LABEL, type RateType } from './shared';

type Draft = { id?: string; name: string; kind: 'daily' | 'addon'; unit: 'per_day' | 'per_night' | 'per_trip'; amount: string; description: string; sort: string; is_active: boolean };

export default function AllowanceSettings({ onChanged }: { onChanged: () => void }) {
  const [items, setItems] = useState<RateType[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const res = await fetch('/api/trips/allowance-types?all=1');
      if (res.ok) setItems((await res.json()).items);
      else setLoadError('手当の設定を読み込めませんでした。');
    } catch {
      setLoadError('手当の設定を読み込めませんでした。');
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  function flash(type: 'success' | 'error', text: string) { setMsg({ type, text }); setTimeout(() => setMsg(null), 4000); }

  const blank = (): Draft => ({ name: '', kind: 'addon', unit: 'per_day', amount: '', description: '', sort: String((items.at(-1)?.sort ?? 0) + 10), is_active: true });

  async function save() {
    if (!draft) return;
    setSaveError(null);
    const body = { name: draft.name, kind: draft.kind, unit: draft.unit, amount: Math.round(Number(draft.amount)), description: draft.description || null, sort: Number(draft.sort) || 0, is_active: draft.is_active };
    const res = draft.id ? await api(`/api/trips/allowance-types/${draft.id}`, 'PUT', body) : await api('/api/trips/allowance-types', 'POST', body);
    if (res.ok) { setDraft(null); setSaveError(null); flash('success', '保存しました'); load(); onChanged(); } else setSaveError('保存に失敗しました。名称と金額（0以上の整数）を確認してください');
  }
  async function remove(t: RateType) {
    if (!confirm(`「${t.name}」を削除しますか？（申請で使用済みの場合は無効になるだけです）`)) return;
    const res = await api(`/api/trips/allowance-types/${t.id}`, 'DELETE');
    if (res.ok) { const d = await res.json(); flash('success', d.deactivated ? '使用済みのため無効にしました' : '削除しました'); load(); onChanged(); }
  }

  return (
    <div className="space-y-4">
      <p className="hidden text-sm text-gray-600 md:block">出張申請で選べる<b>日当</b>（出張ごとに1つ）と、<b>業務内容による加算金</b>（該当するものを複数）を設定します。金額を変えても、すでに申請された出張の手当は変わりません。</p>
      <Notice msg={msg} />
      {loadError && <LoadError message={loadError} onRetry={load} />}
      <div className="flex justify-end"><button type="button" className={btnPrimary} onClick={() => { setSaveError(null); setDraft(blank()); }}>＋ 手当を追加</button></div>
      {loadError ? null : !loaded ? (
        <p role="status" className="rounded-xl border border-gray-200 bg-white px-4 py-8 text-center text-sm text-gray-500">読み込み中…</p>
      ) : (
        <div className="rounded-xl border border-gray-200 bg-white overflow-hidden md:overflow-x-auto">
          <table className="block w-full text-sm md:table">
            <thead className="hidden bg-gray-50 text-xs text-gray-500 md:table-header-group"><tr><th className="px-3 py-2 text-left">名称</th><th className="px-3 py-2 text-left">種類</th><th className="px-3 py-2 text-right">金額</th><th className="px-3 py-2 text-left">単位</th><th className="px-3 py-2 text-left">状態</th><th /></tr></thead>
            <tbody className="block divide-y divide-gray-100 md:table-row-group">
              {loaded && items.length === 0 && !loadError && (
                <tr className="block md:table-row"><td colSpan={6} className="block px-3 py-8 text-center text-sm text-gray-500 md:table-cell">手当の項目はありません</td></tr>
              )}
              {items.map(t => (
                <tr key={t.id} className={`grid grid-cols-12 items-center gap-x-2 gap-y-1.5 p-3 md:table-row md:p-0 ${t.is_active ? '' : 'text-gray-500'}`}>
                  <td className="col-span-12 min-w-0 md:table-cell md:px-3 md:py-2 md:whitespace-normal md:min-w-40"><div className="font-medium">{t.name}</div>{t.description && <div className="text-[11px] text-gray-500">{t.description}</div>}</td>
                  <td className="col-span-3 text-xs md:table-cell md:px-3 md:py-2 md:text-sm md:whitespace-nowrap">{KIND_LABEL[t.kind]}</td>
                  <td className="col-span-3 text-xs tabular-nums md:table-cell md:px-3 md:py-2 md:text-right md:text-sm md:whitespace-nowrap">{yen(t.amount)}</td>
                  <td className="col-span-3 text-xs md:table-cell md:px-3 md:py-2 md:text-sm md:whitespace-nowrap">{UNIT_LABEL[t.unit]}</td>
                  <td className="col-span-3 text-xs md:table-cell md:px-3 md:py-2 md:text-sm md:whitespace-nowrap">{t.is_active ? '有効' : '無効'}</td>
                  <td className="col-span-12 flex justify-end gap-1 border-t border-gray-100 pt-1.5 md:table-cell md:border-0 md:px-3 md:py-2 md:pt-2 md:text-right md:text-xs md:whitespace-nowrap">
                    <button type="button" className="inline-flex min-h-10 items-center rounded-lg px-2.5 text-xs font-medium text-blue-600 hover:bg-blue-50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500" onClick={() => { setSaveError(null); setDraft({ id: t.id, name: t.name, kind: t.kind, unit: t.unit, amount: String(t.amount), description: t.description || '', sort: String(t.sort), is_active: t.is_active }); }}>編集</button>
                    <button type="button" className="inline-flex min-h-10 items-center rounded-lg px-2.5 text-xs font-medium text-red-600 hover:bg-red-50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500" onClick={() => remove(t)}>削除</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {draft && (
        <Modal title={draft.id ? '手当を編集' : '手当を追加'} onClose={() => setDraft(null)}>
          <div className="space-y-3">
            <div><label className="text-xs text-gray-600" htmlFor="allowance-name">名称</label><input id="allowance-name" className={inp} placeholder="例: 現場作業手当" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-2">
              <div><label className="text-xs text-gray-600" htmlFor="allowance-kind">種類</label>
                <select id="allowance-kind" className={inp} value={draft.kind} onChange={e => setDraft({ ...draft, kind: e.target.value as 'daily' | 'addon' })}><option value="daily">日当（1つだけ選ぶ）</option><option value="addon">加算金（複数選べる）</option></select></div>
              <div><label className="text-xs text-gray-600" htmlFor="allowance-unit">単位</label>
                <select id="allowance-unit" className={inp} value={draft.unit} onChange={e => setDraft({ ...draft, unit: e.target.value as Draft['unit'] })}><option value="per_day">1日あたり（日数分）</option><option value="per_night">1泊あたり（泊数分）</option><option value="per_trip">1回あたり（定額）</option></select></div>
              <div><label className="text-xs text-gray-600" htmlFor="allowance-amount">金額（円）</label><input id="allowance-amount" type="number" min={0} className={`${inp} text-right`} value={draft.amount} onChange={e => setDraft({ ...draft, amount: e.target.value })} /></div>
              <div><label className="text-xs text-gray-600" htmlFor="allowance-sort">表示順</label><input id="allowance-sort" type="number" min={0} className={`${inp} text-right`} value={draft.sort} onChange={e => setDraft({ ...draft, sort: e.target.value })} /></div>
            </div>
            <div><label className="text-xs text-gray-600" htmlFor="allowance-desc">説明（申請画面に表示）</label><input id="allowance-desc" className={inp} placeholder="例: 客先・現場での作業がある場合" value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} /></div>
            <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg text-sm focus-within:ring-2 focus-within:ring-blue-500"><input type="checkbox" className="h-5 w-5 accent-blue-600 md:h-4 md:w-4" checked={draft.is_active} onChange={e => setDraft({ ...draft, is_active: e.target.checked })} />申請画面で選べるようにする</label>
          </div>
          <div className={modalFooter}>
            {saveError && <p role="alert" className="w-full rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{saveError}</p>}
            <button type="button" className={btn} onClick={() => setDraft(null)}>閉じる</button><button type="button" className={btnPrimary} disabled={!draft.name.trim() || draft.amount === ''} onClick={save}>保存</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
