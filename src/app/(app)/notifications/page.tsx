'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { setNotificationCount } from '@/hooks/useNotificationCount';
import { ago } from '@/lib/time-ago';

type Item = { id: string; type: string; title: string; body: string; url: string; created_at: string; read: boolean };
type Page = { items: Item[]; unread: number; next: string | null };

// The kind of news, for the small mark on the left
function kindOf(type: string): { label: string; tone: string } {
  if (type === 'new_message' || type === 'thread_updated') return { label: 'メール', tone: 'bg-mark-soft text-mark' };
  if (type.startsWith('security_')) return { label: 'セキュリティ', tone: 'bg-alert-soft text-alert' };
  if (type.startsWith('todo')) return { label: 'ToDo', tone: 'bg-ok-soft text-ok' };
  if (/^(expense|trip|payment|payslip|work|attendance|bank)/.test(type)) return { label: '申請・給与', tone: 'bg-wait-soft text-wait' };
  if (type.startsWith('evaluation')) return { label: '人事評価', tone: 'bg-soft text-ink-2' };
  return { label: 'お知らせ', tone: 'bg-soft text-ink-2' };
}

export default function NotificationsPage() {
  const router = useRouter();
  const [items, setItems] = useState<Item[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [next, setNext] = useState<string | null>(null);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [more, setMore] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  const load = useCallback(async (before?: string) => {
    const qs = new URLSearchParams({ limit: '30' });
    if (onlyUnread) qs.set('unread', '1');
    if (before) qs.set('before', before);
    const res = await fetch(`/api/notifications?${qs}`, { cache: 'no-store' }).catch(() => null);
    if (!res?.ok) { setError(true); return null; }
    setError(false);
    return (await res.json()) as Page;
  }, [onlyUnread]);

  useEffect(() => {
    let current = true; // a late answer for the previous filter must not overwrite the new one
    setItems(null);
    load().then(p => { if (current && p) { setItems(p.items); setUnread(p.unread); setNext(p.next); setNotificationCount(p.unread); } });
    return () => { current = false; };
  }, [load, retry]);

  async function loadMore() {
    if (!next) return;
    setMore(true);
    const p = await load(next);
    if (p) { setItems(cur => [...(cur ?? []), ...p.items]); setNext(p.next); }
    setMore(false);
  }

  async function markRead(body: { ids?: string[]; all?: boolean }) {
    const res = await fetch('/api/notifications/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    if (!res?.ok) return;
    const { unread: left } = await res.json();
    setUnread(left);
    setNotificationCount(left);
  }

  async function open(it: Item) {
    if (!it.read) {
      setItems(cur => cur && cur.map(x => (x.id === it.id ? { ...x, read: true } : x)));
      await markRead({ ids: [it.id] });
    }
    router.push(it.url);
  }

  async function readAll() {
    await markRead({ all: true });
    setItems(cur => cur && (onlyUnread ? [] : cur.map(x => ({ ...x, read: true }))));
  }

  function reload() {
    setError(false);
    setItems(null);
    setRetry(n => n + 1);
  }

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="min-w-0 flex-1 text-xl font-bold text-ink">通知</h1>
        <button onClick={readAll} disabled={unread === 0} className="btn btn-secondary btn-sm shrink-0 disabled:opacity-40 max-md:min-h-10">すべて既読にする</button>
        <Link href="/profile#notifications" className="btn btn-secondary btn-sm shrink-0 max-md:min-h-10" aria-label="通知の設定">設定</Link>
      </div>

      <div className="flex gap-1 rounded-xl bg-soft p-1" role="tablist" aria-label="表示">
        {[{ v: false, label: 'すべて' }, { v: true, label: `未読${unread > 0 ? `（${unread}）` : ''}` }].map(t => (
          <button key={String(t.v)} role="tab" aria-selected={onlyUnread === t.v} onClick={() => setOnlyUnread(t.v)}
            className={`min-h-10 flex-1 rounded-lg py-2 text-sm font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark ${onlyUnread === t.v ? 'bg-panel text-ink shadow-xs' : 'text-ink-2 hover:text-ink'}`}>{t.label}</button>
        ))}
      </div>

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-alert-line bg-alert-soft px-3 py-2 text-sm text-alert" role="alert">
          <span>通知を読み込めませんでした。</span>
          <button type="button" onClick={reload} className="btn btn-secondary btn-sm max-md:min-h-10">再読み込み</button>
        </div>
      )}

      {items === null && !error ? (
        <p role="status" className="py-10 text-center text-sm text-ink-3">読み込み中…</p>
      ) : items && items.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 py-16 text-center">
          <svg aria-hidden className="h-8 w-8 text-edge" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
          </svg>
          <p className="text-sm text-ink-3">{onlyUnread ? '未読の通知はありません' : '通知はまだありません'}</p>
        </div>
      ) : items ? (
        <ul className="card divide-y divide-line overflow-hidden p-0" aria-label="通知の一覧">
          {items.map(it => {
            const kind = kindOf(it.type);
            return (
              <li key={it.id}>
                <button onClick={() => open(it)} data-unread={!it.read} className={`flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark ${it.read ? 'bg-panel hover:bg-side' : 'bg-mark-soft hover:bg-side'}`}>
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${it.read ? 'bg-transparent' : 'bg-mark'}`} aria-label={it.read ? undefined : '未読'} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${kind.tone}`}>{kind.label}</span>
                      <span className="ml-auto shrink-0 text-xs text-ink-3">{ago(it.created_at)}</span>
                    </span>
                    <span className={`mt-1 block text-sm leading-5 ${it.read ? 'text-ink-2' : 'font-semibold text-ink'}`}>{it.title}</span>
                    {it.body && (
                      <span className="mt-0.5 block">
                        <span className="line-clamp-2 whitespace-pre-line text-xs leading-relaxed text-ink-2">{it.body}</span>
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {next && <div className="flex justify-center"><button onClick={loadMore} disabled={more} className="btn btn-secondary btn-sm max-md:min-h-10">{more ? '読み込み中…' : 'もっと見る'}</button></div>}
    </div>
  );
}
