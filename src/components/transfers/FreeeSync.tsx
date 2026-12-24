'use client';
import { useCallback, useEffect, useState } from 'react';
import { Notice, api, btn, btnPrimary, yen } from '@/components/work/ui';
import { MoneyStat } from '@/components/payments/shared';

type Row = { id: string; source_type: string; status: 'pending' | 'sending' | 'sent' | 'failed' | 'skipped'; amount: number; paid_date: string; description: string; freee_deal_id: number | null; receipts?: number; error: string | null; attempts: number };
type Waiting = { source_type: string; source_id: string; date: string; amount: number; description: string };
type Data = { connected: boolean; ready: boolean; auto_sync: boolean; sync_from: string | null; company: string | null; counts: { sent: number; failed: number; skipped: number; waiting: number }; waiting: Waiting[]; items: Row[] };

const TYPE_LABEL: Record<string, string> = { payslip: '給与・報酬', payment: '振込申請', expense: '経費' };
const STATUS: Record<Row['status'], [string, string]> = {
  sent: ['送信済み', 'bg-ok-soft text-ok'], failed: ['失敗', 'bg-alert-soft text-alert'], pending: ['送信待ち', 'bg-wait-soft text-wait'],
  sending: ['送信中', 'bg-mark-soft text-mark'], skipped: ['送らない', 'bg-soft text-ink-2'],
};

// What was sent to freee, what failed and what is waiting. Settings (connecting, accounts) are the administrator's, in 管理 › システム設定.
export default function FreeeSync() {
  const [d, setD] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const load = useCallback(async () => { const r = await fetch('/api/freee/exports'); if (r.ok) setD(await r.json()); }, []);
  useEffect(() => { load(); }, [load]);
  function flash(type: 'success' | 'error', text: string) { setMsg({ type, text }); setTimeout(() => setMsg(null), 6000); }

  async function sync() {
    setBusy(true);
    try {
      const r = await api('/api/freee/sync', 'POST');
      const j = await r.json().catch(() => ({}));
      if (r.ok) flash(j.failed ? 'error' : 'success', `${j.sent}件を送りました${j.failed ? `（${j.failed}件は失敗しました。下の一覧で確認してください）` : ''}${j.pending ? `。残り${j.pending}件はもう一度押してください` : ''}`);
      else flash('error', 'freeeの設定が終わっていません。管理者に、システム設定の「freee連携」を依頼してください');
      await load();
    } finally { setBusy(false); }
  }
  async function act(id: string, action: 'retry' | 'skip') {
    const r = await api(`/api/freee/exports/${id}`, 'POST', { action });
    if (r.ok) { flash('success', action === 'retry' ? '送信待ちに戻しました。「今すぐ送る」で送ります' : '送らないことにしました'); await load(); } else flash('error', '操作できませんでした');
  }

  if (!d) return <p className="text-sm text-ink-3">読み込み中…</p>;
  if (!d.ready) {
    return (
      <div className="max-w-xl space-y-2 rounded-xl border border-line bg-panel p-4">
        <p className="text-sm font-medium text-ink" data-testid="freee-not-ready">{d.connected ? 'freeeとの接続は済んでいますが、会社・支払元の口座・連携の開始日がまだ決まっていません。' : 'freeeにはまだ接続されていません。'}</p>
        <p className="text-xs text-ink-3">システム管理者が「管理 › システム設定 › freee連携」で設定すると、支払い済みのお金の動きをfreeeに送れるようになります。</p>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <MoneyStat label="送信待ち" value={`${d.counts.waiting}件`} sub="支払い済みで、まだ送っていない分" />
        <MoneyStat label="失敗" value={`${d.counts.failed}件`} sub={d.counts.failed ? '内容を確認して再送' : undefined} />
        <MoneyStat label="送信済み" value={`${d.counts.sent}件`} sub={d.company ?? undefined} />
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs text-ink-3">
        <span>{d.sync_from} 以降に支払ったものが対象 ・ 自動送信: {d.auto_sync ? 'オン' : 'オフ'}</span>
        <div className="flex-1" />
        <button className={`${btnPrimary} min-h-10 md:min-h-0`} disabled={busy} onClick={sync}>{busy ? '送信中…' : '今すぐ送る'}</button>
      </div>
      <Notice msg={msg} />

      {d.waiting.length > 0 && (
        <section className="space-y-1.5" aria-label="送信待ち">
          <h3 className="text-sm font-semibold text-ink">送信待ち</h3>
          {d.waiting.map(w => (
            <div key={`${w.source_type}:${w.source_id}`} className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-panel p-3 text-sm">
              <span className="rounded-sm bg-mark-soft px-1.5 py-0.5 text-[11px] text-mark">{TYPE_LABEL[w.source_type]}</span>
              <span className="order-last basis-full text-ink wrap-break-word sm:order-none sm:min-w-0 sm:flex-1 sm:basis-auto">{w.description}</span>
              <span className="ml-auto text-xs text-ink-3">{w.date}</span><span className="font-bold tabular-nums">{yen(w.amount)}</span>
            </div>
          ))}
        </section>
      )}

      <section className="space-y-1.5" aria-label="送信の記録">
        <h3 className="text-sm font-semibold text-ink">送信の記録</h3>
        {d.items.length === 0 && <p className="text-sm text-ink-3">まだ送っていません</p>}
        {d.items.map(r => (
          <div key={r.id} className="rounded-xl border border-line bg-panel p-3 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span>
              <span className="rounded-sm bg-mark-soft px-1.5 py-0.5 text-[11px] text-mark">{TYPE_LABEL[r.source_type]}</span>
              <span className="order-last basis-full text-ink wrap-break-word sm:order-none sm:min-w-0 sm:flex-1 sm:basis-auto">{r.description}</span>
              <span className="ml-auto text-xs text-ink-3">{r.paid_date}</span><span className="font-bold tabular-nums">{yen(r.amount)}</span>
            </div>
            {r.freee_deal_id && <p className="text-xs text-ink-3">freeeの取引ID: {r.freee_deal_id}{r.receipts ? ` ・ 証憑 ${r.receipts}件を紐づけ` : ''}</p>}
            {r.error && <p className="text-xs text-alert bg-alert-soft rounded-lg px-2 py-1 wrap-break-word">{r.error}</p>}
            {r.status === 'failed' && (
              <div className="flex items-center gap-2 text-xs"><button className="inline-flex min-h-10 items-center rounded-lg px-2 text-mark hover:bg-side hover:underline md:min-h-0 md:px-0 md:hover:bg-transparent" onClick={() => act(r.id, 'retry')}>再送する</button><button className={`${btn} min-h-10 !px-3 !py-1 text-xs md:min-h-0`} onClick={() => act(r.id, 'skip')}>送らない</button></div>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
