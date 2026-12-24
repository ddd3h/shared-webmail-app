'use client';
import Empty from '@/components/ui/Empty';
import { useCallback, useEffect, useState } from 'react';
import { Notice, api, btnPrimary, textAction } from '@/components/work/ui';
import VendorForm, { blankVendor, draftFromVendor, type VendorDraft } from './VendorForm';
import { AccountInfo, type Vendor } from './shared';

export default function VendorsPanel({ admin, onChanged }: { admin: boolean; onChanged: () => void }) {
  const [items, setItems] = useState<Vendor[]>([]);
  const [form, setForm] = useState<VendorDraft | null>(null);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/payments/vendors${admin ? '?all=1' : ''}`);
    if (res.ok) setItems((await res.json()).items);
  }, [admin]);
  useEffect(() => { load(); }, [load]);
  function flash(type: 'success' | 'error', text: string) { setMsg({ type, text }); setTimeout(() => setMsg(null), 6000); }

  async function verify(v: Vendor) {
    if (!confirm(`「${v.name}」の口座（${v.bank_name} ${v.branch_name} ${v.account_number}）を、請求書・契約書と照合して確認済にしますか？`)) return;
    const res = await api(`/api/payments/vendors/${v.id}/verify`, 'POST');
    if (res.ok) { flash('success', '口座を確認済にしました'); load(); onChanged(); } else flash('error', '確認できませんでした');
  }
  async function remove(v: Vendor) {
    if (!confirm(`「${v.name}」を削除しますか？（申請で使用済みの場合は無効になるだけです）`)) return;
    const res = await api(`/api/payments/vendors/${v.id}`, 'DELETE');
    if (res.ok) { const d = await res.json(); flash('success', d.deactivated ? '使用済みのため無効にしました' : '削除しました'); load(); onChanged(); }
  }

  return (
    <div className="space-y-4">
      <p className="hidden text-xs text-ink-2 md:block md:text-sm">振込先の取引先と口座です。口座番号は暗号化して保存され、管理者以外には末尾4桁しか表示されません。{admin && '口座情報を変更すると「確認済」が外れ、再確認するまで承認・振込ができません。'}</p>
      <p className="text-xs text-ink-2 md:hidden">振込先の取引先と口座です。{admin ? '口座情報を変更すると「確認済」が外れ、再確認するまで承認・振込ができません。' : '登録した口座は、管理者が確認するまで承認されません。'}</p>
      <Notice msg={msg} />
      <div className="flex justify-end"><button className={btnPrimary} onClick={() => setForm(blankVendor())}>＋ 取引先を登録</button></div>
      <div className="rows">
        {items.length === 0 && <Empty icon="bank" title="取引先はまだ登録されていません" />}
        {items.map(v => (
          <div key={v.id} className={`row flex flex-wrap items-center gap-x-4 gap-y-2 ${v.is_active ? '' : 'opacity-60'}`}>
            <div className="min-w-0 flex-1 basis-64"><AccountInfo v={v} plain /></div>
            {!v.is_active && <p className="text-xs text-ink-3">無効（新しい申請では選べません）</p>}
            {admin && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {!v.verified && <button className="btn-secondary btn-sm min-h-10 md:min-h-8" onClick={() => verify(v)}>口座を確認済にする</button>}
                <button className={`${textAction} text-ink-2 hover:text-ink`} onClick={() => setForm(draftFromVendor(v))}>編集</button>
                <button className={`${textAction} text-alert`} onClick={() => remove(v)}>削除</button>
              </div>
            )}
          </div>
        ))}
      </div>
      {form && <VendorForm initial={form} admin={admin} onClose={() => setForm(null)} onSaved={(_id, m) => { setForm(null); flash('success', m); load(); onChanged(); }} />}
    </div>
  );
}
