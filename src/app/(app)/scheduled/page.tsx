'use client';
import Empty from '@/components/ui/Empty';
import Notice from '@/components/ui/Notice';
import PageHeader from '@/components/ui/PageHeader';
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
      <PageHeader title="予約送信" hint="指定した日時に、自動で送られるメールです" actions={!loading && !loadError && items.length > 0 ? <span className="text-[0.8125rem] text-ink-2">予約中 {items.length}件</span> : undefined} />

      {msg && (
        <Notice type={msg.type} action={msg.href && <button onClick={() => router.push(msg.href!)} className="inline-flex shrink-0 items-center px-1 font-semibold underline underline-offset-2 max-md:min-h-10">{msg.linkLabel}</button>}>{msg.text}</Notice>
      )}

      <div className="border-t border-line">
        {loading ? (
          <div className="py-16 text-center" aria-busy="true" aria-label="予約送信を読み込み中">
            <div className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-ink-3 border-t-transparent" />
          </div>
        ) : loadError ? (
          <div className="px-4 py-12 text-center" role="alert">
            <p className="text-sm text-alert">予約送信の一覧を読み込めませんでした。時間をおいてもう一度お試しください。</p>
            <button type="button" onClick={() => void load()} className="btn btn-secondary btn-sm mt-3 max-md:min-h-10 max-md:h-10">再読み込み</button>
          </div>
        ) : items.length === 0 ? (
          <Empty icon="clock" title="予約中のメールはありません" hint="メール作成画面で日時を指定して「予約送信」すると、ここに表示されます。" />
        ) : (
          <div className="divide-y divide-line border-b border-line max-sm:-mx-4">
            {items.map(item => (
              <div key={item.id} className="row flex flex-wrap items-center gap-x-4 gap-y-2">
                {/* when it goes out comes first: that is what this list is about */}
                <div className="flex w-full items-center gap-2 text-[0.8125rem] sm:w-44 sm:flex-col sm:items-start sm:gap-0">
                  <span className="font-semibold tabular-nums text-ink">{formatDateTime(item.scheduled_at)}</span>
                  <span className="text-xs text-ink-3">{MODE_LABEL[item.mode] || item.mode}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm font-semibold text-ink sm:line-clamp-1" title={item.subject || undefined}>{item.subject || '(件名なし)'}</p>
                  <p className="mt-0.5 break-all text-[0.8125rem] text-ink-3 sm:truncate" title={`宛先: ${item.to}${item.mailbox ? ` ・ 差出人: ${item.mailbox.display_name}` : ''}`}>
                    宛先: {item.to}{item.mailbox ? ` ・ 差出人: ${item.mailbox.display_name}` : ''}
                  </p>
                </div>
                <button type="button" onClick={() => cancel(item.id)} disabled={canceling === item.id} className="btn-secondary btn-sm shrink-0">
                  {canceling === item.id ? 'キャンセル中…' : 'キャンセル'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
