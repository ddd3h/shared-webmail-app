'use client';
import { useCallback, useEffect, useState } from 'react';
import FoldCard from '@/components/mobile/FoldCard';

type Info = { name: string; email: string; is_admin: boolean; worker_type: string; withholding?: string | null; affiliations?: { unit: string; position: string | null }[]; mattermost_linked: boolean };

// Who the company has on file: name, e-mail, kind of work, unit and position, Mattermost link. Read only here; an administrator changes them.
export default function PersonalInfoSection() {
  const [info, setInfo] = useState<Info | null>(null);
  const [loadError, setLoadError] = useState(false);
  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const r = await fetch('/api/profile/info');
      if (!r.ok) throw new Error('failed');
      setInfo(await r.json());
    } catch {
      setLoadError(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const rows: [string, string][] = info ? [
    ['名前', info.name], ['メールアドレス', info.email], ['区分', info.worker_type], ...(info.withholding ? [['源泉徴収（所得税）', info.withholding] as [string, string]] : []),
    ['所属・役職', (info.affiliations ?? []).length ? (info.affiliations ?? []).map(a => (a.position ? `${a.unit}（${a.position}）` : a.unit)).join('、') : '未設定'],
    ['システムの権限', info.is_admin ? '管理者' : '一般'], ['Mattermost連携', info.mattermost_linked ? '連携済み（通知のDMが届きます）' : '未連携'],
  ] : [];
  return (
    <FoldCard title="個人情報" label="個人情報" className="card rounded-2xl p-5" bodyClass="space-y-4" defaultOpen>
      {!info ? (loadError ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          <p>個人情報を読み込めませんでした。時間をおいてもう一度お試しください。</p>
          <button type="button" onClick={() => void load()} className="btn btn-secondary btn-sm mt-2 max-md:min-h-10 max-md:h-10">再読み込み</button>
        </div>
      ) : <p className="text-sm text-gray-500">読み込み中…</p>) : (
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          {rows.map(([k, v]) => <div key={k}><dt className="mb-0.5 text-xs text-gray-500">{k}</dt><dd className="font-medium text-gray-900 wrap-break-word">{v}</dd></div>)}
        </dl>
      )}
      <p className="text-xs text-gray-500">名前・メールアドレス・区分・所属・役職・権限は管理者が、源泉徴収の欄は経理担当が登録します。変更が必要なときは管理者に依頼してください。</p>
    </FoldCard>
  );
}
