'use client';
import { useState } from 'react';
import Modal from '@/components/Modal';
import { type Person, type Todo } from './types';

const inp = 'min-h-10 w-full rounded-lg border border-edge bg-panel px-3 py-2 text-base focus:outline-hidden focus:ring-2 focus:ring-mark disabled:cursor-not-allowed disabled:bg-side disabled:text-ink-3 md:text-sm';
const RING = 'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark focus-visible:ring-offset-1';

// Add a to-do, or edit / delete one. Used by the ToDo page and by the calendar.
export default function TodoModal({ people, me, todo, defaultDue, canEdit, onClose, onChanged }: {
  people: Person[]; me: string; todo?: Todo; defaultDue?: string; canEdit: boolean;
  onClose: () => void; onChanged: (message: string) => void;
}) {
  const [title, setTitle] = useState(todo?.title ?? '');
  const [description, setDescription] = useState(todo?.description ?? '');
  const [due, setDue] = useState(todo?.due_date ?? defaultDue ?? '');
  const [assignee, setAssignee] = useState(todo ? todo.assignee.id : me);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!title.trim()) { setError('内容を入力してください'); return; }
    setBusy(true); setError('');
    const body = { title, description, due_date: due || null, assignee_id: assignee || undefined }; // nothing chosen (the list had not loaded yet): the server puts it on my own list
    const res = todo
      ? await fetch(`/api/todos/${todo.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      : await fetch('/api/todos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    setBusy(false);
    if (res.ok) onChanged('保存しました'); else setError('保存に失敗しました。入力内容を確認してください');
  }

  async function remove() {
    if (!todo || !confirm('このToDoを削除しますか？')) return;
    const res = await fetch(`/api/todos/${todo.id}`, { method: 'DELETE' });
    if (res.ok) onChanged('削除しました'); else setError('削除に失敗しました');
  }

  return (
    <Modal title={todo ? 'ToDoを編集' : 'ToDoを追加'} onClose={onClose}>
      <div className="space-y-3">
        <input className={inp} aria-label="ToDoの内容" placeholder="やること" value={title} disabled={!canEdit} onChange={e => setTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) save(); }} autoFocus enterKeyHint="done" />
        <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
          <div><label className="text-xs text-ink-2" htmlFor="todo-due">期限（カレンダーに表示）</label>
            <input id="todo-due" className={inp} type="date" value={due} disabled={!canEdit} onChange={e => setDue(e.target.value)} /></div>
          <div><label className="text-xs text-ink-2" htmlFor="todo-assignee">誰のToDo</label>
            <select id="todo-assignee" className={inp} value={assignee} disabled={!canEdit} onChange={e => setAssignee(e.target.value)}>
              {people.map(p => <option key={p.id} value={p.id}>{p.name}{p.id === me ? '（自分）' : ''}</option>)}
            </select></div>
        </div>
        <textarea className={inp} rows={3} aria-label="メモ" placeholder="メモ" value={description} disabled={!canEdit} onChange={e => setDescription(e.target.value)} />
        {todo && <p className="text-xs text-ink-3">{todo.created_by ? `${todo.created_by} が作成` : ''}{todo.done && todo.done_by ? `　${todo.done_by} が完了` : ''}</p>}
        {error && <div role="alert" className="rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert">{error}</div>}
      </div>
      <div className="flex items-center gap-2 pt-4">
        {canEdit && todo && <button onClick={remove} className={`inline-flex min-h-10 items-center rounded-lg px-1 text-sm text-alert hover:underline ${RING}`}>削除</button>}
        <div className="flex-1" />
        <button onClick={onClose} className={`min-h-10 rounded-lg border border-edge px-4 py-2 text-sm hover:bg-side ${RING}`}>閉じる</button>
        {canEdit && <button onClick={save} disabled={busy} className={`min-h-10 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50 ${RING}`}>保存</button>}
      </div>
    </Modal>
  );
}
