'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

type ScheduledSend = {
  id: string;
  mode: string;
  mailbox: { display_name: string; email_address: string } | null;
  to: string;
  subject: string;
  scheduled_at: string;
  created_at: string;
};

function formatDateTime(d: string) {
  return new Date(d).toLocaleString('ja-JP', {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo',
  });
}

const MODE_LABEL: Record<string, string> = {
  compose: '新規',
  reply: '返信',
  forward: '転送',
};
const MODE_STYLE: Record<string, string> = {
  compose: 'bg-blue-50 text-blue-700',
  reply: 'bg-emerald-50 text-emerald-700',
  forward: 'bg-violet-50 text-violet-700',
};

export default function ScheduledSendsPage() {
  const router = useRouter();
  const [items, setItems] = useState<ScheduledSend[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [canceling, setCanceling] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string; href?: string; linkLabel?: string } | null>(null);

  async function load() {
    setLoading(true);
    setLoadError(false);
    try {
      const res = await fetch('/api/scheduled-sends');
      if (!res.ok) throw new Error('failed');
      const data = await res.json();
      setItems(data.items || []);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  function flash(type: 'success' | 'error', text: string, extra?: { href: string; linkLabel: string }) {
    setMsg({ type, text, ...extra });
    setTimeout(() => setMsg(null), 6000);
  }

  async function cancel(id: string) {
    if (!confirm('この予約送信をキャンセルしますか？ メールは下書きに保存されます。')) return;
    setCanceling(id);
    try {
      const res = await fetch(`/api/scheduled-sends/${id}`, { method: 'DELETE' });
      if (res.ok) {
        const data = await res.json();
        setItems(prev => prev.filter(i => i.id !== id));
        const href = data.threadId ? `/threads/${data.threadId}?draft=${data.draftId}` : '/threads?tab=drafts';
        flash('success', '予約をキャンセルし、下書きに保存しました', { href, linkLabel: '下書きを開く' });
      } else {
        flash('error', 'キャンセルに失敗しました');
      }
    } catch {
      flash('error', '通信エラーでキャンセルできませんでした。接続を確認してもう一度お試しください');
    } finally {
      setCanceling(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold text-gray-900">予約送信</h1>
          <p className="mt-0.5 hidden text-xs text-gray-500 md:block">指定した日時に自動送信されるメールの一覧です</p>
        </div>
        {!loading && !loadError && items.length > 0 && <span className="shrink-0 rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700">予約中 {items.length}件</span>}
      </div>

      {msg && (
        <div role={msg.type === 'error' ? 'alert' : 'status'} aria-live="polite" className={`flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-sm ${msg.type === 'success' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'}`}>
          <span className="min-w-0 flex-1">{msg.text}</span>
          {msg.href && (
            <button onClick={() => router.push(msg.href!)} className="inline-flex shrink-0 items-center px-1 font-medium underline hover:no-underline max-md:min-h-10">
              {msg.linkLabel}
            </button>
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xs">
        {loading ? (
          <div className="py-16 text-center" aria-busy="true" aria-label="予約送信を読み込み中">
            <div className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
          </div>
        ) : loadError ? (
          <div className="px-4 py-12 text-center" role="alert">
            <p className="text-sm text-red-700">予約送信の一覧を読み込めませんでした。時間をおいてもう一度お試しください。</p>
            <button type="button" onClick={() => void load()} className="btn btn-secondary btn-sm mt-3 max-md:min-h-10 max-md:h-10">再読み込み</button>
          </div>
        ) : items.length === 0 ? (
          <div className="px-4 py-16 text-center">
            <svg className="mx-auto mb-3 h-12 w-12 text-gray-200" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <p className="text-sm text-gray-500">予約中のメールはありません</p>
            <p className="mt-1.5 text-xs text-gray-500">メール作成画面で日時を指定して「予約送信」すると、ここに表示されます。</p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {items.map(item => (
              <div key={item.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 px-4 py-3 transition-colors hover:bg-gray-50">
                <span className={`badge order-1 shrink-0 ${MODE_STYLE[item.mode] ?? 'bg-blue-50 text-blue-700'}`}>{MODE_LABEL[item.mode] || item.mode}</span>
                <div className="order-2 min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm font-medium text-gray-900 sm:truncate" title={item.subject || undefined}>{item.subject || '(件名なし)'}</p>
                  <p className="mt-0.5 break-all text-xs text-gray-500 sm:truncate" title={`宛先: ${item.to}${item.mailbox ? ` ・ 差出人: ${item.mailbox.display_name}` : ''}`}>
                    宛先: {item.to}{item.mailbox ? ` ・ 差出人: ${item.mailbox.display_name}` : ''}
                  </p>
                </div>
                <div className="order-4 flex w-full items-center justify-between gap-3 border-t border-gray-100 pt-2 sm:order-3 sm:w-auto sm:flex-col sm:items-end sm:gap-0 sm:border-0 sm:pt-0">
                  <p className="text-xs font-medium text-gray-700 tabular-nums">{formatDateTime(item.scheduled_at)}</p>
                  <button
                    type="button"
                    onClick={() => cancel(item.id)}
                    disabled={canceling === item.id}
                    className="inline-flex min-h-10 items-center justify-center rounded-lg border border-red-200 bg-white px-3 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 sm:mt-1 sm:min-h-0 sm:border-0 sm:bg-transparent sm:px-0 sm:py-0 sm:hover:bg-transparent sm:hover:text-red-800 sm:hover:underline"
                  >
                    {canceling === item.id ? 'キャンセル中…' : 'キャンセル'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
