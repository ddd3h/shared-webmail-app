'use client';
// 共有メール: which shared mailbox the list shows, and which of them are shown at all (each person's own choice).
import { useState } from 'react';
import Icon from '@/components/ui/Icon';
import Menu, { MenuItem, MenuLine } from '@/components/ui/Menu';
import Modal from '@/components/Modal';
import { mailboxDot } from './ThreadRow';

export type TeamMailbox = { id: string; name: string; shown: boolean; unread: number };

export default function MailboxMenu({ items, value, unread, onChange, onSaved }: {
  items: TeamMailbox[];
  /** '' = every shown mailbox */
  value: string;
  unread: number;
  onChange: (id: string) => void;
  onSaved: (hidden: Set<string>) => Promise<void>;
}) {
  const [picking, setPicking] = useState(false);
  const chosen = items.find(m => m.id === value);
  return (
    <>
      <Menu testId="team-mailbox-menu" title="表示するメールボックス" width="min-w-60"
        className="flex min-h-10 max-w-52 items-center gap-1.5 rounded-md px-1.5 text-xs text-ink-2 hover:bg-soft hover:text-ink md:min-h-6.5"
        button={<>{chosen && mailboxDot(chosen.id, chosen.name)}<span className="truncate">{chosen ? chosen.name : 'すべてのメールボックス'}</span><Icon name="down" className="h-3 w-3" strokeWidth={2} /></>}>
        <MenuItem selected={value === ''} onClick={() => onChange('')}><span className="flex-1">すべてのメールボックス</span>{unread > 0 && <span className="text-xs tabular-nums text-ink-3">{unread}</span>}</MenuItem>
        {items.filter(m => m.shown).map(m => (
          <MenuItem key={m.id} selected={value === m.id} onClick={() => onChange(m.id)}>
            {mailboxDot(m.id, m.name)}<span className="min-w-0 flex-1 truncate">{m.name}</span>{m.unread > 0 && <span className="text-xs tabular-nums text-ink-3">{m.unread}</span>}
          </MenuItem>
        ))}
        <MenuLine />
        <MenuItem icon="gear" onClick={() => setPicking(true)}>表示を選ぶ</MenuItem>
      </Menu>
      {picking && <Picker items={items} onClose={() => setPicking(false)} onSaved={onSaved} />}
    </>
  );
}

function Picker({ items, onClose, onSaved }: { items: TeamMailbox[]; onClose: () => void; onSaved: (hidden: Set<string>) => Promise<void> }) {
  const [hidden, setHidden] = useState(() => new Set(items.filter(m => !m.shown).map(m => m.id)));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    const res = await fetch('/api/mailboxes/team-view', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hidden: [...hidden] }) }).catch(() => null);
    setSaving(false);
    if (!res?.ok) { setError(res ? '少なくとも1つは表示してください' : '保存できませんでした。通信の状態を確認してください'); return; }
    await onSaved(hidden);
    onClose();
  }

  return (
    <Modal title="共有メールに表示するメールボックス" hint="チェックを外したメールボックスは、共有メールの一覧と未読の数に出ません（検索には出ます）。自分だけの設定です。" onClose={onClose}>
      <ul className="max-h-72 overflow-y-auto">
        {items.map(m => (
          <li key={m.id} className="border-b border-line last:border-0">
            <label className="flex min-h-11 cursor-pointer items-center gap-2.5 px-1 text-sm hover:bg-side md:min-h-9">
              <input type="checkbox" className="h-4.5 w-4.5 shrink-0 rounded border-edge accent-primary md:h-4 md:w-4" checked={!hidden.has(m.id)}
                onChange={e => { const show = e.target.checked; setHidden(prev => { const n = new Set(prev); if (show) n.delete(m.id); else n.add(m.id); return n; }); }} />
              {mailboxDot(m.id, m.name)}<span className="min-w-0 flex-1 truncate">{m.name}</span>
              {m.unread > 0 && <span className="text-xs text-ink-3">未読 {m.unread}</span>}
            </label>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="mt-3 rounded-lg bg-alert-soft px-3 py-2 text-xs text-alert">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn btn-secondary" onClick={onClose}>閉じる</button>
        <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>保存</button>
      </div>
    </Modal>
  );
}
