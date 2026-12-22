'use client';
import { useCallback, useEffect, useState } from 'react';
import FoldCard from '@/components/mobile/FoldCard';
import { Notice, api, btnPrimary, inp } from '@/components/work/ui';

// My home address (in the profile). Own-car expense claims are worked out from here to where I went.
export default function HomeAddressSection() {
  const [value, setValue] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const res = await fetch('/api/profile/home');
      if (!res.ok) throw new Error('failed');
      const d = await res.json();
      setSaved(d.home_address ?? null); setValue(d.home_address ?? '');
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
      const res = await api('/api/profile/home', 'PUT', { home_address: value.trim() || null });
      if (res.ok) { const d = await res.json(); setSaved(d.home_address); setValue(d.home_address ?? ''); setMsg({ type: 'success', text: d.home_address ? '自宅を保存しました' : '自宅を削除しました' }); }
      else {
        const e = await res.json().catch(() => ({}));
        setMsg({ type: 'error', text: e.error === 'invalid_body' ? '保存できませんでした。300文字までです' : '保存できませんでした。時間をおいてもう一度お試しください' });
      }
    } catch {
      setMsg({ type: 'error', text: '通信エラーで保存できませんでした' });
    } finally { setSaving(false); }
  }

  return (
    <FoldCard id="home" title="自宅" label="自宅" badge={loaded && !loadError ? (saved ? '登録済' : '未登録') : undefined} className="card rounded-2xl p-5" bodyClass="space-y-3">
      {!loaded ? <p className="text-sm text-gray-500">読み込み中…</p> : loadError ? (
        <div className="rounded-xl border border-gray-200 bg-white px-4 py-6 text-center" role="alert">
          <p className="text-sm text-red-700">自宅の住所を読み込めませんでした。時間をおいてもう一度お試しください。</p>
          <button type="button" onClick={() => { setLoaded(false); void load(); }} className="btn btn-secondary btn-sm mt-3 max-md:min-h-10 max-md:h-10">再読み込み</button>
        </div>
      ) : (
        <>
          <p className="text-xs text-gray-500">自家用車で出かけたときの経費（ガソリン代などの走行距離）を、ここから行き先までの往復で計算します。住所は本人だけが編集でき、経費申請で自宅から出発した申請には出発地として承認者・経理担当にも表示されます。</p>
          <div>
            <label className="text-xs text-gray-600" htmlFor="home-address">自宅の住所</label>
            <input id="home-address" className={`${inp} max-md:min-h-10`} placeholder="例: 東京都新宿区西新宿2-8-1" maxLength={300} value={value} onChange={e => setValue(e.target.value)} />
          </div>
          <div role="status" aria-live="polite"><Notice msg={msg} /></div>
          <div className="flex justify-end"><button className={`${btnPrimary} max-md:min-h-10`} disabled={saving || value.trim() === (saved ?? '')} onClick={save}>{saving ? '保存中…' : '自宅を保存'}</button></div>
        </>
      )}
    </FoldCard>
  );
}
