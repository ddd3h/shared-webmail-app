'use client';
import { useCallback, useEffect, useState } from 'react';
import { Modal, Notice, api, btn, btnPrimary, currentMonth, inp, yen } from '@/components/work/ui';
import { MAX_AMOUNT, transferAmount } from '@/lib/payment';
import { dueDayLabel, RECURRING_LEAD_DAYS } from '@/lib/recurring-payment';
import { todayJst, type Vendor } from './shared';

type Plan = {
  id: string; vendor: Vendor; title: string; amount: number; deduction_amount: number; fee: number; fee_bearer: 'us' | 'vendor';
  description: string | null; due_day: number; starts_month: string; ends_month: string | null; active: boolean;
  next_due_date: string | null; next_create_date: string | null; next_status: 'pending' | 'approved' | 'rejected' | 'paid' | null;
};
type Form = {
  vendor_id: string; title: string; amount: string; deduction_amount: string; fee: string; fee_bearer: 'us' | 'vendor';
  due_day: string; starts_month: string; ends_month: string; description: string;
};
const ERRORS: Record<string, string> = {
  invalid_body: '入力を確かめてください（金額・支払期日・開始月など）',
  invalid_vendor: '選べない取引先です。取引先を選び直してください',
  overlap: '同じ取引先・同じ件名で、期間が重なる定期登録がすでにあります（同じ月に二重に払うことになります）',
};
const dayOptions = [{ v: 0, l: '末日' }, ...Array.from({ length: 31 }, (_, i) => ({ v: i + 1, l: `${i + 1}日` }))];
const monthText = (m: string) => `${m.slice(0, 4)}年${Number(m.slice(5))}月`;
const dateText = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
const NEXT_STATUS: Record<'pending' | 'approved' | 'rejected' | 'paid', { l: string; c: string }> = {
  pending: { l: '承認待ち', c: 'bg-amber-50 text-amber-700' },
  approved: { l: '振込待ち', c: 'bg-blue-50 text-blue-700' },
  rejected: { l: '却下（修正してください）', c: 'bg-red-50 text-red-600' },
  paid: { l: '振込済', c: 'bg-emerald-50 text-emerald-700' },
};

