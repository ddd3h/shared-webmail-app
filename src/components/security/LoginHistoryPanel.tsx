'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { reasonLabel } from './types';

type Log = { id: string; success: boolean; reason: string | null; ip: string; device: string; place: string | null; network_type: string | null; at: string; email: string; name: string | null };
const when = (iso: string) => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const NETWORK: Record<string, string> = { public: '公共', semi_public: '学校/病院', hosting: 'VPN/DC', residential: '自宅/オフィス' };

// ログインの成功・失敗の履歴。メール・IP・場所・組織で探せて、新しい順に50件ずつ読み込む。
export default function LoginHistoryPanel() {
  const [q, setQ] = useState('');
  const [onlyFailed, setOnlyFailed] = useState(false);
  const [rows, setRows] = useState<Log[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const seq = useRef(0); // an answer to an older search must not replace the newer one

  const load = useCallback(async (query: string, failed: boolean, before?: string) => {
    const my = ++seq.current;
    const sp = new URLSearchParams({ limit: '50' });
    if (query) sp.set('q', query);
    if (failed) sp.set('failed', '1');
    if (before) sp.set('before', before);
    const r = await fetch(`/api/admin/login-logs?${sp}`, { cache: 'no-store' }).catch(() => null);
    if (my !== seq.current) return;
    const d = r?.ok ? await r.json() : { items: [], next: null };
    setRows(cur => (before ? [...(cur ?? []), ...d.items] : d.items));
    setNext(d.next ?? null);
    setMore(false);
  }, []);

  // typing searches after a short pause, not on every key
  useEffect(() => { const t = setTimeout(() => { setRows(null); void load(q, onlyFailed); }, 250); return () => clearTimeout(t); }, [q, onlyFailed, load]);

  return (
    <section aria-label="ログイン履歴" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input type="search" aria-label="履歴を検索" placeholder="メール・IP・組織・場所で検索…" className="input min-w-48 max-w-sm flex-1 text-sm max-md:min-h-10" value={q} onChange={e => setQ(e.target.value)} />
        <label className="flex min-h-10 cursor-pointer items-center gap-1.5 text-sm text-ink-2 md:min-h-0"><input type="checkbox" className="h-4 w-4" checked={onlyFailed} onChange={e => setOnlyFailed(e.target.checked)} />失敗だけ</label>
        <button onClick={() => { setRows(null); void load(q, onlyFailed); }} className="btn btn-secondary btn-sm max-md:min-h-10">更新</button>
      </div>
      {rows === null ? <p role="status" className="py-8 text-center text-sm text-ink-3">読み込み中…</p>
        : rows.length === 0 ? <p className="py-8 text-center text-sm text-ink-3">ログイン履歴がありません</p>
        : (
          <>
            <p className="text-xs text-ink-3 sm:hidden">表は横にスワイプできます</p>
            <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm [&_td]:pr-4 [&_th]:pr-4 [&_th]:font-normal">
              <thead className="text-xs text-ink-3"><tr><th className="py-1.5 text-left">日時</th><th className="py-1.5 text-left">結果</th><th className="py-1.5 text-left">アカウント</th><th className="py-1.5 text-left">アドレス / 場所</th><th className="py-1.5 text-left">端末</th><th className="py-1.5 text-left">ネットワーク</th></tr></thead>
              <tbody className="divide-y divide-line">
                {rows.map(l => (
                  <tr key={l.id}>
                    <td className="py-1.5 whitespace-nowrap text-ink-2">{when(l.at)}</td>
                    <td className="py-1.5"><span className={`badge whitespace-nowrap ${l.success ? 'bg-ok-soft text-ok' : 'bg-alert-soft text-alert'}`}>{l.success ? '成功' : `失敗${l.reason ? `（${reasonLabel(l.reason)}）` : ''}`}</span></td>
                    <td className="py-1.5">{l.name ?? <span className="font-mono text-xs text-ink-3">{l.email}</span>}</td>
                    <td className="py-1.5 text-ink-2"><span className="font-mono text-xs">{l.ip}</span> {l.place}</td>
                    <td className="py-1.5 text-ink-3">{l.device}</td>
                    <td className="py-1.5 text-xs text-ink-3">{l.network_type ? NETWORK[l.network_type] ?? l.network_type : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </>
        )}
      {next && <div className="flex justify-center"><button onClick={() => { setMore(true); void load(q, onlyFailed, next); }} disabled={more} className="btn btn-secondary btn-sm max-md:min-h-10">{more ? '読み込み中…' : 'もっと見る'}</button></div>}
    </section>
  );
}
