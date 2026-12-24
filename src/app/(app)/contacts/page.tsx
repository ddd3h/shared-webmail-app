'use client';
import { useEffect, useState, useCallback, useRef } from 'react';
import Empty from '@/components/ui/Empty';
import Icon from '@/components/ui/Icon';
import Notice from '@/components/ui/Notice';
import PageHeader from '@/components/ui/PageHeader';
import Link from 'next/link';
import { Modal, modalFooter } from '@/components/work/ui';

type Contact = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  department: string | null;
  notes: string | null;
  source: string;
};

const EMPTY: Omit<Contact, 'id' | 'source'> = { name: '', email: '', phone: '', company: '', department: '', notes: '' };

function ContactModal({ contact, onClose, onSave }: {
  contact: Partial<Contact> | null;
  onClose: () => void;
  onSave: (data: Omit<Contact, 'id' | 'source'>) => Promise<void>;
}) {
  const [form, setForm] = useState<Omit<Contact, 'id' | 'source'>>(
    contact ? { name: contact.name ?? '', email: contact.email ?? '', phone: contact.phone ?? '', company: contact.company ?? '', department: contact.department ?? '', notes: contact.notes ?? '' }
    : EMPTY
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  function set(field: keyof typeof EMPTY) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm(f => ({ ...f, [field]: e.target.value }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) { setError('名前は必須です'); return; }
    setSaving(true);
    try { await onSave(form); } catch { setError('保存に失敗しました'); }
    finally { setSaving(false); }
  }

  return (
    <Modal title={contact?.id ? '連絡先を編集' : '連絡先を追加'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {error && <p role="alert" className="rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert">{error}</p>}
        <div>
          <label className="label" htmlFor="contact-name">名前 <span className="text-alert">*</span></label>
          <input id="contact-name" className="input max-md:min-h-10" value={form.name} onChange={set('name')} placeholder="山田 太郎" autoFocus />
        </div>
        <div>
          <label className="label" htmlFor="contact-email">メールアドレス</label>
          <input id="contact-email" className="input max-md:min-h-10" type="email" value={form.email ?? ''} onChange={set('email')} placeholder="taro@example.com" />
        </div>
        <div>
          <label className="label" htmlFor="contact-phone">電話番号</label>
          <input id="contact-phone" className="input max-md:min-h-10" value={form.phone ?? ''} onChange={set('phone')} placeholder="03-xxxx-xxxx" inputMode="tel" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="contact-company">会社名</label>
            <input id="contact-company" className="input max-md:min-h-10" value={form.company ?? ''} onChange={set('company')} placeholder="株式会社〇〇" />
          </div>
          <div>
            <label className="label" htmlFor="contact-department">部署</label>
            <input id="contact-department" className="input max-md:min-h-10" value={form.department ?? ''} onChange={set('department')} placeholder="営業部" />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="contact-notes">メモ</label>
          <textarea id="contact-notes" className="input resize-none" rows={2} value={form.notes ?? ''} onChange={set('notes')} placeholder="備考など" />
        </div>
        <div className={modalFooter}>
          <button type="button" onClick={onClose} className="btn btn-secondary btn-sm max-md:min-h-10 max-md:h-10">キャンセル</button>
          <button type="submit" disabled={saving} className="btn btn-primary btn-sm max-md:min-h-10 max-md:h-10">{saving ? '保存中…' : '保存'}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function ContactsPage() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [editing, setEditing] = useState<Contact | null | 'new'>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const spinnerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showSpinner, setShowSpinner] = useState(false);

  const fetchContacts = useCallback(async (q = '') => {
    if (spinnerRef.current) clearTimeout(spinnerRef.current);
    spinnerRef.current = setTimeout(() => setShowSpinner(true), 200);
    setLoadError(false);
    try {
      const params = q ? `?q=${encodeURIComponent(q)}` : '';
      const res = await fetch(`/api/contacts${params}`);
      if (!res.ok) throw new Error('failed');
      const d = await res.json();
      setContacts(d.contacts || []);
    } catch {
      setLoadError(true);
    } finally {
      if (spinnerRef.current) clearTimeout(spinnerRef.current);
      setShowSpinner(false);
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchContacts(); }, [fetchContacts]);

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    setSearch(searchInput);
    fetchContacts(searchInput);
  }

  async function saveContact(data: Omit<Contact, 'id' | 'source'>) {
    if (editing === 'new') {
      const res = await fetch('/api/contacts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      if (!res.ok) throw new Error();
      setEditing(null);
      fetchContacts(search);
    } else if (editing) {
      const res = await fetch(`/api/contacts/${editing.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      if (!res.ok) throw new Error();
      setEditing(null);
      fetchContacts(search);
    }
  }

  async function deleteContact(id: string) {
    setDeleteError(false);
    try {
      const res = await fetch(`/api/contacts/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('failed');
      setDeleteConfirm(null);
      setContacts(c => c.filter(x => x.id !== id));
    } catch {
      setDeleteError(true);
    }
  }

  // Avatar initial
  function initials(name: string) {
    return name.trim().charAt(0).toUpperCase() || '?';
  }

  return (
    <div className="space-y-4">
      {/* Modal */}
      {editing !== null && (
        <ContactModal
          contact={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSave={saveContact}
        />
      )}

      <PageHeader title="連絡帳" hint="全員で共有しています" actions={
        <button onClick={() => setEditing('new')} className="btn-primary min-h-9 max-md:min-h-10"><Icon name="plus" className="h-4 w-4" strokeWidth={2} />追加</button>
      } />

      {/* Search */}
      <form onSubmit={handleSearch} className="flex flex-wrap gap-2 md:max-w-xl">
        <div className="relative min-w-0 flex-1 basis-40">
          <Icon name="search" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input
            type="search"
            aria-label="連絡先を検索"
            placeholder="名前・メール・会社名で検索…"
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            className="input max-md:min-h-10 pl-9"
          />
        </div>
        <button type="submit" className="btn-secondary max-md:min-h-10">検索</button>
        {search && (
          <button type="button" onClick={() => { setSearchInput(''); setSearch(''); fetchContacts(''); }} className="btn-ghost max-md:min-h-10">クリア</button>
        )}
      </form>

      {deleteError && <Notice type="error">連絡先を削除できませんでした。時間をおいてもう一度お試しください。</Notice>}

      {showSpinner || loading ? (
        <div className="border-t border-line py-16 text-center" aria-busy="true" aria-label="連絡先を読み込み中">
          <div className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-ink-3 border-t-transparent" />
        </div>
      ) : loadError ? (
        <div className="border-t border-line px-4 py-12 text-center" role="alert">
          <p className="text-sm text-alert">連絡先を読み込めませんでした。時間をおいてもう一度お試しください。</p>
          <button type="button" onClick={() => { setLoading(true); fetchContacts(search); }} className="btn-secondary btn-sm mt-3 max-md:min-h-10">再読み込み</button>
        </div>
      ) : contacts.length === 0 ? (
        <div className="border-t border-line">
          <Empty icon="people" title={search ? '見つかりませんでした' : '連絡先がありません。追加してください。'} />
        </div>
      ) : (
        <div>
          <div aria-hidden className={`${COLS} hidden px-2 pb-1.5 text-xs font-semibold text-ink-3 md:grid`}><span>名前</span><span>メール</span><span>会社・部署</span><span>電話</span><span /></div>
          <ul className="rows" aria-label="連絡先の一覧">
            {contacts.map(c => {
              const company = [c.company, c.department].filter(Boolean).join(' / ');
              return (
                <li key={c.id} className="group row !py-2.5">
                  <div className={`flex items-center gap-3 md:grid ${COLS}`}>
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-soft text-sm font-semibold text-ink-2 md:h-8 md:w-8 md:text-xs">{initials(c.name)}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold text-ink">{c.name}</span>
                          {c.source === 'google' && <span className="shrink-0 rounded-sm bg-soft px-1.5 text-[0.6875rem] font-semibold leading-4.5 text-ink-2" title="Google 連絡先">G</span>}
                        </div>
                        {/* phone: the rest of the columns, under the name */}
                        <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[0.8125rem] text-ink-3 md:hidden">
                          {c.email && <ComposeLink contact={c} />}
                          {c.phone && <span>{c.phone}</span>}
                          {company && <span>{company}</span>}
                        </div>
                      </div>
                    </div>
                    <div className="hidden min-w-0 truncate text-[0.8125rem] md:block">{c.email && <ComposeLink contact={c} />}</div>
                    <div className="hidden min-w-0 truncate text-[0.8125rem] text-ink-2 md:block" title={company || undefined}>{company}</div>
                    <div className="hidden truncate text-[0.8125rem] tabular-nums text-ink-2 md:block">{c.phone}</div>
                    <div className="flex shrink-0 items-center justify-end md:[@media(hover:hover)]:opacity-0 md:[@media(hover:hover)]:group-focus-within:opacity-100 md:[@media(hover:hover)]:group-hover:opacity-100">
                      <button type="button" onClick={() => setEditing(c)} title="編集" aria-label={`${c.name}を編集`} className={`${ICON_BUTTON} hover:text-ink`}><Icon name="pen" className="h-4 w-4" /></button>
                      <button type="button" onClick={() => setDeleteConfirm(c.id)} title="削除" aria-label={`${c.name}を削除`} className={`${ICON_BUTTON} hover:text-alert ${deleteConfirm === c.id ? 'invisible' : ''}`}><Icon name="trash" className="h-4 w-4" /></button>
                    </div>
                  </div>
                  {deleteConfirm === c.id && (
                    <div className="mt-2 flex flex-wrap items-center justify-end gap-2 rounded-lg bg-alert-soft px-3 py-2">
                      <span className="mr-auto text-sm text-alert-strong">削除しますか？</span>
                      <button type="button" onClick={() => setDeleteConfirm(null)} className="btn-secondary btn-sm">いいえ</button>
                      <button type="button" onClick={() => deleteContact(c.id)} className="btn-danger btn-sm">はい</button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {!loading && !loadError && contacts.length > 0 && (
        <p className="text-[0.8125rem] text-ink-3">{contacts.length} 件</p>
      )}
    </div>
  );
}

// The columns of the table on wide screens (the head and every row use the same ones)
const COLS = 'md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,1.2fr)_8rem_4.5rem] md:items-center md:gap-4';
const ICON_BUTTON = 'grid h-10 w-10 place-items-center rounded-lg text-ink-3 transition-colors hover:bg-soft focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:h-8 md:w-8';

function ComposeLink({ contact: c }: { contact: Contact }) {
  return <Link href={`/threads?compose=${encodeURIComponent(c.email ?? '')}&name=${encodeURIComponent(c.name)}`} title="メールを書く" className="break-all text-ink-2 hover:text-ink hover:underline">{c.email}</Link>;
}
