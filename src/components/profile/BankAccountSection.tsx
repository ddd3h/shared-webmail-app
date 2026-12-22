'use client';
import { useCallback, useEffect, useState } from 'react';
import FoldCard from '@/components/mobile/FoldCard';
import { Notice, api, btnPrimary, inp } from '@/components/work/ui';
import { ACCOUNT_TYPE_LABEL, type AccountType } from '@/lib/payment';

type Account = {
  bank_name: string; bank_code: string; branch_name: string; branch_code: string; account_type: AccountType;
  account_number: string; account_holder: string; verified: boolean;
};
const HOLDER_HELP = '口座名義は、全銀の振込データに使えるカナ・英数字で入力してください（例: ヤマダ タロウ）。「全銀」の文字種は全角カタカナ・英大文字・数字です';
const FORMAT_HELP = '入力を確認してください。銀行コードは4桁、支店コードは3桁、口座番号は4〜7桁の数字です';
const errorText = (fields: string[]) => (fields.includes('account_holder') ? HOLDER_HELP : FORMAT_HELP);

const blank = { bank_name: '', bank_code: '', branch_name: '', branch_code: '', account_type: 'ordinary' as AccountType, account_number: '', account_holder: '' };

// My own receiving account (in the profile). Salary and reimbursements are sent here by finance staff, so it has to be one that can go into a 全銀 file.
export default function BankAccountSection() {
  const [d, setD] = useState(blank);
  const [saved, setSaved] = useState<Account | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const res = await fetch('/api/bank-accounts/me');
      if (!res.ok) throw new Error('failed');
      const { account } = await res.json();
      if (account) { setSaved(account); setD({ bank_name: account.bank_name, bank_code: account.bank_code, branch_name: account.branch_name, branch_code: account.branch_code, account_type: account.account_type, account_number: account.account_number, account_holder: account.account_holder }); }
    } catch {
      setLoadError(true);
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function save() {
    setSaving(true); setMsg(null);
    try {
      const res = await api('/api/bank-accounts/me', 'PUT', d);
      if (res.ok) {
        const b = await res.json();
        setSaved(b.account);
        setMsg({ type: 'success', text: b.account.verified ? '変更はありません' : '保存しました。経理担当または管理者が内容を確認すると、振込の対象になります' });
      } else {
        const e = await res.json().catch(() => ({}));
        setMsg({ type: 'error', text: e.error === 'reauth_required' ? '安全のため、もう一度ログインしてから操作してください' : e.fields?.length ? errorText(e.fields) : '保存できませんでした。入力内容をご確認ください' });
      }
    } catch {
      setMsg({ type: 'error', text: '通信エラーで保存できませんでした' });
    } finally { setSaving(false); }
  }

  const badge = saved ? (saved.verified ? '経理確認済' : '確認待ち') : '未登録';
  const statusStyle = saved
    ? (saved.verified ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-700')
    : 'border-gray-200 bg-gray-100 text-gray-600';
  return (
    <FoldCard id="bank" title="受取口座" label="受取口座" badge={loaded && !loadError ? badge : undefined} defaultOpen className="card rounded-2xl p-5" bodyClass="space-y-3">
      {!loaded ? <p className="text-sm text-gray-500">読み込み中…</p> : loadError ? (
        <div className="rounded-xl border border-gray-200 bg-white px-4 py-8 text-center" role="alert">
          <p className="text-sm text-red-700">受取口座を読み込めませんでした。時間をおいてもう一度お試しください。</p>
          <button type="button" onClick={() => { setLoaded(false); void load(); }} className="btn btn-secondary btn-sm mt-3 max-md:min-h-10 max-md:h-10">再読み込み</button>
        </div>
      ) : (
        <>
          <div className="hidden flex-wrap items-center gap-2 md:flex">
            <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusStyle}`}>{badge}</span>
          </div>
        <p className="text-xs text-gray-500">給与・報酬・経費の立替金を受け取る口座です。登録しておくと、支払日の一括振込にそのまま使われます。口座番号は暗号化して保存され、本人と経理担当・管理者が見られます。</p>
        <div className="grid grid-cols-[1fr_6rem] gap-2">
          <div><label className="text-xs text-gray-600" htmlFor="bank-name">銀行名</label><input id="bank-name" className={`${inp} max-md:min-h-10`} placeholder="みずほ銀行" value={d.bank_name} onChange={set('bank_name')} /></div>
          <div><label className="text-xs text-gray-600" htmlFor="bank-code">銀行コード</label><input id="bank-code" className={`${inp} max-md:min-h-10`} inputMode="numeric" maxLength={4} placeholder="0001" value={d.bank_code} onChange={set('bank_code')} /></div>
        </div>
        <div className="grid grid-cols-[1fr_6rem] gap-2">
          <div><label className="text-xs text-gray-600" htmlFor="branch-name">支店名</label><input id="branch-name" className={`${inp} max-md:min-h-10`} placeholder="新宿支店" value={d.branch_name} onChange={set('branch_name')} /></div>
          <div><label className="text-xs text-gray-600" htmlFor="branch-code">支店コード</label><input id="branch-code" className={`${inp} max-md:min-h-10`} inputMode="numeric" maxLength={3} placeholder="123" value={d.branch_code} onChange={set('branch_code')} /></div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div><label className="text-xs text-gray-600" htmlFor="bank-account-type">預金種目</label>
            <select id="bank-account-type" className={`${inp} max-md:min-h-10`} value={d.account_type} onChange={set('account_type')}>
              {(Object.keys(ACCOUNT_TYPE_LABEL) as AccountType[]).map(t => <option key={t} value={t}>{ACCOUNT_TYPE_LABEL[t]}</option>)}
            </select></div>
          <div><label className="text-xs text-gray-600" htmlFor="bank-account-number">口座番号</label><input id="bank-account-number" className={`${inp} max-md:min-h-10`} inputMode="numeric" maxLength={7} placeholder="1234567" value={d.account_number} onChange={set('account_number')} /></div>
        </div>
        <div><label className="text-xs text-gray-600" htmlFor="bank-account-holder">口座名義（カナ）</label><input id="bank-account-holder" className={`${inp} max-md:min-h-10`} placeholder="ヤマダ タロウ" value={d.account_holder} onChange={set('account_holder')} /></div>
        <div role="status" aria-live="polite"><Notice msg={msg} /></div>
        <div className="flex justify-end">
          <button className={`${btnPrimary} max-md:min-h-10`} disabled={saving || !d.bank_name.trim() || !d.branch_name.trim() || !d.account_number || !d.account_holder.trim()} onClick={save}>{saving ? '保存中…' : '保存'}</button>
        </div>
        {saved?.verified && <p className="text-[11px] text-gray-500">口座の内容を変えると「確認済」が外れ、経理担当が改めて確認するまで振込の対象になりません。</p>}
        </>
      )}
    </FoldCard>
  );
}