// 毎月の振込申請の定期登録。登録した内容から、支払期日の25日前に、承認待ちの申請が毎日1回だけ自動作成される。
export default function RecurringPayments({ vendors }: { vendors: Vendor[] }) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Form | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const say = (m: { type: 'success' | 'error'; text: string }) => { setMsg(m); setTimeout(() => setMsg(null), 6000); };

  const load = useCallback(() => fetch('/api/payments/recurring').then(r => r.json()).then(d => setPlans(d.items ?? [])).catch(() => setPlans([])), []);
  useEffect(() => { load(); }, [load]);

  const blank = (): Form => ({
    vendor_id: '', title: '', amount: '', deduction_amount: '', fee: '', fee_bearer: 'us',
    due_day: '0', starts_month: currentMonth(), ends_month: '', description: '',
  });
  const num = (s: string) => Math.round(Number(s) || 0);
  const preview = form ? transferAmount({ amount: num(form.amount), deduction_amount: num(form.deduction_amount), fee: num(form.fee), fee_bearer: form.fee_bearer }) : 0;
  const selectedVendor = vendors.find(v => v.id === form?.vendor_id);

  function startNew() { setEditId(null); setForm(blank()); setFormError(null); setOpen(true); }
  function startEdit(p: Plan) {
    setEditId(p.id);
    setFormError(null);
    setForm({
      vendor_id: p.vendor.id, title: p.title, amount: String(p.amount), deduction_amount: p.deduction_amount ? String(p.deduction_amount) : '',
      fee: p.fee ? String(p.fee) : '', fee_bearer: p.fee_bearer, due_day: String(p.due_day),
      starts_month: p.starts_month, ends_month: p.ends_month ?? '', description: p.description ?? '',
    });
    setOpen(true);
  }

  async function save() {
    if (!form) return;
    setSaving(true);
    setFormError(null);
    try {
      const body = {
        vendor_id: form.vendor_id, title: form.title.trim(), amount: num(form.amount), deduction_amount: num(form.deduction_amount), fee: num(form.fee),
        fee_bearer: form.fee_bearer, due_day: Number(form.due_day), starts_month: form.starts_month, ends_month: form.ends_month || null,
        description: form.description.trim() || null,
      };
      const res = editId ? await api(`/api/payments/recurring/${editId}`, 'PUT', body) : await api('/api/payments/recurring', 'POST', body);
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(ERRORS[e.error] ?? '保存に失敗しました。入力内容を確認してください'); }
      setOpen(false); setForm(null); setFormError(null); setEditId(null); say({ type: 'success', text: editId ? '定期登録を変更しました。作られた申請の金額は変わりません' : `定期登録しました。支払期日の${RECURRING_LEAD_DAYS}日前から、承認待ちの申請を作ります` }); load();
    } catch (e: any) { setFormError(e.message); } finally { setSaving(false); }
  }

  async function toggle(p: Plan) {
    const body = {
      vendor_id: p.vendor.id, title: p.title, amount: p.amount, deduction_amount: p.deduction_amount, fee: p.fee, fee_bearer: p.fee_bearer,
      due_day: p.due_day, starts_month: p.starts_month, ends_month: p.ends_month, description: p.description, active: !p.active,
    };
    const res = await api(`/api/payments/recurring/${p.id}`, 'PUT', body);
    if (!res.ok) say({ type: 'error', text: ERRORS[(await res.json().catch(() => ({})))?.error] ?? '変更できませんでした' }); else load();
  }
  async function remove(p: Plan) {
    if (!confirm(`「${p.vendor.name} 宛 ${p.title}」の定期登録を削除します。すでに作られた申請は残ります。よろしいですか？`)) return;
    const res = await api(`/api/payments/recurring/${p.id}`, 'DELETE');
    if (!res.ok) say({ type: 'error', text: '削除できませんでした' }); else load();
  }

  const today = todayJst();
  const thisMonth = currentMonth();
  return (
    <section className="rounded-xl border border-gray-200 bg-white">
      <div className="flex items-center gap-2 p-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="shrink-0 text-sm font-bold text-gray-900">定期登録（毎月）</span>
          <span className="shrink-0 rounded-sm bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-600">{plans?.length ?? 0}件</span>
          <span className="hidden truncate text-xs text-gray-400 sm:inline">毎月の支払いを自動で申請</span>
        </div>
        <button className={`${btn} min-h-10 shrink-0 whitespace-nowrap md:min-h-0`} onClick={startNew}>＋ 定期登録を追加</button>
      </div>
      <div className="border-t border-gray-100 px-3 py-2 space-y-2">
        <p className="hidden text-xs text-gray-500 md:block">登録した内容から、支払期日の{RECURRING_LEAD_DAYS}日前に、承認待ちの振込申請を毎日1回だけ自動作成します（同じ月に二度は作りません）。承認・振込は今までどおりです。作ったあとに取り下げた月は、作り直しません。</p>
        <p className="text-xs text-gray-500 md:hidden">支払期日の{RECURRING_LEAD_DAYS}日前に、承認待ちの振込申請を自動作成します。</p>
        <Notice msg={msg} />
        {plans === null ? <p className="text-sm text-gray-400">読み込み中…</p> : plans.length === 0 ? <p className="rounded-lg border border-dashed border-gray-200 px-3 py-2 text-center text-xs text-gray-400 md:py-4 md:text-sm">まだ定期登録はありません</p> : (
          <ul className="space-y-1.5">
            {plans.map(p => (
              <li key={p.id} className={`rounded-xl border p-2.5 text-sm ${p.active ? 'border-gray-200' : 'border-gray-100 opacity-60'}`}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-medium text-gray-900">{p.vendor.name} 宛</span>
                  <span className="text-gray-700 flex-1 min-w-32">{p.title}</span>
                  <span className="font-semibold tabular-nums">{yen(p.amount)}</span>
                  <span className={`rounded-sm px-1.5 py-0.5 text-[11px] ${p.active ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>{p.active ? '有効' : '停止中'}</span>
                  {!p.vendor.is_active && <span className="rounded-sm bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-700">取引先が無効（作りません）</span>}
                  {p.active && !p.next_due_date && p.starts_month > thisMonth && <span className="rounded-sm bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-500">開始前</span>}
                  {p.active && !p.next_due_date && p.starts_month <= thisMonth && <span className="rounded-sm bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-500">期間終了</span>}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
                  <span>{dueDayLabel(p.due_day)}</span>
                  <span>{monthText(p.starts_month)}〜{p.ends_month ? monthText(p.ends_month) : '（続く）'}</span>
                  {p.active && p.next_due_date && <span className="rounded-sm bg-gray-100 px-1.5 py-0.5 text-gray-700">次回 支払期日 {dateText(p.next_due_date)}</span>}
                  {p.active && p.next_status && <span className={`rounded-sm px-1.5 py-0.5 ${NEXT_STATUS[p.next_status].c}`}>次回分は{NEXT_STATUS[p.next_status].l}</span>}
                  {p.active && !p.next_status && p.next_create_date && p.next_create_date <= today && <span className="rounded-sm bg-amber-50 px-1.5 py-0.5 text-amber-700">作成期間中</span>}
                  {p.active && !p.next_status && p.next_create_date && p.next_create_date > today && <span className="rounded-sm bg-gray-100 px-1.5 py-0.5 text-gray-500">自動作成 {dateText(p.next_create_date)}</span>}
                  {p.amount !== transferAmount({ amount: p.amount, deduction_amount: p.deduction_amount, fee: p.fee, fee_bearer: p.fee_bearer }) && <span>振込額 {yen(transferAmount({ amount: p.amount, deduction_amount: p.deduction_amount, fee: p.fee, fee_bearer: p.fee_bearer }))}</span>}
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button className={`${btn} min-h-10 !px-3 !py-1.5 text-xs md:min-h-0 md:!px-2 md:!py-1`} onClick={() => toggle(p)}>{p.active ? '止める' : '再開'}</button>
                  <button className={`${btn} min-h-10 !px-3 !py-1.5 text-xs md:min-h-0 md:!px-2 md:!py-1`} onClick={() => startEdit(p)}>変更</button>
                  <button className={`${btn} min-h-10 !px-3 !py-1.5 text-xs text-red-600 md:min-h-0 md:!px-2 md:!py-1`} onClick={() => remove(p)}>削除</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {open && form && (
        <Modal title={editId ? '定期登録を変更' : '定期登録を追加'} onClose={() => { setOpen(false); setForm(null); setEditId(null); }}>
          <div className="space-y-3">
            <div>
              <label className="text-xs text-gray-600">振込先（取引先）</label>
              <select className={inp} value={form.vendor_id} onChange={e => setForm({ ...form, vendor_id: e.target.value })}>
                <option value="">選択してください</option>
                {vendors.filter(v => v.is_active || v.id === form.vendor_id).map(v => <option key={v.id} value={v.id}>{v.name}（{v.bank_name} {v.branch_name} {v.account_masked}）{v.verified ? '' : ' ※口座未確認'}</option>)}
              </select>
              {selectedVendor && !selectedVendor.verified && <p className="mt-1 text-xs text-amber-700">口座が未確認です。管理者が確認するまで承認されません。</p>}
            </div>
            <div><label className="text-xs text-gray-600">件名・内容</label><input className={inp} placeholder="例: 事務所家賃" value={form.title} maxLength={200} onChange={e => setForm({ ...form, title: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-2">
              <div><label className="text-xs text-gray-600">請求金額（円・税込）</label><input type="number" min={1} max={MAX_AMOUNT} className={`${inp} text-right`} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></div>
              <div>
                <label className="text-xs text-gray-600">毎月の支払期日</label>
                <select className={inp} value={form.due_day} onChange={e => setForm({ ...form, due_day: e.target.value })}>
                  {dayOptions.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
                </select>
              </div>
              <div className="col-span-2 grid grid-cols-2 gap-2 text-xs text-gray-600">
                <label className="block min-w-0"><span className="mb-0.5 block">開始月</span><input aria-label="最初の支払期日の月" className={inp} type="month" value={form.starts_month} onChange={e => setForm({ ...form, starts_month: e.target.value })} /></label>
                <label className="block min-w-0"><span className="mb-0.5 block">終了月（空なら続く）</span><input aria-label="最後の支払期日の月（空なら続く）" className={inp} type="month" value={form.ends_month} onChange={e => setForm({ ...form, ends_month: e.target.value })} /></label>
              </div>
              <div><label className="text-xs text-gray-600">控除（源泉所得税など・円）</label><input type="number" min={0} className={`${inp} text-right`} value={form.deduction_amount} onChange={e => setForm({ ...form, deduction_amount: e.target.value })} /></div>
              <div><label className="text-xs text-gray-600">振込手数料（円）</label><input type="number" min={0} className={`${inp} text-right`} value={form.fee} onChange={e => setForm({ ...form, fee: e.target.value })} /></div>
            </div>
            <div><label className="text-xs text-gray-600">振込手数料の負担</label>
              <select className={inp} value={form.fee_bearer} onChange={e => setForm({ ...form, fee_bearer: e.target.value as 'us' | 'vendor' })}><option value="us">当方負担</option><option value="vendor">先方負担（振込額から差し引く）</option></select></div>
            <div className={`flex justify-between rounded-lg px-3 py-2 font-bold ${preview < 0 ? 'bg-red-50 text-red-700' : 'bg-blue-50 text-blue-900'}`}><span>振込額</span><span className="tabular-nums">{yen(preview)}</span></div>
            <div><label className="text-xs text-gray-600">備考</label><textarea className={inp} rows={2} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></div>
            {formError && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{formError}</p>}
          </div>
          <div className="sticky -bottom-4 z-10 -mx-4 mt-4 -mb-[calc(env(safe-area-inset-bottom)+1rem)] flex justify-end gap-2 border-t border-gray-100 bg-white px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3 md:-mb-4 md:pb-3">
            <button className={`${btn} min-h-10 md:min-h-0`} onClick={() => { setOpen(false); setForm(null); setEditId(null); setFormError(null); }}>閉じる</button>
            <button className={`${btnPrimary} min-h-10 md:min-h-0`} disabled={saving || preview < 0 || !form.vendor_id || !form.title.trim() || !form.amount || !form.starts_month} onClick={save}>{saving ? '送信中…' : editId ? '変更を保存' : '登録する'}</button>
          </div>
        </Modal>
      )}
    </section>
  );
}
