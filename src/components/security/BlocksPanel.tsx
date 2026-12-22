'use client';
import { useId, useState } from 'react';
import type { Overview } from './types';
import { pageNumbers } from '@/lib/pagination';

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '解除するまで');

// ブロック中のアドレス。自動ブロック（スイーピング検知）も手動ブロックも、ここから解除できる。
// 件数が多くなりがちなので概要では閉じておき、件数だけ見せる。開くと新しい順に1ページずつ読む
// （最後のページの1件を解除すると、サーバーが1つ前のページを返す）。
export default function BlocksPanel({ blocks, page, pages, total, onPage, onChanged }: {
  blocks: Overview['blocks']; page: number; pages: number; total: number;
  onPage: (page: number) => void; onChanged: (page: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const [ip, setIp] = useState('');
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function add() {
    const res = await fetch('/api/admin/security/blocks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ip, reason, minutes: minutes ? Number(minutes) : null }) });
    const e = await res.json().catch(() => ({}));
    setMsg(res.ok ? { ok: true, text: 'ブロックしました' } : { ok: false, text: e.message ?? 'アドレスの書式を確認してください（例: 203.0.113.7 または 203.0.113.0/24）' });
    if (res.ok) { setIp(''); setReason(''); setMinutes(''); onChanged(1); } // the new block is the newest, so it is on page 1
  }
  async function lift(id: string) {
    await fetch(`/api/admin/security/blocks/${id}`, { method: 'DELETE' });
    onChanged(page);
  }

  return (
    <section aria-label="ブロック中のアドレス" className="card p-4 sm:p-5">
      <h2>
        <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(v => !v)}
          className="flex min-h-11 w-full items-center gap-2 rounded-lg text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500">
          <span className="font-semibold text-gray-900">ブロック中のアドレス</span>
          <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs tabular-nums text-gray-600">全{total}件</span>
          <span className="ml-auto text-xs text-gray-600">{open ? '閉じる' : '一覧を見る'}</span>
          <svg aria-hidden className={`h-4 w-4 shrink-0 text-gray-500 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
        </button>
      </h2>
      <div id={bodyId} className={`${open ? 'mt-3 space-y-3' : 'hidden'}`}>
        {msg && <p className={`rounded-lg px-3 py-2 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`} role="status">{msg.text}</p>}
        {blocks.length === 0 ? <p className="text-sm text-gray-500">ブロック中のアドレスはありません</p> : (
          <ul className="divide-y divide-gray-100">
            {blocks.map(b => (
              <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
                <span className="font-mono text-gray-900">{b.ip}</span>
                <span className={`rounded-sm px-1.5 py-0.5 text-[11px] ${b.source === 'auto' ? 'bg-red-50 text-red-700' : 'bg-gray-100 text-gray-600'}`}>{b.source === 'auto' ? '自動' : '手動'}</span>
                {b.trusted && <span className="rounded-sm bg-emerald-50 px-1.5 py-0.5 text-[11px] text-emerald-700">信頼するアドレスのため無効</span>}
                <span className="min-w-40 flex-1 text-xs text-gray-500">{b.reason}</span>
                <span className="text-xs text-gray-500">{b.expires_at ? `${when(b.expires_at)} まで` : '解除するまで'}</span>
                <button onClick={() => lift(b.id)} className="btn btn-secondary btn-sm max-md:min-h-10" aria-label={`${b.ip}のブロックを解除`}>解除</button>
              </li>
            ))}
          </ul>
        )}
        {pages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3 text-xs text-gray-500">
            <span>全{total}件（{page} / {pages} ページ）</span>
            <nav className="flex flex-wrap items-center gap-1" aria-label="ブロック中のアドレスのページ">
              <button className="btn btn-secondary btn-sm max-md:min-h-10" onClick={() => onPage(page - 1)} disabled={page <= 1}>前へ</button>
              {pageNumbers(page, pages).map((p, i) => p === '…'
                ? <span key={`gap${i}`} className="px-1 text-gray-500">…</span>
                : <button key={p} onClick={() => onPage(p)} aria-current={p === page ? 'page' : undefined}
                    className={`min-h-10 min-w-10 rounded-md px-2 py-1.5 text-sm md:min-h-8 md:min-w-8 ${p === page ? 'bg-gray-900 font-semibold text-white' : 'text-gray-600 hover:bg-gray-100'}`}>{p}</button>)}
              <button className="btn btn-secondary btn-sm max-md:min-h-10" onClick={() => onPage(page + 1)} disabled={page >= pages}>次へ</button>
            </nav>
          </div>
        )}
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_6rem_auto] items-end border-t border-gray-100 pt-3">
          <div><label className="label text-xs">アドレス / 範囲</label><input className="input" placeholder="203.0.113.7 または 203.0.113.0/24" value={ip} onChange={e => setIp(e.target.value)} /></div>
          <div><label className="label text-xs">理由</label><input className="input" value={reason} onChange={e => setReason(e.target.value)} /></div>
          <div><label className="label text-xs">分（空=無期限）</label><input className="input" type="number" min={1} value={minutes} onChange={e => setMinutes(e.target.value)} /></div>
          <button onClick={add} disabled={!ip.trim() || !reason.trim()} className="btn btn-primary">ブロック</button>
        </div>
      </div>
    </section>
  );
}
