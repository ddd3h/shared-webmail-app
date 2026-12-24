'use client';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Modal from '@/components/Modal';
import ChoiceList from '@/components/mobile/ChoiceList';
import Fab from '@/components/mobile/Fab';
import TodoModal from '@/components/todos/TodoModal';
import { setDone, type Person, type Todo } from '@/components/todos/types';

type Mailbox = { id: string; display_name: string; type: string };
type Status = 'open' | 'done' | 'all';
const STATUS: { key: Status; label: string }[] = [{ key: 'open', label: '未完了' }, { key: 'done', label: '完了' }, { key: 'all', label: 'すべて' }];
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const RING = 'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark focus-visible:ring-offset-1';
const RING_IN = 'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark';

function dueLabel(due: string, today: string) {
  const d = new Date(`${due}T00:00:00`);
  const text = `${d.getMonth() + 1}/${d.getDate()}（${WEEK[d.getDay()]}）`;
  return due === today ? `今日 ${text}` : text;
}

export default function TodosPage() {
  return <Suspense fallback={null}><TodosView /></Suspense>;
}

function TodosView() {
  const sp = useSearchParams();
  const [mailboxes, setMailboxes] = useState<Mailbox[]>([]);
  // '' = my own list; a shared mailbox shows the lists of its members
  const [mailboxId, setMailboxId] = useState(sp.get('mailbox') || '');
  const [status, setStatus] = useState<Status>('open');
  const [assignee, setAssignee] = useState('all');
  const [items, setItems] = useState<Todo[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [assignable, setAssignable] = useState<Person[]>([]);
  const [me, setMe] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [today, setToday] = useState(''); // the browser's today; unknown while rendering on the server
  const [editing, setEditing] = useState<Todo | 'new' | null>(null);
  const [quick, setQuick] = useState('');
  // phone only: the mailbox list and the "whose" filter are picked in a sheet
  const [sheet, setSheet] = useState<'mailbox' | 'assignee' | null>(null);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  function flash(type: 'success' | 'error', text: string) { setMsg({ type, text }); setTimeout(() => setMsg(null), 4000); }

  useEffect(() => {
    setToday(ymd(new Date()));
    fetch('/api/mailboxes?mine=1').then(r => r.json()).then(d => {
      setMailboxes((d.items || []).filter((m: any) => m.is_active && m.user_permissions?.can_view && m.type === 'team'));
    }).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await fetch(`/api/todos?${mailboxId ? `mailboxId=${mailboxId}&` : ''}status=${status}&assignee=${mailboxId ? assignee : 'me'}`);
      if (res.ok) { const d = await res.json(); setItems(d.items); setPeople(d.people); setAssignable(d.assignable); setMe(d.me); }
      else setLoadError('ToDoを読み込めませんでした。');
    } catch {
      setLoadError('ToDoを読み込めませんでした。通信状況を確認して、もう一度お試しください。');
    } finally { setLoading(false); }
  }, [mailboxId, status, assignee]);
  useEffect(() => { load(); }, [load]);

  async function tick(t: Todo) {
    if (await setDone(t.id, !t.done)) load(); else flash('error', '更新できませんでした');
  }

  async function quickAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!quick.trim()) return;
    const res = await fetch('/api/todos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: quick }) });
    if (res.ok) { setQuick(''); load(); } else flash('error', '追加できませんでした');
  }

  const open = items.filter(t => !t.done).length;
  const assigneeLabel = assignee === 'all' ? '全員' : assignee === 'me' ? '自分' : people.find(p => p.id === assignee)?.name ?? '';
  const viewLabel = mailboxId ? `${mailboxes.find(m => m.id === mailboxId)?.display_name ?? ''} のメンバー` : '自分のToDo';

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold text-ink">ToDo</h1>
          <p className="hidden md:block text-xs text-ink-3 mt-0.5">
            {mailboxId ? `${viewLabel}のToDoを表示しています。担当で絞り込めます` : '自分のやること。期限を付けるとカレンダーにも表示されます。共有メールを選ぶと、そのメンバーのToDoが見られます'}
          </p>
          {/* phone: the account name (tap to pick another) and how many are left */}
          <div className="md:hidden mt-0.5 flex items-center gap-2 text-xs text-ink-3">
            {mailboxes.length > 0
              ? <button onClick={() => setSheet('mailbox')} className={`flex min-h-10 min-w-0 items-center gap-1 rounded-lg text-ink-2 active:bg-soft ${RING}`}><span className="truncate">{viewLabel}</span><span aria-hidden>▾</span></button>
              : <span className="truncate">自分のToDo</span>}
            {status !== 'done' && !(loading && items.length === 0) && !(loadError && items.length === 0) && <span className="shrink-0">・ 未完了 {open}件</span>}
          </div>
        </div>
        {mailboxes.length > 0 && (
          <select aria-label="見るToDo" value={mailboxId} onChange={e => { setMailboxId(e.target.value); setAssignee('all'); }} className="hidden md:block rounded-lg border border-edge px-3 py-2 text-sm bg-panel focus:outline-hidden focus:ring-2 focus:ring-mark">
            <option value="">自分のToDo</option>
            {mailboxes.map(m => <option key={m.id} value={m.id}>{m.display_name} のメンバー</option>)}
          </select>
        )}
        <button onClick={() => setEditing('new')} className={`hidden md:block rounded-lg bg-primary px-3 py-2 text-sm font-medium text-white hover:bg-primary-hover ${RING}`}>＋ ToDo</button>
      </div>

      {msg && <div role={msg.type === 'error' ? 'alert' : 'status'} className={`text-sm rounded-lg px-3 py-2 ${msg.type === 'success' ? 'bg-ok-soft text-ok' : 'bg-alert-soft text-alert'}`}>{msg.text}</div>}
      {loadError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert">
          <span>{loadError}</span>
          <button type="button" onClick={() => load()} className={`inline-flex min-h-10 items-center rounded-md px-2 text-sm font-medium underline underline-offset-2 ${RING}`}>再読み込み</button>
        </div>
      )}

      {!mailboxId && (
        <form onSubmit={quickAdd} className="hidden md:flex gap-2">
          <input aria-label="ToDoをすばやく追加" value={quick} onChange={e => setQuick(e.target.value)} maxLength={200} placeholder="やることを入力して Enter で追加"
            className="flex-1 rounded-lg border border-edge px-3 py-2 text-sm focus:outline-hidden focus:ring-2 focus:ring-mark" />
          <button type="submit" disabled={!quick.trim()} className={`rounded-lg border border-edge px-3 py-2 text-sm text-ink-2 hover:bg-side disabled:opacity-40 ${RING}`}>追加</button>
        </form>
      )}

      <div className="flex items-center gap-2">
        {/* the three states as one bar on a phone, as separate pills on a wide screen */}
        <div role="group" aria-label="状態" className="flex flex-1 overflow-hidden rounded-lg border border-edge text-sm md:hidden">
          {STATUS.map(s => (
            <button key={s.key} onClick={() => setStatus(s.key)} aria-pressed={status === s.key}
              className={`flex min-h-10 flex-1 items-center justify-center py-2 ${RING_IN} ${status === s.key ? 'bg-primary font-medium text-white' : 'bg-panel text-ink-2'}`}>{s.label}</button>
          ))}
        </div>
        <div className="hidden md:flex items-center gap-2">
          {STATUS.map(s => (
            <button key={s.key} onClick={() => setStatus(s.key)} aria-pressed={status === s.key}
              className={`rounded-full border px-3 py-1 text-xs ${RING} ${status === s.key ? 'border-ink bg-primary text-white' : 'border-edge bg-panel text-ink-2 hover:bg-side'}`}>{s.label}</button>
          ))}
        </div>
        {mailboxId && (
          <select aria-label="担当で絞り込み" value={assignee} onChange={e => setAssignee(e.target.value)} className="hidden md:block rounded-lg border border-edge px-2 py-1 text-xs bg-panel focus:outline-hidden focus:ring-2 focus:ring-mark">
            <option value="all">担当: 全員</option>
            <option value="me">担当: 自分</option>
            {people.filter(p => p.id !== me).map(p => <option key={p.id} value={p.id}>担当: {p.name}</option>)}
          </select>
        )}
        {mailboxId && <button onClick={() => setSheet('assignee')} aria-label={`担当の絞り込みを開く（${assigneeLabel}）`} className={`md:hidden relative flex h-10 shrink-0 items-center gap-1 rounded-lg border px-3 text-sm ${RING} ${assignee === 'all' ? 'border-edge bg-panel text-ink-2' : 'border-ink bg-mark-soft text-ink'}`}>
          <span className="max-w-24 truncate">{assignee === 'all' ? '担当' : assigneeLabel}</span><span aria-hidden>▾</span>
        </button>}
        {status !== 'done' && !(loading && items.length === 0) && !(loadError && items.length === 0) && <span className="hidden md:inline text-xs text-ink-3">未完了 {open}件</span>}
        {loading && items.length > 0 && <span role="status" className="hidden md:inline text-xs text-ink-3">読み込み中…</span>}
      </div>

      {loading && items.length === 0 ? <p role="status" className="rounded-xl border border-line bg-panel px-4 py-8 text-center text-sm text-ink-3">読み込み中…</p>
        : items.length === 0 ? (loadError ? null : (
          <div className="rounded-xl border border-dashed border-line bg-panel px-4 py-10 text-center">
            <p className="text-sm font-medium text-ink-2">{status === 'done' ? '完了したToDoはありません' : status === 'open' ? '未完了のToDoはありません' : 'ToDoはありません'}</p>
            {status !== 'done' && <p className="mt-1 text-xs text-ink-3">「＋」から新しく追加できます</p>}
          </div>
        )) : (
        <ul aria-busy={loading} className={`divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel transition-opacity ${loading ? 'opacity-60' : ''}`}>
          {items.map(t => (
            <li key={t.id} className="flex items-start gap-3 p-3 transition-colors hover:bg-side md:p-3">
              <button onClick={() => tick(t)} disabled={!t.can_edit} role="checkbox" aria-checked={t.done} aria-label={`${t.title}を${t.done ? '未完了に戻す' : '完了にする'}`}
                className="group relative -mx-1.5 -mt-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full focus-visible:outline-hidden disabled:opacity-40 md:mx-0 md:-mt-0.5 md:h-6 md:w-6">
                <span aria-hidden className={`flex h-7 w-7 items-center justify-center rounded-full border text-sm transition-colors group-focus-visible:ring-2 group-focus-visible:ring-mark group-focus-visible:ring-offset-1 md:h-5 md:w-5 md:rounded-md md:text-xs ${t.done ? 'border-ok bg-ok text-white' : t.can_edit ? 'border-edge bg-panel group-hover:border-mark' : 'border-edge bg-panel'}`}>
                  {t.done ? '✓' : ''}
                </span>
              </button>
              <button onClick={() => setEditing(t)} className={`min-h-10 min-w-0 flex-1 rounded-lg py-0.5 text-left ${RING}`}>
                <div className={`text-sm wrap-break-word ${t.done ? 'text-ink-3 line-through' : 'text-ink font-medium'}`}>{t.title}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
                  {t.due_date && (
                    <span className={t.overdue ? 'font-medium text-alert' : t.due_date === today && !t.done ? 'font-medium text-wait' : ''}>
                      {t.overdue ? '期限切れ ' : '期限 '}{dueLabel(t.due_date, today)}
                    </span>
                  )}
                  {(mailboxId || t.assignee.id !== me) && <span>担当: {t.assignee.name}{t.assignee.id === me ? '（自分）' : ''}</span>}
                  {t.created_by && t.created_by !== t.assignee.name && <span>{t.created_by} が追加</span>}
                  {t.done && t.done_by && <span>{t.done_by} が完了</span>}
                </div>
                {t.description && <div className="mt-1 text-xs text-ink-3 line-clamp-2 whitespace-pre-wrap wrap-break-word">{t.description}</div>}
              </button>
            </li>
          ))}
        </ul>
      )}

      <Fab label="ToDoを追加" onClick={() => setEditing('new')} />

      {sheet === 'mailbox' && (
        <Modal title="見るToDo" onClose={() => setSheet(null)}>
          <ChoiceList value={mailboxId} onPick={v => { setMailboxId(v); setAssignee('all'); setSheet(null); }} choices={[{ value: '', label: '自分のToDo' }, ...mailboxes.map(m => ({ value: m.id, label: `${m.display_name} のメンバー` }))]} />
        </Modal>
      )}
      {sheet === 'assignee' && (
        <Modal title="担当で絞り込み" onClose={() => setSheet(null)}>
          <ChoiceList value={assignee} onPick={v => { setAssignee(v); setSheet(null); }}
            choices={[{ value: 'all', label: '全員' }, { value: 'me', label: '自分' }, ...people.filter(p => p.id !== me).map(p => ({ value: p.id, label: p.name }))]} />
        </Modal>
      )}

      {editing && (
        <TodoModal people={assignable} me={me} todo={editing === 'new' ? undefined : editing} canEdit={editing === 'new' ? true : editing.can_edit}
          onClose={() => setEditing(null)} onChanged={text => { setEditing(null); flash('success', text); load(); }} />
      )}
    </div>
  );
}
