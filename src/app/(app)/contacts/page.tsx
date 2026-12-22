'use client';
import { useEffect, useState, useCallback, useRef } from 'react';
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
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
        <div>
          <label className="label" htmlFor="contact-name">名前 <span className="text-red-500">*</span></label>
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

  // Color from name
  const COLORS = ['bg-blue-100 text-blue-700', 'bg-violet-100 text-violet-700', 'bg-emerald-100 text-emerald-700', 'bg-amber-100 text-amber-700', 'bg-rose-100 text-rose-700', 'bg-sky-100 text-sky-700'];
  function avatarColor(name: string) {
    return COLORS[name.charCodeAt(0) % COLORS.length];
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

      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-gray-900">連絡帳</h1>
          <p className="mt-0.5 hidden text-xs text-gray-500 md:block">全員で共有する社内連絡帳</p>
        </div>
        <button onClick={() => setEditing('new')} className="btn btn-primary btn-sm shrink-0 gap-1.5 max-md:min-h-10 max-md:h-10 max-md:px-4">
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
          追加
        </button>
      </div>

      {/* Search */}
      <form onSubmit={handleSearch} className="flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-1 basis-40">
          <svg aria-hidden className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="search"
            aria-label="連絡先を検索"
            placeholder="名前・メール・会社名で検索…"
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            className="input max-md:min-h-10 pl-9"
          />
        </div>
        <button type="submit" className="btn btn-secondary max-md:min-h-10">検索</button>
        {search && (
          <button type="button" onClick={() => { setSearchInput(''); setSearch(''); fetchContacts(''); }} className="btn btn-secondary max-md:min-h-10">クリア</button>
        )}
      </form>

      {deleteError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">連絡先を削除できませんでした。時間をおいてもう一度お試しください。</p>}

      {/* Contact list */}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xs">
        {showSpinner || loading ? (
          <div className="py-16 text-center" aria-busy="true" aria-label="連絡先を読み込み中">
            <div className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
          </div>
        ) : loadError ? (
          <div className="px-4 py-12 text-center" role="alert">
            <p className="text-sm text-red-700">連絡先を読み込めませんでした。時間をおいてもう一度お試しください。</p>
            <button type="button" onClick={() => { setLoading(true); fetchContacts(search); }} className="btn btn-secondary btn-sm mt-3 max-md:min-h-10 max-md:h-10">再読み込み</button>
          </div>
        ) : contacts.length === 0 ? (
          <div className="py-16 text-center">
            <svg className="mx-auto mb-3 h-12 w-12 text-gray-200" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
            <p className="text-sm text-gray-500">{search ? '見つかりませんでした' : '連絡先がありません。追加してください。'}</p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {contacts.map(c => (
              <div key={c.id} className="group px-4 py-3 transition-colors hover:bg-gray-50">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  {/* Avatar */}
                  <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold md:h-9 md:w-9 ${avatarColor(c.name)}`}>
                    {initials(c.name)}
                  </div>

                  {/* Info */}
                  <div className="min-w-0 flex-1 basis-40">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-gray-900">{c.name}</span>
                      {c.source === 'google' && (
                        <span className="shrink-0 rounded-sm bg-blue-50 px-1.5 py-0.5 text-xs font-medium text-blue-600" title="Google 連絡先">G</span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                      {c.email && (
                        <Link
                          href={`/threads?compose=${encodeURIComponent(c.email)}&name=${encodeURIComponent(c.name)}`}
                          className="break-all text-xs text-blue-600 hover:underline"
                          onClick={e => e.stopPropagation()}
                        >
                          {c.email}
                        </Link>
                      )}
                      {c.phone && <span className="text-xs text-gray-500">{c.phone}</span>}
                      {(c.company || c.department) && (
                        <span className="text-xs text-gray-500">{[c.company, c.department].filter(Boolean).join(' / ')}</span>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex shrink-0 items-center gap-1 opacity-100 transition-opacity md:[@media(hover:hover)]:opacity-0 md:[@media(hover:hover)]:group-hover:opacity-100 md:[@media(hover:hover)]:group-focus-within:opacity-100">
                    <button
                      type="button"
                      onClick={() => setEditing(c)}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-blue-50 hover:text-blue-600 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 md:h-8 md:w-8"
                      title="編集"
                      aria-label={`${c.name}を編集`}
                    >
                      <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                    </button>
                    {deleteConfirm !== c.id && (
                      <button
                        type="button"
                        onClick={() => setDeleteConfirm(c.id)}
                        className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-red-50 hover:text-red-600 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-red-400 md:h-8 md:w-8"
                        title="削除"
                        aria-label={`${c.name}を削除`}
                      >
                        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                      </button>
                    )}
                  </div>
                </div>
                {deleteConfirm === c.id && (
                  <div className="mt-2 flex flex-wrap items-center justify-end gap-2 rounded-lg border border-red-100 bg-red-50 px-3 py-2">
                    <span className="mr-auto text-xs text-red-700">削除しますか？</span>
                    <button
                      type="button"
                      onClick={() => setDeleteConfirm(null)}
                      className="inline-flex min-h-10 items-center rounded-lg border border-gray-200 bg-white px-3 text-xs text-gray-600 hover:bg-gray-50 md:min-h-8"
                    >
                      いいえ
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteContact(c.id)}
                      className="inline-flex min-h-10 items-center rounded-lg bg-red-600 px-3 text-xs font-medium text-white hover:bg-red-700 md:min-h-8"
                    >
                      はい
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {!loading && !loadError && contacts.length > 0 && (
        <p className="text-right text-xs text-gray-500">{contacts.length} 件</p>
      )}
    </div>
  );
}
