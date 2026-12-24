'use client';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import FoldCard from '@/components/mobile/FoldCard';
import { useFocusTrap, useModalLayer } from '@/components/Modal';
import MileageSettingsCard from '@/components/admin/MileageSettingsCard';
import FreeeSettingsCard from '@/components/admin/FreeeSettingsCard';
import MattermostChannelsCard from '@/components/admin/MattermostChannelsCard';
import FeatureSetFields, { featureChoice, type FeatureChoice } from '@/components/admin/FeatureSetFields';
import { isFeaturePreset, PRESET_LABEL } from '@/lib/features';
import { pageNumbers } from '@/lib/pagination';

const SPAM_PAGE_SIZE = 50;

type Item = { key: string; value: string; isSecret: boolean };
type User = { id: string; name: string; email: string; role: string; feature_preset?: string; feature_disabled?: string[]; mattermost_user_id: string | null };
type EditUser = { name: string; email: string; role: string; password: string; mattermost_user_id: string; features: FeatureChoice };
type PermEntry = { can_view: boolean; can_reply: boolean; can_assign: boolean };
type MbForm = {
  type: string; display_name: string; sender_name: string; email_address: string;
  username: string; password: string;
  imap_host: string; imap_port: number; imap_secure: boolean;
  smtp_host: string; smtp_port: number; smtp_secure: boolean;
  mattermost_channel_id: string;
  sync_mode: string;
};
const DEFAULT_MB_FORM: MbForm = {
  type: 'personal', display_name: '', sender_name: '', email_address: '', username: '', password: '',
  imap_host: process.env.NEXT_PUBLIC_DEFAULT_IMAP_HOST || 'imap.lolipop.jp',
  imap_port: Number(process.env.NEXT_PUBLIC_DEFAULT_IMAP_PORT) || 993,
  imap_secure: process.env.NEXT_PUBLIC_DEFAULT_IMAP_SECURE !== 'false',
  smtp_host: process.env.NEXT_PUBLIC_DEFAULT_SMTP_HOST || 'smtp.lolipop.jp',
  smtp_port: Number(process.env.NEXT_PUBLIC_DEFAULT_SMTP_PORT) || 465,
  smtp_secure: process.env.NEXT_PUBLIC_DEFAULT_SMTP_SECURE !== 'false',
  mattermost_channel_id: '',
  sync_mode: 'poll',
};
type MailboxFull = {
  id: string;
  type: 'personal' | 'team';
  display_name: string;
  email_address: string;
  is_active: boolean;
  sync_mode: string;
  owner_user_id: string | null;
  owner: { id: string; name: string } | null;
  sync_state: {
    status: string;
    last_sync_started_at: string | null;
    last_success_at: string | null;
    last_error: string | null;
  } | null;
  credentials: { imap_host: string; last_test_status: string | null; last_tested_at: string | null } | null;
  permissions: { user_id: string; can_view: boolean; can_reply: boolean; can_assign: boolean }[];
};

export type AdminTab = 'system' | 'mailboxes' | 'users' | 'spam';

// One screen of the 管理 area per tab (the tab bar lives in admin/layout.tsx). Each tab asks the server only for what it shows.
function AdminSettingsContent({ tab }: { tab: AdminTab }) {
  const [items, setItems] = useState<Item[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [mailboxes, setMailboxes] = useState<MailboxFull[]>([]);
  const [mbLoading, setMbLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Spam senders state
  const [spamSenders, setSpamSenders] = useState<{ id: string; type: string; address: string; note: string | null; created_at: string; creator: { name: string } | null }[]>([]);
  const [spamTab, setSpamTab] = useState<'blocklist' | 'whitelist'>('blocklist');
  const [spamPage, setSpamPage] = useState(1);
  const [spamPages, setSpamPages] = useState(1);
  const [spamTotal, setSpamTotal] = useState(0);
  const [spamNewAddress, setSpamNewAddress] = useState('');
  const [spamNewNote, setSpamNewNote] = useState('');
  const [spamAdding, setSpamAdding] = useState(false);
  const [spamError, setSpamError] = useState('');

  // ML classifier state
  const [mlStats, setMlStats] = useState<{ trained_at: string; spam_count: number; ham_count: number; version: number } | null>(null);
  const [mlUploading, setMlUploading] = useState(false);
  const [mlMsg, setMlMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [mlFile, setMlFile] = useState<File | null>(null);

  async function loadMlStats() {
    const res = await fetch('/api/admin/spam-classifier');
    if (res.ok) { const d = await res.json(); setMlStats(d.stats || null); }
  }

  async function handleMlExport() {
    const res = await fetch('/api/admin/spam-classifier/export');
    if (!res.ok) { setMlMsg({ type: 'error', text: 'エクスポート失敗' }); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'training-data.json.gz'; a.click();
    URL.revokeObjectURL(url);
  }

  async function handleMlUpload() {
    if (!mlFile) return;
    setMlUploading(true); setMlMsg(null);
    try {
      const text = await mlFile.text();
      if (!text.trim()) throw new Error('ファイルが空です');
      const model = JSON.parse(text);
      const { spamCount, hamCount } = model;
      if (!model.classes || !model.featureLogProbs) throw new Error('model.json のフォーマットが不正です。Pythonスクリプトで生成したファイルを使用してください');
      const res = await fetch('/api/admin/spam-classifier/model', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: text,  // send raw JSON directly — avoid double-encoding overhead
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`サーバーエラー (${res.status})${errText ? ': ' + errText.slice(0, 100) : ''}`);
      }
      const d = await res.json();
      if (d.ok) {
        setMlMsg({ type: 'success', text: `アップロード完了: spam ${spamCount}件 / ham ${hamCount}件` });
        setMlFile(null);
        loadMlStats();
      } else {
        setMlMsg({ type: 'error', text: d.error || 'アップロード失敗' });
      }
    } catch (e: unknown) {
      setMlMsg({ type: 'error', text: e instanceof Error ? e.message : 'ファイルの読み込みに失敗しました' });
    } finally {
      setMlUploading(false);
    }
  }

  async function loadSpamSenders(type = spamTab, wanted = spamPage) {
    const res = await fetch(`/api/admin/spam-senders?type=${type}&page=${wanted}&pageSize=${SPAM_PAGE_SIZE}`);
    if (!res.ok) return;
    const d = await res.json();
    setSpamSenders(d.items || []);
    setSpamTotal(d.total ?? 0);
    setSpamPages(d.pages ?? 1);
    if (d.page !== wanted) setSpamPage(d.page); // the page was past the end (the last row of it was deleted)
  }

  async function handleSpamAdd(e: React.FormEvent) {
    e.preventDefault();
    const address = spamNewAddress.trim().toLowerCase();
    if (!address) return;
    setSpamAdding(true); setSpamError('');
    const res = await fetch('/api/admin/spam-senders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: spamTab, address, note: spamNewNote.trim() || null })
    });
    setSpamAdding(false);
    if (res.ok) { setSpamNewAddress(''); setSpamNewNote(''); setSpamPage(1); loadSpamSenders(spamTab, 1); showMsg('success', '追加しました'); } // new rows are at the top of page 1
    else { const d = await res.json().catch(() => ({})); setSpamError(d.error || '追加に失敗しました'); }
  }

  async function handleSpamDelete(id: string) {
    if (!confirm('削除しますか？')) return;
    const res = await fetch(`/api/admin/spam-senders/${id}`, { method: 'DELETE' });
    if (res.ok) { loadSpamSenders(); showMsg('success', '削除しました'); }
  }
  const [googleLinked, setGoogleLinked] = useState(false);
  const [googleSyncing, setGoogleSyncing] = useState(false);
  const searchParams = useSearchParams();
  // Per-mailbox interaction state
  const [expandedPerms, setExpandedPerms] = useState<string | null>(null);
  const [permsEdit, setPermsEdit] = useState<Record<string, PermEntry>>({});
  const [savingPerms, setSavingPerms] = useState(false);
  const [syncing, setSyncing] = useState<Set<string>>(new Set());
  const [testing, setTesting] = useState<Set<string>>(new Set());
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; msg: string }>>({});

  // PWA icon
  const [iconFile, setIconFile] = useState<File | null>(null);
  const [iconPreview, setIconPreview] = useState<string | null>(null);
  const [iconUploading, setIconUploading] = useState(false);
  const [iconMsg, setIconMsg] = useState('');
  const [iconTs, setIconTs] = useState(Date.now());

  // Notification badge icon (Android status-bar glyph)
  const [badgeFile, setBadgeFile] = useState<File | null>(null);
  const [badgePreview, setBadgePreview] = useState<string | null>(null);
  const [badgeUploading, setBadgeUploading] = useState(false);
  const [badgeMsg, setBadgeMsg] = useState('');
  const [badgeTs, setBadgeTs] = useState(Date.now());

  // Mailbox modal
  const [showMbModal, setShowMbModal] = useState(false);
  const [mbModalId, setMbModalId] = useState<string | null>(null);
  const [mbForm, setMbForm] = useState<MbForm>(DEFAULT_MB_FORM);
  const [mbSaving, setMbSaving] = useState(false);
  const mbDialogRef = useRef<HTMLDivElement>(null);
  useModalLayer(showMbModal, () => setShowMbModal(false));
  useFocusTrap(mbDialogRef, showMbModal);

  // New user form
  const [showUserForm, setShowUserForm] = useState(false);
  const [newUser, setNewUser] = useState<{ name: string; email: string; password: string; role: string; mattermost_user_id: string; features: FeatureChoice }>({
    name: '', email: '', password: '', role: 'user', mattermost_user_id: '', features: { preset: 'all', disabled: [] },
  });

  // Edit user
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<EditUser>({ name: '', email: '', role: 'user', password: '', mattermost_user_id: '', features: { preset: 'all', disabled: [] } });

  function showMsg(type: 'success' | 'error', text: string) {
    setMsg({ type, text });
    setTimeout(() => setMsg(null), 4000);
  }

  async function loadUsers() {
    const data = await fetch('/api/users').then(r => r.json());
    setUsers(data.items || []);
  }

  useEffect(() => {
    // Show result of Google OAuth callback
    const googleLinkedParam = searchParams.get('google_linked');
    const googleErrorParam = searchParams.get('google_error');
    const googleDetail = searchParams.get('detail');
    if (googleLinkedParam) showMsg('success', 'Googleアカウントの連携が完了しました');
    if (googleErrorParam) {
      const errorMap: Record<string, string> = {
        access_denied: 'Googleアカウントへのアクセスが拒否されました',
        token_exchange_failed: `トークン取得に失敗しました${googleDetail ? ': ' + decodeURIComponent(googleDetail) : ''}`,
        not_configured: 'Google OAuth が設定されていません（GOOGLE_CLIENT_ID/SECRET を確認してください）',
        internal_error: '内部エラーが発生しました（サーバーログを確認してください）',
      };
      showMsg('error', errorMap[googleErrorParam] || `Google連携エラー: ${googleErrorParam}`);
    }

    // each tab asks only for what it shows
    const none = { items: [] as never[] };
    const wantsSettings = tab === 'system';
    const wantsUsers = tab === 'users' || tab === 'mailboxes';
    Promise.all([
      wantsSettings ? fetch('/api/admin/settings').then(r => r.json()) : Promise.resolve(none),
      wantsUsers ? fetch('/api/users').then(r => r.json()) : Promise.resolve(none),
      wantsSettings ? fetch('/api/contacts/google/sync').then(r => r.json()).catch(() => ({ linked: false })) : Promise.resolve({ linked: false }),
    ]).then(([settings, usersData, googleStatus]) => {
      setItems(settings.items || []);
      setUsers(usersData.items || []);
      setGoogleLinked(googleStatus.linked ?? false);
      setLoading(false);
    });
    if (tab === 'mailboxes') loadMailboxes();
    if (tab === 'spam') loadMlStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, tab]);

  // the list is read again whenever the list (ブロック / ホワイト) or the page changes
  useEffect(() => {
    if (tab === 'spam') loadSpamSenders(spamTab, spamPage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, spamTab, spamPage]);

  function getVal(key: string) {
    return items.find(i => i.key === key)?.value || '';
  }

  function setVal(key: string, value: string, isSecret = false) {
    setItems(prev => {
      const idx = prev.findIndex(x => x.key === key);
      if (idx >= 0) { const copy = [...prev]; copy[idx] = { ...copy[idx], value }; return copy; }
      return [...prev, { key, value, isSecret }];
    });
  }

  async function save() {
    const res = await fetch('/api/admin/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updates: items })
    });
    if (res.ok) showMsg('success', '設定を保存しました');
    else showMsg('error', '保存に失敗しました');
  }

  async function uploadIcon() {
    if (!iconFile) return;
    setIconUploading(true);
    setIconMsg('');
    try {
      const fd = new FormData();
      fd.append('icon', iconFile);
      const res = await fetch('/api/admin/pwa-icon', { method: 'POST', body: fd });
      if (res.ok) {
        setIconMsg('アップロードしました');
        setIconFile(null);
        if (iconPreview) { URL.revokeObjectURL(iconPreview); setIconPreview(null); }
        setIconTs(Date.now());
      } else {
        const d = await res.json().catch(() => ({}));
        const msg = d.error === 'too_large' ? 'ファイルが大きすぎます（5MB以下）'
          : d.error === 'invalid_type' ? 'PNG・JPEG・WebP のみ対応しています'
          : 'アップロードに失敗しました';
        setIconMsg(msg);
      }
    } finally {
      setIconUploading(false);
    }
  }

  async function uploadBadgeIcon() {
    if (!badgeFile) return;
    setBadgeUploading(true);
    setBadgeMsg('');
    try {
      const fd = new FormData();
      fd.append('badge', badgeFile);
      const res = await fetch('/api/admin/pwa-badge-icon', { method: 'POST', body: fd });
      if (res.ok) {
        setBadgeMsg('アップロードしました');
        setBadgeFile(null);
        if (badgePreview) { URL.revokeObjectURL(badgePreview); setBadgePreview(null); }
        setBadgeTs(Date.now());
      } else {
        const d = await res.json().catch(() => ({}));
        const msg = d.error === 'too_large' ? 'ファイルが大きすぎます（2MB以下）'
          : d.error === 'invalid_type' ? 'PNG・WebP のみ対応しています'
          : 'アップロードに失敗しました';
        setBadgeMsg(msg);
      }
    } finally {
      setBadgeUploading(false);
    }
  }

  async function resetBadgeIcon() {
    setBadgeUploading(true);
    setBadgeMsg('');
    try {
      const res = await fetch('/api/admin/pwa-badge-icon', { method: 'DELETE' });
      if (res.ok) {
        setBadgeMsg('デフォルトに戻しました');
        setBadgeTs(Date.now());
      } else {
        setBadgeMsg('リセットに失敗しました');
      }
    } finally {
      setBadgeUploading(false);
    }
  }

  async function syncGoogleContacts() {
    setGoogleSyncing(true);
    const res = await fetch('/api/contacts/google/sync', { method: 'POST' });
    setGoogleSyncing(false);
    if (res.ok) {
      const d = await res.json();
      showMsg('success', `Google連絡帳を同期しました（${d.synced} 件追加・更新、${d.skipped} 件スキップ）`);
    } else {
      const d = await res.json().catch(() => ({}));
      if (d.error === 'not_linked') showMsg('error', 'Googleアカウントが連携されていません');
      else showMsg('error', 'Google同期に失敗しました');
    }
  }

  async function disconnectGoogle() {
    if (!confirm('Googleアカウントの連携を解除しますか？')) return;
    const res = await fetch('/api/contacts/google/sync', { method: 'DELETE' });
    if (res.ok) {
      setGoogleLinked(false);
      showMsg('success', 'Googleアカウントの連携を解除しました');
    } else {
      showMsg('error', '連携解除に失敗しました');
    }
  }

  async function generateVapid() {
    const res = await fetch('/api/admin/settings/generate-vapid', { method: 'POST' });
    if (res.ok) {
      // Reload settings from server so secret keys show '••••••' (not a placeholder string)
      const updated = await fetch('/api/admin/settings').then(r => r.json());
      setItems(updated.items || []);
      showMsg('success', 'VAPID鍵を生成しました。次回から通知設定でテスト送信できます。');
    } else showMsg('error', 'VAPID鍵の生成に失敗しました');
  }

  async function createUser() {
    const res = await fetch('/api/users', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newUser.name,
        email: newUser.email,
        password: newUser.password,
        role: newUser.role,
        mattermost_user_id: newUser.mattermost_user_id,
        feature_preset: newUser.features.preset,
        feature_disabled: newUser.features.disabled,
      })
    });
    if (res.ok) {
      showMsg('success', 'ユーザーを作成しました');
      setNewUser({ name: '', email: '', password: '', role: 'user', mattermost_user_id: '', features: { preset: 'all', disabled: [] } });
      setShowUserForm(false);
      await loadUsers();
    } else {
      const err = await res.json().catch(() => ({}));
      showMsg('error', `ユーザー作成に失敗しました: ${err.error || ''}`);
    }
  }

  function openEdit(u: User) {
    setEditingId(u.id);
    setEditForm({
      name: u.name, email: u.email, role: u.role, password: '', mattermost_user_id: u.mattermost_user_id || '',
      features: featureChoice(u.feature_preset, u.feature_disabled),
    });
  }

  async function saveEdit() {
    if (!editingId) return;
    const body: Record<string, unknown> = {
      name: editForm.name,
      email: editForm.email,
      role: editForm.role,
      mattermost_user_id: editForm.mattermost_user_id || null,
      feature_preset: editForm.features.preset,
      feature_disabled: editForm.features.disabled,
    };
    if (editForm.password) body.password = editForm.password;
    const res = await fetch(`/api/users/${editingId}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (res.ok) {
      showMsg('success', 'ユーザーを更新しました');
      setEditingId(null);
      await loadUsers();
    } else {
      const err = await res.json().catch(() => ({}));
      showMsg('error', `更新に失敗しました: ${err.error || ''}`);
    }
  }

  async function deleteUser(u: User) {
    if (!confirm(`「${u.name}」を削除しますか？\nこの操作は元に戻せません。`)) return;
    const res = await fetch(`/api/users/${u.id}`, { method: 'DELETE' });
    if (res.ok) {
      showMsg('success', 'ユーザーを削除しました');
      await loadUsers();
    } else {
      const err = await res.json().catch(() => ({}));
      if (err.error === 'cannot_delete_self') showMsg('error', '自分自身は削除できません');
      else showMsg('error', '削除に失敗しました');
    }
  }

  if (loading) return <div className="flex items-center justify-center h-64 text-sm text-gray-500">読み込み中…</div>;

  async function loadMailboxes() {
    setMbLoading(true);
    const data = await fetch('/api/mailboxes').then(r => r.json()).catch(() => ({ items: [] }));
    setMailboxes(data.items || []);
    setMbLoading(false);
  }

  async function doSync(id: string) {
    setSyncing(prev => new Set(prev).add(id));
    await fetch(`/api/mailboxes/${id}/resync`, { method: 'POST' });
    setTimeout(async () => {
      await loadMailboxes();
      setSyncing(prev => { const s = new Set(prev); s.delete(id); return s; });
    }, 1500);
  }

  async function doTest(id: string) {
    setTesting(prev => new Set(prev).add(id));
    const res = await fetch(`/api/mailboxes/${id}/test`, { method: 'POST' });
    const d = await res.json().catch(() => ({}));
    setTesting(prev => { const s = new Set(prev); s.delete(id); return s; });
    const ok = res.ok && d.imap?.ok && d.smtp?.ok;
    setTestResults(prev => ({
      ...prev,
      [id]: { ok, msg: ok ? '接続OK' : (d.imap?.error || d.smtp?.error || '接続失敗') }
    }));
    setTimeout(() => setTestResults(prev => { const n = { ...prev }; delete n[id]; return n; }), 5000);
  }

  async function changeOwner(mailboxId: string, userId: string) {
    const res = await fetch(`/api/mailboxes/${mailboxId}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ owner_user_id: userId || null })
    });
    if (res.ok) { showMsg('success', '担当ユーザーを変更しました'); await loadMailboxes(); }
    else showMsg('error', '変更に失敗しました');
  }

  function openPerms(mb: MailboxFull) {
    const map: Record<string, PermEntry> = {};
    users.forEach(u => {
      const p = mb.permissions.find(pp => pp.user_id === u.id);
      map[u.id] = { can_view: !!p?.can_view, can_reply: !!p?.can_reply, can_assign: !!p?.can_assign };
    });
    setPermsEdit(map);
    setExpandedPerms(mb.id);
  }

  async function openMailboxModal(id: string | null) {
    setMbModalId(id);
    if (id) {
      const res = await fetch(`/api/mailboxes/${id}`);
      if (!res.ok) { showMsg('error', '設定の取得に失敗しました'); return; }
      const data = await res.json();
      setMbForm({
        type: data.type, display_name: data.display_name, sender_name: data.sender_name ?? '', email_address: data.email_address,
        username: data.credentials?.username ?? '', password: '',
        imap_host: data.credentials?.imap_host ?? 'imap.chart-inc.com',
        imap_port: data.credentials?.imap_port ?? 993,
        imap_secure: data.credentials?.imap_secure ?? true,
        smtp_host: data.credentials?.smtp_host ?? 'smtp.chart-inc.com',
        smtp_port: data.credentials?.smtp_port ?? 465,
        smtp_secure: data.credentials?.smtp_secure ?? true,
        mattermost_channel_id: data.mattermost_channel_id ?? '',
        sync_mode: data.sync_mode ?? 'poll'
      });
    } else {
      setMbForm(DEFAULT_MB_FORM);
    }
    setShowMbModal(true);
  }

  async function saveMailboxModal() {
    setMbSaving(true);
    let res: Response;
    if (mbModalId) {
      res = await fetch(`/api/mailboxes/${mbModalId}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: mbForm.type, display_name: mbForm.display_name, sender_name: mbForm.sender_name,
          sync_mode: mbForm.sync_mode,
          mattermost_channel_id: mbForm.mattermost_channel_id || null,
          credentials: {
            username: mbForm.username,
            ...(mbForm.password ? { password: mbForm.password } : {}),
            imap: { host: mbForm.imap_host, port: Number(mbForm.imap_port), secure: mbForm.imap_secure },
            smtp: { host: mbForm.smtp_host, port: Number(mbForm.smtp_port), secure: mbForm.smtp_secure }
          }
        })
      });
    } else {
      res = await fetch('/api/mailboxes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: mbForm.type, display_name: mbForm.display_name, sender_name: mbForm.sender_name, email_address: mbForm.email_address,
          username: mbForm.username, password: mbForm.password,
          imap: { host: mbForm.imap_host, port: Number(mbForm.imap_port), secure: mbForm.imap_secure },
          smtp: { host: mbForm.smtp_host, port: Number(mbForm.smtp_port), secure: mbForm.smtp_secure }
        })
      });
    }
    setMbSaving(false);
    if (res.ok) {
      showMsg('success', mbModalId ? 'メールアカウントを更新しました' : 'メールアカウントを作成しました');
      setShowMbModal(false);
      await loadMailboxes();
    } else {
      const err = await res.json().catch(() => ({}));
      showMsg('error', `${mbModalId ? '更新' : '作成'}に失敗しました: ${err.error || ''}`);
    }
  }

  async function deleteMailboxModal(mb: MailboxFull) {
    if (!confirm(`「${mb.display_name}」を削除しますか？\nこの操作は元に戻せません。`)) return;
    const res = await fetch(`/api/mailboxes/${mb.id}`, { method: 'DELETE' });
    if (res.ok) {
      showMsg('success', 'メールアカウントを削除しました');
      setShowMbModal(false);
      await loadMailboxes();
    } else {
      showMsg('error', '削除に失敗しました');
    }
  }

  async function savePerms(mailboxId: string) {
    setSavingPerms(true);
    const items = users.map(u => ({
      user_id: u.id,
      can_view: !!permsEdit[u.id]?.can_view,
      can_reply: !!permsEdit[u.id]?.can_reply,
      can_assign: !!permsEdit[u.id]?.can_assign
    }));
    const res = await fetch(`/api/mailboxes/${mailboxId}/permissions`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items })
    });
    setSavingPerms(false);
    if (res.ok) { showMsg('success', '権限を保存しました'); setExpandedPerms(null); await loadMailboxes(); }
    else showMsg('error', '権限の保存に失敗しました');
  }

  const HEADING: Record<AdminTab, [string, string]> = {
    system: ['システム設定', 'メール同期・通知・連携・アイコンなど、アプリ全体の設定'],
    users: ['ユーザー管理', 'アカウントの追加・変更・削除'],
    mailboxes: ['メールアカウント', '個人・チームのメールアカウントと、見られる人の権限'],
    spam: ['迷惑メール管理', '拒否・許可するアドレスと、自動判定の学習データ'],
  };
  return (
    <div className="space-y-6">
      {msg && (
        <div role="status" aria-live="polite" className={`fixed top-4 left-4 right-4 sm:left-auto z-50 rounded-lg px-4 py-3 text-sm font-medium shadow-lg ${msg.type === 'success' ? 'bg-emerald-500 text-white' : 'bg-red-500 text-white'}`}>
          {msg.text}
        </div>
      )}

      <div>
        <h1 className="text-xl font-bold text-gray-900">{HEADING[tab][0]}</h1>
        <p className="hidden md:block text-xs text-gray-500 mt-0.5">{HEADING[tab][1]}</p>
      </div>

      {/* Sticky save bar for system settings */}
      {tab === 'system' && (
        <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+96px)] md:bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-sm border-t border-gray-200 shadow-[0_-4px_12px_rgba(0,0,0,0.06)]">
          <div className="mx-auto max-w-7xl px-2 sm:px-6 lg:px-8">
            <div className="max-w-2xl py-3 flex items-center gap-4">
              <p className="text-xs text-gray-500 hidden lg:block flex-1">一部の設定（NEXT_PUBLIC_APP_URL など）はサーバー再起動・再ビルド後に反映されます</p>
              <button onClick={save} className="btn btn-primary px-6 w-full md:w-auto md:ml-auto max-md:min-h-10">設定を保存</button>
            </div>
          </div>
        </div>
      )}

      {/* System Settings */}
      {tab === 'system' && (
        <div className="space-y-4 md:space-y-6 max-w-2xl pb-20">
          <MileageSettingsCard />

          <MattermostChannelsCard />

          <FreeeSettingsCard />

          <FoldCard title="アプリ基本設定" className="card p-6" bodyClass="">
            <div className="space-y-4">
              <div>
                <label className="label">アプリURL（NEXT_PUBLIC_APP_URL）</label>
                <input className="input" value={getVal('NEXT_PUBLIC_APP_URL')} onChange={e => setVal('NEXT_PUBLIC_APP_URL', e.target.value)} placeholder="https://mail.example.com" />
                <p className="text-xs text-gray-500 mt-1">Web Push通知・OAuthコールバックなどで使用。変更後は再ビルドが必要です。</p>
              </div>
              <div>
                <label className="label">同期間隔（秒）</label>
                <input type="number" className="input" value={getVal('SYNC_DEFAULT_INTERVAL_SEC')} onChange={e => setVal('SYNC_DEFAULT_INTERVAL_SEC', e.target.value)} placeholder="180" />
              </div>
              <div>
                <label className="label">迷惑メール ML 判定閾値（delta/n）</label>
                <input type="number" step="0.1" min="0" className="input" value={getVal('SPAM_DELTA_THRESHOLD')} onChange={e => setVal('SPAM_DELTA_THRESHOLD', e.target.value)} placeholder="0.5" />
                <p className="text-xs text-gray-500 mt-1">1トークンあたりの平均 log-odds 差。大きいほど保守的（誤検知が減る）。デフォルト: 0.5</p>
              </div>
              <div>
                <label className="label">署名テンプレート</label>
                <textarea className="input min-h-[100px] font-mono text-xs" value={getVal('DEFAULT_SIGNATURE_TEMPLATE')} onChange={e => setVal('DEFAULT_SIGNATURE_TEMPLATE', e.target.value)} placeholder="───────────────\n{{name}}\n\nEmail: {{email}}\n───────────────" />
                <p className="text-xs text-gray-500 mt-1">{"{{name}} と {{email}} が使えます。"}</p>
              </div>
            </div>
          </FoldCard>

          <FoldCard title={<span className="flex items-center gap-2 text-red-900"><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m0 0v2m0-2h2m-2 0H10m11-3V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2h11l4 4V12z" /></svg>セキュリティ設定</span>} className="card p-6 border-red-100 bg-red-50/10" bodyClass="">
            <div className="space-y-4">
              <div>
                <label className="label">SESSION_SECRET</label>
                <input type="password" className="input font-mono text-xs" value={getVal('SESSION_SECRET')} onChange={e => setVal('SESSION_SECRET', e.target.value, true)} placeholder="CHANGE_ME_at_least_32_chars_long_random_string" />
              </div>
              <div>
                <label className="label">ENCRYPTION_KEY_HEX (32 bytes HEX)</label>
                <input type="password" className="input font-mono text-xs" value={getVal('ENCRYPTION_KEY_HEX')} onChange={e => setVal('ENCRYPTION_KEY_HEX', e.target.value, true)} placeholder="64 characters HEX" />
                <p className="text-xs text-red-500 mt-1 italic">※注意: これを変更すると既存の保存済みメールパスワードが復号できなくなります。</p>
              </div>
              <div>
                <label className="label">CRON_SECRET</label>
                <input type="password" className="input font-mono text-xs" value={getVal('CRON_SECRET')} onChange={e => setVal('CRON_SECRET', e.target.value, true)} placeholder="API認証用トークン" />
              </div>
              <div>
                <label className="label">大量削除の承認閾値 (0.0〜1.0)</label>
                <input type="number" step="0.1" min="0" max="1" className="input font-mono text-xs" value={getVal('BULK_DELETE_THRESHOLD')} onChange={e => setVal('BULK_DELETE_THRESHOLD', e.target.value)} placeholder="0.3 (30%)" />
                <p className="text-[10px] text-gray-500 mt-1">共有メールにおいて、メールボックスの何割以上を一度に削除する場合に管理者の承認を必要とするかを指定します。デフォルトは 0.3 (30%) です。</p>
              </div>
            </div>
          </FoldCard>

          <FoldCard title="インフラ設定" className="card p-6" bodyClass="">
            <div className="space-y-4">
              <div>
                <label className="label">REDIS_URL (キュー管理用)</label>
                <input className="input font-mono text-xs" value={getVal('REDIS_URL')} onChange={e => setVal('REDIS_URL', e.target.value)} placeholder="redis://localhost:6379" />
              </div>
              <div>
                <label className="label">IMAP接続タイムアウト (ms)</label>
                <input type="number" className="input" value={getVal('EMAIL_CONNECT_TIMEOUT_MS')} onChange={e => setVal('EMAIL_CONNECT_TIMEOUT_MS', e.target.value)} placeholder="10000" />
              </div>
            </div>
          </FoldCard>

          <FoldCard title="アカウント追加時のデフォルト" className="card p-6" bodyClass="">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-3">
                <h3 className="text-xs font-bold text-gray-500 uppercase">IMAP (受信)</h3>
                <div>
                  <label className="label text-[10px]">デフォルトホスト</label>
                  <input className="input text-sm" value={getVal('NEXT_PUBLIC_DEFAULT_IMAP_HOST')} onChange={e => setVal('NEXT_PUBLIC_DEFAULT_IMAP_HOST', e.target.value)} />
                </div>
                <div className="flex gap-4">
                  <div className="flex-1">
                    <label className="label text-[10px]">ポート</label>
                    <input className="input text-sm" value={getVal('NEXT_PUBLIC_DEFAULT_IMAP_PORT')} onChange={e => setVal('NEXT_PUBLIC_DEFAULT_IMAP_PORT', e.target.value)} />
                  </div>
                  <div className="pt-6">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={getVal('NEXT_PUBLIC_DEFAULT_IMAP_SECURE') === 'true'} onChange={e => setVal('NEXT_PUBLIC_DEFAULT_IMAP_SECURE', String(e.target.checked))} className="h-4 w-4 rounded-sm border-gray-300 text-blue-600" />
                      <span className="text-xs">SSL/TLS</span>
                    </label>
                  </div>
                </div>
              </div>
              <div className="space-y-3">
                <h3 className="text-xs font-bold text-gray-500 uppercase">SMTP (送信)</h3>
                <div>
                  <label className="label text-[10px]">デフォルトホスト</label>
                  <input className="input text-sm" value={getVal('NEXT_PUBLIC_DEFAULT_SMTP_HOST')} onChange={e => setVal('NEXT_PUBLIC_DEFAULT_SMTP_HOST', e.target.value)} />
                </div>
                <div className="flex gap-4">
                  <div className="flex-1">
                    <label className="label text-[10px]">ポート</label>
                    <input className="input text-sm" value={getVal('NEXT_PUBLIC_DEFAULT_SMTP_PORT')} onChange={e => setVal('NEXT_PUBLIC_DEFAULT_SMTP_PORT', e.target.value)} />
                  </div>
                  <div className="pt-6">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={getVal('NEXT_PUBLIC_DEFAULT_SMTP_SECURE') === 'true'} onChange={e => setVal('NEXT_PUBLIC_DEFAULT_SMTP_SECURE', String(e.target.checked))} className="h-4 w-4 rounded-sm border-gray-300 text-blue-600" />
                      <span className="text-xs">SSL/TLS</span>
                    </label>
                  </div>
                </div>
              </div>
            </div>
          </FoldCard>

          <FoldCard title="管理者通知設定 (SMTP)" className="card p-6" bodyClass="">
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2">
                  <label className="label">ホスト</label>
                  <input className="input" value={getVal('NOTIFY_SMTP_HOST')} onChange={e => setVal('NOTIFY_SMTP_HOST', e.target.value)} placeholder="smtp.gmail.com" />
                </div>
                <div>
                  <label className="label">ポート</label>
                  <input type="number" className="input" value={getVal('NOTIFY_SMTP_PORT')} onChange={e => setVal('NOTIFY_SMTP_PORT', e.target.value)} placeholder="587" />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={getVal('NOTIFY_SMTP_SECURE') === 'true'} onChange={e => setVal('NOTIFY_SMTP_SECURE', String(e.target.checked))} className="h-4 w-4 rounded-sm border-gray-300 text-blue-600" />
                  <span className="text-sm">SSL/TLS</span>
                </label>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="label">ユーザー名</label>
                  <input className="input" value={getVal('NOTIFY_SMTP_USER')} onChange={e => setVal('NOTIFY_SMTP_USER', e.target.value)} />
                </div>
                <div>
                  <label className="label">パスワード</label>
                  <input type="password" className="input" value={getVal('NOTIFY_SMTP_PASS')} onChange={e => setVal('NOTIFY_SMTP_PASS', e.target.value, true)} />
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="label">送信元メールアドレス</label>
                  <input className="input" value={getVal('NOTIFY_FROM_EMAIL')} onChange={e => setVal('NOTIFY_FROM_EMAIL', e.target.value)} placeholder="noreply@example.com" />
                </div>
                <div>
                  <label className="label">通知先管理者アドレス</label>
                  <input className="input" value={getVal('NOTIFY_ADMIN_EMAIL')} onChange={e => setVal('NOTIFY_ADMIN_EMAIL', e.target.value)} placeholder="admin@example.com" />
                </div>
                <div>
                  <label className="label">X-Mailer 組織名 (MAILER_ORG_NAME)</label>
                  <input className="input" value={getVal('MAILER_ORG_NAME')} onChange={e => setVal('MAILER_ORG_NAME', e.target.value)} placeholder="Chart Inc." />
                  <p className="text-xs text-gray-500 mt-1">送信メールの X-Mailer ヘッダーに付加されます（例: shared-webmail-app for Chart Inc.）</p>
                </div>
              </div>
            </div>
          </FoldCard>

          <FoldCard title="Web Push (VAPID)" className="card p-6" bodyClass="">
            <div className="space-y-3">
              <div>
                <label className="label">VAPID 公開鍵</label>
                <input className="input font-mono text-xs" value={getVal('VAPID_PUBLIC_KEY')} onChange={e => setVal('VAPID_PUBLIC_KEY', e.target.value)} placeholder="未設定" />
              </div>
              <div>
                <label className="label">VAPID 秘密鍵</label>
                <input type="password" className="input font-mono text-xs" value={getVal('VAPID_PRIVATE_KEY')} onChange={e => setVal('VAPID_PRIVATE_KEY', e.target.value)} placeholder="未設定" />
              </div>
              <div>
                <label className="label">VAPID Subject</label>
                <input className="input" value={getVal('VAPID_SUBJECT')} onChange={e => setVal('VAPID_SUBJECT', e.target.value)} placeholder="mailto:admin@example.com" />
              </div>
              <button onClick={generateVapid} className="btn btn-secondary btn-sm max-md:min-h-10">🔑 VAPID鍵を自動生成</button>
            </div>
          </FoldCard>

          <FoldCard title="Mattermost" className="card p-6" bodyClass="">
            <div className="space-y-3">
              <div>
                <label className="label">Base URL</label>
                <input className="input" value={getVal('MATTERMOST_BASE_URL')} onChange={e => setVal('MATTERMOST_BASE_URL', e.target.value)} placeholder="https://mattermost.example.com" />
              </div>
              <div>
                <label className="label">Bot Token</label>
                <input type="password" className="input" value={getVal('MATTERMOST_BOT_TOKEN')} onChange={e => setVal('MATTERMOST_BOT_TOKEN', e.target.value)} placeholder="xoxb-..." />
              </div>
              <div>
                <label className="label">デフォルトチャンネルID</label>
                <input className="input" value={getVal('MATTERMOST_DEFAULT_CHANNEL_ID')} onChange={e => setVal('MATTERMOST_DEFAULT_CHANNEL_ID', e.target.value)} />
              </div>
              <div>
                <label className="label">リンクプレビュー（OGP）を許可する接続元IP</label>
                <input
                  className="input font-mono text-xs"
                  value={getVal('MATTERMOST_PREVIEW_ALLOWED_IPS')}
                  onChange={e => setVal('MATTERMOST_PREVIEW_ALLOWED_IPS', e.target.value)}
                  placeholder="例: 192.168.10.20, 10.0.0.0/24"
                />
                <p className="text-xs text-gray-500 mt-1">
                  Mattermostサーバーがこのアプリにリンクプレビューを取りに来るときの送信元IP（カンマ区切り、/16より狭いCIDR可）。
                  空のときはOGPを出しません。Mattermost側の「リンクプレビュー」も有効にしてください。
                </p>
              </div>
            </div>
          </FoldCard>

          <FoldCard title="同期設定" className="card p-6" bodyClass="">
            <div>
              <label className="label">同期間隔（秒）</label>
              <input type="number" className="input" value={getVal('SYNC_DEFAULT_INTERVAL_SEC')} onChange={e => setVal('SYNC_DEFAULT_INTERVAL_SEC', e.target.value)} placeholder="180" />
            </div>
          </FoldCard>

          <FoldCard title="AI返信アシスト" className="card p-6" bodyClass="">
            <p className="text-xs text-gray-500 mb-4">OpenRouter経由でAIによる返信文生成・校正を利用できます。APIキーは <a href="https://openrouter.ai/keys" target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">openrouter.ai</a> で取得してください。</p>
            <div className="space-y-3">
              <div>
                <label className="label">OpenRouter APIキー</label>
                <input type="password" className="input font-mono text-xs" value={getVal('OPENROUTER_API_KEY')} onChange={e => setVal('OPENROUTER_API_KEY', e.target.value, true)} placeholder="sk-or-..." />
              </div>
              <div>
                <label className="label">使用モデル</label>
                <input className="input font-mono text-xs" value={getVal('OPENROUTER_MODEL')} onChange={e => setVal('OPENROUTER_MODEL', e.target.value)} placeholder="anthropic/claude-3.5-haiku" />
                <p className="text-xs text-gray-500 mt-1">例: anthropic/claude-3.5-haiku、openai/gpt-4o-mini</p>
              </div>
              <div>
                <label className="label">追加プロンプト（任意）</label>
                <textarea
                  className="input text-sm font-mono min-h-[80px] resize-y"
                  value={getVal('AI_REPLY_EXTRA_PROMPT')}
                  onChange={e => setVal('AI_REPLY_EXTRA_PROMPT', e.target.value)}
                  placeholder="例: 文末は「よろしくお願いいたします。」で統一してください。"
                />
                <p className="text-xs text-gray-500 mt-1">システムプロンプトの末尾に追加されます。文体・口調・禁止事項などを指定できます。</p>
              </div>
            </div>
          </FoldCard>

          <FoldCard title="Google OAuth" className="card p-6" bodyClass="">
            <p className="text-xs text-gray-500 mb-4">Google連絡帳同期に必要なOAuthクライアント認証情報です。<a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">Google Cloud Console</a> で取得してください。</p>
            <div className="space-y-3">
              <div>
                <label className="label">クライアントID（GOOGLE_CLIENT_ID）</label>
                <input className="input font-mono text-xs" value={getVal('GOOGLE_CLIENT_ID')} onChange={e => setVal('GOOGLE_CLIENT_ID', e.target.value)} placeholder="xxxxxxxxxx.apps.googleusercontent.com" />
              </div>
              <div>
                <label className="label">クライアントシークレット（GOOGLE_CLIENT_SECRET）</label>
                <input type="password" className="input font-mono text-xs" value={getVal('GOOGLE_CLIENT_SECRET')} onChange={e => setVal('GOOGLE_CLIENT_SECRET', e.target.value, true)} placeholder="GOCSPX-..." />
              </div>
            </div>
          </FoldCard>

          <FoldCard title="Google 連絡帳" className="card p-6" bodyClass="">
            <p className="text-xs text-gray-500 mb-4">Googleアカウントを連携し、Google Contactsの連絡先を社内連絡帳に同期します。</p>
            <div className="flex items-center gap-3 flex-wrap">
              <span className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full ${googleLinked ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${googleLinked ? 'bg-emerald-500' : 'bg-gray-400'}`} />
                {googleLinked ? '連携済み' : '未連携'}
              </span>
              {googleLinked ? (
                <div className="flex gap-2">
                  <button onClick={syncGoogleContacts} disabled={googleSyncing} className="btn btn-secondary btn-sm gap-1.5 max-md:min-h-10">
                    <svg className={`w-4 h-4 ${googleSyncing ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                    </svg>
                    {googleSyncing ? '同期中…' : '今すぐ同期'}
                  </button>
                  <button onClick={disconnectGoogle} className="btn btn-secondary btn-sm text-red-600 hover:bg-red-50 border-red-100 max-md:min-h-10">
                    連携を解除
                  </button>
                </div>
              ) : (
                <a href="/api/contacts/google/auth" className="btn btn-secondary btn-sm gap-1.5 max-md:min-h-10">
                  <svg className="w-4 h-4" viewBox="0 0 24 24">
                    <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                    <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                    <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
                    <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                  </svg>
                  Googleアカウントで連携
                </a>
              )}
            </div>
          </FoldCard>

          <FoldCard title="PWA アイコン" className="card p-6" bodyClass="">
            <p className="text-xs text-gray-500 mb-4">ホーム画面に追加したときに表示されるアイコンです。正方形のPNG画像（512×512px以上推奨）をアップロードしてください。</p>
            <div className="flex items-start gap-5 flex-wrap">
              <div className="flex flex-col items-center gap-1.5">
                <span className="text-xs text-gray-500">現在のアイコン</span>
                <img
                  key={iconTs}
                  src={`/icon-192.png?t=${iconTs}`}
                  alt="現在のPWAアイコン"
                  className="w-20 h-20 rounded-2xl border border-gray-200 shadow-xs object-cover bg-gray-50"
                />
              </div>
              {iconPreview && (
                <div className="flex flex-col items-center gap-1.5">
                  <span className="text-xs text-gray-500">アップロード後</span>
                  <img
                    src={iconPreview}
                    alt="新アイコンプレビュー"
                    className="w-20 h-20 rounded-2xl border-2 border-blue-400 shadow-xs object-cover"
                  />
                </div>
              )}
              <div className="flex flex-col gap-2">
                <label className="cursor-pointer inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 transition-colors text-sm text-gray-700 font-medium border border-gray-200">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  画像を選択
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    onChange={e => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setIconFile(f);
                      if (iconPreview) URL.revokeObjectURL(iconPreview);
                      setIconPreview(URL.createObjectURL(f));
                      setIconMsg('');
                    }}
                  />
                </label>
                {iconFile && (
                  <button onClick={uploadIcon} disabled={iconUploading} className="btn btn-primary btn-sm max-md:min-h-10">
                    {iconUploading ? 'アップロード中…' : 'アップロード'}
                  </button>
                )}
                {iconMsg && (
                  <p className={`text-xs ${iconMsg.includes('失敗') || iconMsg.includes('すぎ') || iconMsg.includes('のみ') ? 'text-red-600' : 'text-emerald-600'}`}>
                    {iconMsg}
                  </p>
                )}
              </div>
            </div>
          </FoldCard>

          <FoldCard title="通知バッジアイコン" className="card p-6" bodyClass="">
            <p className="text-xs text-gray-500 mb-4">
              Android通知のステータスバーに表示される小さいアイコンです。透過PNG（背景なし・白いシルエットのみ）を使ってください。
              通常のPWAアイコンをそのまま使うと、透過が無いため塗りつぶした四角（■）で表示されてしまいます。
            </p>
            <div className="flex items-start gap-5 flex-wrap">
              <div className="flex flex-col items-center gap-1.5">
                <span className="text-xs text-gray-500">現在のバッジアイコン</span>
                <img
                  key={badgeTs}
                  src={`/icon-badge.png?t=${badgeTs}`}
                  alt="現在の通知バッジアイコン"
                  className="w-20 h-20 rounded-2xl border border-gray-200 shadow-xs object-contain bg-gray-800 p-2"
                />
              </div>
              {badgePreview && (
                <div className="flex flex-col items-center gap-1.5">
                  <span className="text-xs text-gray-500">アップロード後</span>
                  <img
                    src={badgePreview}
                    alt="新バッジアイコンプレビュー"
                    className="w-20 h-20 rounded-2xl border-2 border-blue-400 shadow-xs object-contain bg-gray-800 p-2"
                  />
                </div>
              )}
              <div className="flex flex-col gap-2">
                <label className="cursor-pointer inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 transition-colors text-sm text-gray-700 font-medium border border-gray-200">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  画像を選択
                  <input
                    type="file"
                    accept="image/png,image/webp"
                    className="sr-only"
                    onChange={e => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setBadgeFile(f);
                      if (badgePreview) URL.revokeObjectURL(badgePreview);
                      setBadgePreview(URL.createObjectURL(f));
                      setBadgeMsg('');
                    }}
                  />
                </label>
                <div className="flex items-center gap-2">
                  {badgeFile && (
                    <button onClick={uploadBadgeIcon} disabled={badgeUploading} className="btn btn-primary btn-sm max-md:min-h-10">
                      {badgeUploading ? 'アップロード中…' : 'アップロード'}
                    </button>
                  )}
                  <button onClick={resetBadgeIcon} disabled={badgeUploading} className="btn btn-secondary btn-sm max-md:min-h-10">
                    デフォルトに戻す
                  </button>
                </div>
                {badgeMsg && (
                  <p className={`text-xs ${badgeMsg.includes('失敗') || badgeMsg.includes('すぎ') || badgeMsg.includes('のみ') ? 'text-red-600' : 'text-emerald-600'}`}>
                    {badgeMsg}
                  </p>
                )}
              </div>
            </div>
          </FoldCard>

        </div>
      )}

      {/* Mailbox Management */}
      {tab === 'mailboxes' && (
        <div className="space-y-4">
          <div className="flex items-center justify-end gap-4 sm:justify-between">
            <p className="hidden text-sm text-gray-500 sm:block">全メールアカウントの設定・同期状態・担当ユーザー管理</p>
            <div className="flex shrink-0 flex-nowrap gap-2">
              <button onClick={loadMailboxes} disabled={mbLoading} className="btn btn-secondary btn-sm whitespace-nowrap max-md:min-h-10">
                {mbLoading ? '更新中…' : '更新'}
              </button>
              <button onClick={() => openMailboxModal(null)} className="btn btn-primary btn-sm whitespace-nowrap max-md:min-h-10">+ 追加</button>
            </div>
          </div>

          {mbLoading && mailboxes.length === 0 ? (
            <div role="status" className="text-center py-12 text-sm text-gray-500">読み込み中…</div>
          ) : mailboxes.length === 0 ? (
            <div className="text-center py-12 text-sm text-gray-500">メールアカウントがありません</div>
          ) : (
            <div className="space-y-3">
              {mailboxes.map(mb => {
                const ss = mb.sync_state;
                const status = ss?.status ?? 'none';
                const statusColor = status === 'idle' ? 'bg-emerald-100 text-emerald-700' : status === 'running' ? 'bg-blue-100 text-blue-700' : status === 'error' ? 'bg-red-100 text-red-700' : 'bg-gray-100 text-gray-500';
                const statusLabel = status === 'idle' ? '正常' : status === 'running' ? '同期中' : status === 'error' ? 'エラー' : '未同期';
                const fmt = (d: string | null) => d ? new Date(d).toLocaleString('ja-JP', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
                const tr = testResults[mb.id];
                const isPermsOpen = expandedPerms === mb.id;

                return (
                  <div key={mb.id} className="card overflow-hidden">
                    <div className="p-4">
                      {/* Header row */}
                      <div className="flex items-start gap-3 flex-wrap">
                        <div className="flex items-center gap-2 shrink-0 mt-0.5">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${statusColor}`}>
                            {status === 'running' && <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse mr-1.5" />}
                            {statusLabel}
                          </span>
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ring-1 ring-inset ${mb.type === 'team' ? 'bg-purple-50 text-purple-700 ring-purple-200' : 'bg-sky-50 text-sky-700 ring-sky-200'}`}>
                            {mb.type === 'team' ? 'チーム' : '個人'}
                          </span>
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-gray-900 text-sm">{mb.display_name}</p>
                          <p className="text-xs text-gray-500">{mb.email_address}</p>
                          {mb.credentials?.imap_host && (
                            <p className="text-xs text-gray-500">IMAP: {mb.credentials.imap_host}</p>
                          )}
                          <span className={`inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded-sm font-medium ${mb.sync_mode === 'idle' ? 'bg-blue-50 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                            {mb.sync_mode === 'idle' ? (
                              <><span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />IDLE</>
                            ) : 'ポーリング'}
                          </span>
                        </div>
                        {/* Action buttons */}
                        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                          {tr && (
                            <span className={`text-xs px-2 py-0.5 rounded-sm ${tr.ok ? 'text-emerald-600 bg-emerald-50' : 'text-red-600 bg-red-50'}`}>
                              {tr.msg}
                            </span>
                          )}
                          <button
                            onClick={() => doTest(mb.id)}
                            disabled={testing.has(mb.id)}
                            className="btn btn-secondary btn-sm max-md:min-h-10"
                          >
                            {testing.has(mb.id) ? 'テスト中…' : '接続テスト'}
                          </button>
                          <button
                            onClick={() => doSync(mb.id)}
                            disabled={syncing.has(mb.id)}
                            className="btn btn-secondary btn-sm max-md:min-h-10"
                          >
                            {syncing.has(mb.id) ? '同期中…' : '今すぐ同期'}
                          </button>
                          <button onClick={() => openMailboxModal(mb.id)} className="btn btn-secondary btn-sm text-xs max-md:min-h-10">設定</button>
                        </div>
                      </div>

                      {/* Sync timing */}
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-gray-500">
                        <span>最終成功: {fmt(ss?.last_success_at ?? null)}</span>
                        <span>最終開始: {fmt(ss?.last_sync_started_at ?? null)}</span>
                      </div>

                      {/* Error */}
                      {ss?.last_error && (
                        <div className="mt-2 px-3 py-2 bg-red-50 border border-red-100 rounded-sm text-xs text-red-600 font-mono break-all">
                          {ss.last_error}
                        </div>
                      )}

                      {/* Personal: owner assignment */}
                      {mb.type === 'personal' && (
                        <div className="mt-3 flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
                          <span className="text-xs text-gray-600 shrink-0">担当ユーザー:</span>
                          <select
                            className="select text-sm w-full sm:max-w-xs"
                            value={mb.owner_user_id ?? ''}
                            onChange={e => changeOwner(mb.id, e.target.value)}
                          >
                            <option value="">未割り当て</option>
                            {users.map(u => (
                              <option key={u.id} value={u.id}>{u.name}（{u.email}）</option>
                            ))}
                          </select>
                        </div>
                      )}

                      {/* Team: permissions toggle */}
                      {mb.type === 'team' && (
                        <div className="mt-3">
                          <button
                            onClick={() => isPermsOpen ? setExpandedPerms(null) : openPerms(mb)}
                            className="inline-flex min-h-10 items-center gap-1 rounded-md px-1 text-xs font-medium text-blue-700 hover:text-blue-800 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500"
                          >
                            <svg className={`w-3.5 h-3.5 transition-transform ${isPermsOpen ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                            </svg>
                            アクセス権限を管理
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Permissions panel (team) */}
                    {isPermsOpen && mb.type === 'team' && (
                      <div className="border-t border-gray-100 bg-gray-50 px-4 py-3">
                        <p className="text-xs font-medium text-gray-500 mb-3">ユーザーごとのアクセス権限</p>
                        <div className="mb-3 overflow-hidden rounded-lg border border-gray-200 bg-white">
                          {/* Header */}
                          <div className="grid grid-cols-[minmax(0,1fr)_44px_44px_60px] border-b border-gray-200 bg-gray-50 text-[10px] font-medium tracking-wider text-gray-600 sm:grid-cols-[1fr_60px_60px_72px]">
                            <div className="px-3 py-2">ユーザー</div>
                            <div className="py-2 text-center">閲覧</div>
                            <div className="py-2 text-center">返信</div>
                            <div className="py-2 text-center">担当変更</div>
                          </div>
                          {/* Rows */}
                          {users.map((u, i) => (
                            <div
                              key={u.id}
                              className={`grid grid-cols-[minmax(0,1fr)_44px_44px_60px] items-center transition-colors hover:bg-blue-50/40 sm:grid-cols-[1fr_60px_60px_72px] ${i !== 0 ? 'border-t border-gray-100' : ''}`}
                            >
                              <div className="min-w-0 px-3 py-2">
                                <p className="truncate text-sm font-medium text-gray-800">{u.name}</p>
                                <p className="truncate text-[10px] text-gray-500">{u.email}</p>
                              </div>
                              {(['can_view', 'can_reply', 'can_assign'] as const).map(key => (
                                <div key={key} className="flex items-center justify-center py-2">
                                  <label className="flex h-10 w-full cursor-pointer items-center justify-center">
                                    <input
                                      type="checkbox"
                                      checked={!!permsEdit[u.id]?.[key]}
                                      onChange={e => setPermsEdit(prev => ({
                                        ...prev,
                                        [u.id]: { ...prev[u.id], [key]: e.target.checked }
                                      }))}
                                      className="h-4 w-4 cursor-pointer rounded-sm border-gray-300 text-blue-600 focus:ring-blue-500"
                                    />
                                  </label>
                                </div>
                              ))}
                            </div>
                          ))}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button onClick={() => savePerms(mb.id)} disabled={savingPerms} className="btn btn-primary btn-sm max-md:min-h-10">
                            {savingPerms ? '保存中…' : '権限を保存'}
                          </button>
                          <button onClick={() => setExpandedPerms(null)} className="btn btn-secondary btn-sm max-md:min-h-10">閉じる</button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* User Management */}
      {tab === 'users' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button onClick={() => { setShowUserForm(v => !v); setEditingId(null); }} className="btn btn-primary btn-sm max-md:min-h-10">
              {showUserForm ? 'キャンセル' : '+ ユーザー追加'}
            </button>
          </div>

          {/* New user form */}
          {showUserForm && (
            <div className="card p-5 border-blue-200 bg-blue-50/30">
              <h2 className="font-semibold text-gray-900 mb-4">新規ユーザー</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="label">名前</label>
                  <input className="input" value={newUser.name} onChange={e => setNewUser({ ...newUser, name: e.target.value })} placeholder="山田太郎" />
                </div>
                <div>
                  <label className="label">メールアドレス</label>
                  <input type="email" className="input" value={newUser.email} onChange={e => setNewUser({ ...newUser, email: e.target.value })} placeholder="taro@example.com" />
                </div>
                <div>
                  <label className="label">パスワード</label>
                  <input type="password" className="input" value={newUser.password} onChange={e => setNewUser({ ...newUser, password: e.target.value })} placeholder="8文字以上" />
                </div>
                <div>
                  <label className="label">権限</label>
                  <select className="select" value={newUser.role} onChange={e => setNewUser({ ...newUser, role: e.target.value })}>
                    <option value="user">一般ユーザー</option>
                    <option value="admin">管理者</option>
                  </select>
                </div>
                <div>
                  <label className="label">Mattermost ユーザーID</label>
                  <input className="input" value={newUser.mattermost_user_id} onChange={e => setNewUser({ ...newUser, mattermost_user_id: e.target.value })} placeholder="例: s6ftom3jypgcuq7him9knzfo1a" />
                </div>
                <FeatureSetFields idPrefix="new-user" value={newUser.features} onChange={features => setNewUser({ ...newUser, features })} />
              </div>
              <div className="flex gap-3 mt-4">
                <button onClick={createUser} className="btn btn-primary btn-sm max-md:min-h-10">作成</button>
                <button onClick={() => setShowUserForm(false)} className="btn btn-secondary btn-sm max-md:min-h-10">キャンセル</button>
              </div>
            </div>
          )}

          {/* Edit user form */}
          {editingId && (
            <div className="card p-5 border-amber-200 bg-amber-50/30">
              <h2 className="font-semibold text-gray-900 mb-4">ユーザー編集</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="label">名前</label>
                  <input className="input" value={editForm.name} onChange={e => setEditForm({ ...editForm, name: e.target.value })} />
                </div>
                <div>
                  <label className="label">メールアドレス</label>
                  <input type="email" className="input" value={editForm.email} onChange={e => setEditForm({ ...editForm, email: e.target.value })} />
                </div>
                <div>
                  <label className="label">新しいパスワード（変更する場合のみ）</label>
                  <input type="password" className="input" value={editForm.password} onChange={e => setEditForm({ ...editForm, password: e.target.value })} placeholder="8文字以上" />
                </div>
                <div>
                  <label className="label">権限</label>
                  <select className="select" value={editForm.role} onChange={e => setEditForm({ ...editForm, role: e.target.value })}>
                    <option value="user">一般ユーザー</option>
                    <option value="admin">管理者</option>
                  </select>
                </div>
                <div>
                  <label className="label">Mattermost ユーザーID</label>
                  <input className="input" value={editForm.mattermost_user_id} onChange={e => setEditForm({ ...editForm, mattermost_user_id: e.target.value })} placeholder="例: s6ftom3jypgcuq7him9knzfo1a" />
                </div>
                <FeatureSetFields idPrefix="edit-user" value={editForm.features} onChange={features => setEditForm({ ...editForm, features })} />
              </div>
              <div className="flex gap-3 mt-4">
                <button onClick={saveEdit} className="btn btn-primary btn-sm max-md:min-h-10">保存</button>
                <button onClick={() => setEditingId(null)} className="btn btn-secondary btn-sm max-md:min-h-10">キャンセル</button>
              </div>
            </div>
          )}

          {/* Users list: one compact row per person on a wide screen, a readable card row on a phone */}
          <div className="card overflow-hidden">
            <table className="block w-full text-sm md:table">
              <thead className="hidden md:table-header-group">
                <tr className="border-b border-gray-100 bg-gray-50">
                  <th className="px-4 py-3 text-left font-medium text-gray-500 whitespace-nowrap">名前</th>
                  <th className="px-4 py-3 text-left font-medium text-gray-500 whitespace-nowrap">メール</th>
                  <th className="px-4 py-3 text-left font-medium text-gray-500 whitespace-nowrap">権限</th>
                  <th className="hidden px-4 py-3 text-left font-medium text-gray-500 whitespace-nowrap md:table-cell">Mattermost ID</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="block divide-y divide-gray-100 md:table-row-group">
                {users.map(u => (
                  <tr
                    key={u.id}
                    className={`grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-0.5 px-4 py-3 transition-colors md:table-row md:px-0 md:py-0 md:hover:bg-gray-50 ${editingId === u.id ? 'bg-amber-50' : ''}`}
                  >
                    <td className="col-start-1 row-start-1 block min-w-0 break-words px-0 py-0 font-medium text-gray-900 md:table-cell md:px-4 md:py-3 md:whitespace-nowrap">{u.name}</td>
                    <td className="col-span-2 col-start-1 row-start-2 block min-w-0 break-words px-0 py-0 text-xs text-gray-500 md:table-cell md:px-4 md:py-3 md:text-sm">{u.email}</td>
                    <td className="col-start-2 row-start-1 block justify-self-start px-0 py-0 md:table-cell md:px-4 md:py-3">
                      <span className="inline-flex flex-wrap items-center gap-1">
                        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${
                          u.role === 'admin'
                            ? 'bg-purple-50 text-purple-700 ring-purple-200'
                            : 'bg-gray-100 text-gray-600 ring-gray-200'
                        }`}>
                          {u.role === 'admin' ? '管理者' : '一般'}
                        </span>
                        {u.feature_preset && u.feature_preset !== 'all' && isFeaturePreset(u.feature_preset) && (
                          <span className="inline-flex items-center rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-700 ring-1 ring-inset ring-sky-200">
                            {PRESET_LABEL[u.feature_preset]}
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="hidden px-4 py-3 text-xs text-gray-500 whitespace-nowrap md:table-cell">
                      {u.mattermost_user_id ? `@${u.mattermost_user_id}` : '—'}
                    </td>
                    <td className="col-start-3 row-span-2 row-start-1 block px-0 py-0 text-right md:table-cell md:px-4 md:py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => editingId === u.id ? setEditingId(null) : openEdit(u)}
                          aria-label={`${u.name}を編集`}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-blue-50 hover:text-blue-600 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 md:h-8 md:w-8"
                          title="編集"
                        >
                          <svg aria-hidden className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteUser(u)}
                          aria-label={`${u.name}を削除`}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-red-50 hover:text-red-600 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-red-500 md:h-8 md:w-8"
                          title="削除"
                        >
                          <svg aria-hidden className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Spam Management */}
      {tab === 'spam' && (
        <div className="space-y-6 max-w-3xl">
          {/* Sub-tabs */}
          <div className="flex gap-1 bg-gray-100 rounded-lg p-1 w-fit">
            {(['blocklist', 'whitelist'] as const).map(t => (
              <button
                key={t}
                onClick={() => { setSpamTab(t); setSpamPage(1); setSpamError(''); }}
                aria-pressed={spamTab === t}
                className={`min-h-10 rounded-md px-4 py-1.5 text-sm font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 sm:min-h-0 ${spamTab === t ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-600 hover:text-gray-900'}`}
              >
                {t === 'blocklist' ? 'ブロックリスト' : 'ホワイトリスト'}
              </button>
            ))}
          </div>

          <p className="text-sm text-gray-500 -mt-2">
            {spamTab === 'blocklist'
              ? 'このリストのアドレス・ドメインからのメールは自動で迷惑メール扱いになります。'
              : 'このリストのアドレス・ドメインは迷惑メール判定をスキップします。Spamhausに登録されていても無視されます。'}
          </p>

          {/* Add form */}
          <form onSubmit={handleSpamAdd} className="card p-4">
            <h3 className="text-sm font-semibold text-gray-700 mb-3">追加</h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_10rem_auto]">
              <input
                type="text"
                aria-label="ブロック・許可するアドレスまたはドメイン"
                value={spamNewAddress}
                onChange={e => setSpamNewAddress(e.target.value)}
                placeholder="メールアドレス or ドメイン（例: spam.com）"
                className="input text-sm max-md:min-h-10"
              />
              <input
                type="text"
                aria-label="メモ（任意）"
                value={spamNewNote}
                onChange={e => setSpamNewNote(e.target.value)}
                placeholder="メモ（任意）"
                className="input w-full text-sm max-md:min-h-10"
              />
              <button
                type="submit"
                disabled={spamAdding || !spamNewAddress.trim()}
                className="btn btn-primary whitespace-nowrap w-full sm:w-auto max-md:min-h-10"
              >
                {spamAdding ? '追加中…' : '追加'}
              </button>
            </div>
            {spamError && <p className="text-sm text-red-600 mt-2" role="alert">{spamError}</p>}
          </form>

          {/* List */}
          {(() => {
            const filtered = spamSenders.filter(s => s.type === spamTab); // the page read for the other list is not shown while this one loads
            return filtered.length === 0 ? (
              <p className="text-sm text-gray-500 text-center py-8">登録なし</p>
            ) : (
              <div className="card overflow-hidden">
                <p className="px-4 py-2 text-xs text-gray-500 sm:hidden">表は横にスワイプできます</p>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm min-w-[400px]">
                    <thead className="bg-gray-50 border-b border-gray-200">
                      <tr>
                        <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 whitespace-nowrap">アドレス / ドメイン</th>
                        <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 whitespace-nowrap">メモ</th>
                        <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 whitespace-nowrap">登録者</th>
                        <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 whitespace-nowrap">日時</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {filtered.map(item => (
                        <tr key={item.id} className="hover:bg-gray-50 transition-colors">
                          <td className="px-4 py-3 font-mono text-gray-900 text-xs whitespace-nowrap">{item.address}</td>
                          <td className="px-4 py-3 text-gray-500 text-xs whitespace-nowrap">{item.note || '—'}</td>
                          <td className="px-4 py-3 text-gray-500 text-xs whitespace-nowrap">{item.creator?.name ?? 'ML'}</td>
                          <td className="px-4 py-3 text-gray-500 text-xs whitespace-nowrap">{new Date(item.created_at).toLocaleDateString('ja-JP')}</td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <button
                              onClick={() => handleSpamDelete(item.id)}
                              className="inline-flex min-h-10 items-center rounded-lg px-2.5 text-xs text-red-600 transition-colors hover:bg-red-50 hover:text-red-700 sm:min-h-0"
                            >
                              削除
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 px-4 py-2.5 text-xs text-gray-500">
                  <span>全{spamTotal}件（{spamPage} / {spamPages} ページ）</span>
                  {spamPages > 1 && (
                    <nav className="flex flex-wrap items-center gap-1" aria-label="ページ">
                      <button className="btn btn-secondary btn-sm max-md:min-h-10" onClick={() => setSpamPage(spamPage - 1)} disabled={spamPage <= 1}>前へ</button>
                      {pageNumbers(spamPage, spamPages).map((p, i) => p === '…'
                        ? <span key={`gap${i}`} className="px-1 text-gray-500">…</span>
                        : <button key={p} onClick={() => setSpamPage(p)} aria-current={p === spamPage ? 'page' : undefined}
                            className={`min-w-8 rounded-md px-2 py-1.5 text-sm ${p === spamPage ? 'bg-gray-900 font-semibold text-white' : 'text-gray-600 hover:bg-gray-100'}`}>{p}</button>)}
                      <button className="btn btn-secondary btn-sm max-md:min-h-10" onClick={() => setSpamPage(spamPage + 1)} disabled={spamPage >= spamPages}>次へ</button>
                    </nav>
                  )}
                </div>
              </div>
            );
          })()}

          {/* ML Spam Classifier */}
          <div className="card p-5 mt-2 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-gray-700 mb-1">MLスパム分類器</h3>
            </div>
            {mlStats ? (
              <div className="text-xs text-gray-500 space-y-0.5">
                <p>最終学習: {new Date(mlStats.trained_at).toLocaleString('ja-JP')}</p>
                <p>学習サンプル: spam {mlStats.spam_count}件 / ham {mlStats.ham_count}件</p>
              </div>
            ) : (
              <p className="text-xs text-gray-500">未学習</p>
            )}

            {/* Step 1: Export */}
            <div className="border border-gray-100 rounded-lg p-3 space-y-1">
              <p className="text-xs font-medium text-gray-600">ステップ 1 — 学習データをエクスポート</p>
              <button onClick={handleMlExport} className="btn btn-sm btn-secondary max-md:min-h-10">
                training-data.json.gz をダウンロード
              </button>
            </div>

            {/* Step 2: Local training instruction */}
            <div className="border border-gray-100 rounded-lg p-3 space-y-1">
              <p className="text-xs font-medium text-gray-600">ステップ 2 — ローカルPCで学習</p>
              <pre className="text-xs bg-gray-50 rounded-sm px-3 py-2 text-gray-700 overflow-x-auto">python3 scripts/train-spam-model.py training-data.json.gz</pre>
              <p className="text-xs text-gray-500">→ model.json が生成されます</p>
            </div>

            {/* Step 3: Upload */}
            <div className="border border-gray-100 rounded-lg p-3 space-y-2">
              <p className="text-xs font-medium text-gray-600">ステップ 3 — model.json をアップロード</p>
              <input
                type="file"
                accept=".json"
                onChange={e => setMlFile(e.target.files?.[0] ?? null)}
                className="text-xs text-gray-600 file:mr-2 file:text-xs file:px-3 file:py-1.5 file:rounded-lg file:border file:border-gray-300 file:bg-white file:text-gray-700 file:cursor-pointer hover:file:bg-gray-50"
              />
              <div>
                <button
                  onClick={handleMlUpload}
                  disabled={mlUploading || !mlFile}
                  className="btn btn-primary btn-sm max-md:min-h-10"
                >
                  {mlUploading ? 'アップロード中…' : 'アップロード'}
                </button>
              </div>
            </div>

            {mlMsg && (
              <p className={`text-xs ${mlMsg.type === 'success' ? 'text-green-600' : 'text-red-600'}`}>{mlMsg.text}</p>
            )}
          </div>
        </div>
      )}

      {/* Login Logs Tab */}
      {/* Mailbox Settings Modal */}
      {showMbModal && (
        <div className="fixed inset-0 z-70 flex items-end sm:items-center justify-center sm:p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowMbModal(false)} />
          <div ref={mbDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="mb-modal-title" className="relative bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto overscroll-contain focus:outline-hidden">
            <div className="sticky top-0 z-10 bg-white border-b border-gray-100 rounded-t-2xl">
              <div aria-hidden className="mx-auto mt-2 h-1 w-10 rounded-full bg-gray-300 sm:hidden" />
              <div className="px-4 sm:px-6 py-3 sm:py-4 flex items-center justify-between">
                <h2 id="mb-modal-title" className="font-semibold text-gray-900">
                  {mbModalId ? 'メールアカウントを編集' : '新規メールアカウント'}
                </h2>
                <button type="button" onClick={() => setShowMbModal(false)} aria-label="閉じる" className="-mr-2 inline-flex h-10 w-10 items-center justify-center rounded-lg text-gray-500 hover:text-gray-700 hover:bg-gray-100 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500">
                  <svg aria-hidden className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>
            <div className="p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] sm:p-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="label">種別</label>
                  <select value={mbForm.type} onChange={e => setMbForm(f => ({ ...f, type: e.target.value }))} className="select">
                    <option value="personal">個人メール</option>
                    <option value="team">チームメール</option>
                  </select>
                </div>
                <div>
                  <label className="label">ワークスペース用表示名</label>
                  <input type="text" className="input" value={mbForm.display_name} onChange={e => setMbForm(f => ({ ...f, display_name: e.target.value }))} placeholder="営業チームメール" />
                </div>
                <div>
                  <label className="label">
                    表示名（送信者名）
                    <span className="text-xs text-gray-500 ml-1">（メール送信時のFromに使用）</span>
                  </label>
                  <input type="text" className="input" value={mbForm.sender_name} onChange={e => setMbForm(f => ({ ...f, sender_name: e.target.value }))} placeholder={mbForm.display_name || '山田太郎'} />
                </div>
                <div>
                  <label className="label">メールアドレス（IMAP/SMTPユーザー名）</label>
                  <input type="email" className="input" value={mbForm.email_address} onChange={e => setMbForm(f => ({ ...f, email_address: e.target.value, username: e.target.value }))} placeholder="sales@chart-inc.com" disabled={!!mbModalId} />
                </div>
                <div>
                  <label className="label">
                    パスワード{mbModalId && <span className="text-xs text-gray-500 ml-1">（変更する場合のみ入力）</span>}
                  </label>
                  <input type="password" className="input" value={mbForm.password} onChange={e => setMbForm(f => ({ ...f, password: e.target.value }))} placeholder={mbModalId ? '変更しない場合は空欄' : ''} />
                </div>
                {mbForm.type === 'team' && (
                  <div className="md:col-span-2">
                    <label className="label">
                      Mattermost チャンネルID
                      <span className="text-xs text-gray-500 ml-1">（議論機能で使用）</span>
                    </label>
                    <input type="text" className="input font-mono text-sm" value={mbForm.mattermost_channel_id} onChange={e => setMbForm(f => ({ ...f, mattermost_channel_id: e.target.value }))} placeholder="例: s6ftom3jypgcuq7him9knzfo1a" />
                  </div>
                )}
                <div>
                  <label className="label">
                    受信同期モード
                    <span className="text-xs text-gray-500 ml-1">（IMAP IDLE対応サーバー推奨）</span>
                  </label>
                  <select value={mbForm.sync_mode} onChange={e => setMbForm(f => ({ ...f, sync_mode: e.target.value }))} className="select">
                    <option value="poll">ポーリング（定期確認）</option>
                    <option value="idle">IMAP IDLE（プッシュ通知）</option>
                  </select>
                  {mbForm.sync_mode === 'idle' && (
                    <p className="mt-1 text-xs text-blue-600">
                      サーバーから即時プッシュされます。IMAPサーバーがIDLEに対応している必要があります。
                    </p>
                  )}
                </div>
                <div className="md:col-span-2">
                  <p className="text-sm font-semibold text-gray-700 mb-2">IMAP（受信）設定</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="label">ホスト</label>
                      <input type="text" className="input" value={mbForm.imap_host} onChange={e => setMbForm(f => ({ ...f, imap_host: e.target.value }))} />
                    </div>
                    <div>
                      <label className="label">ポート</label>
                      <input type="number" className="input" value={mbForm.imap_port} onChange={e => setMbForm(f => ({ ...f, imap_port: Number(e.target.value) }))} />
                    </div>
                    <div className="flex items-end pb-2">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" checked={mbForm.imap_secure} onChange={e => setMbForm(f => ({ ...f, imap_secure: e.target.checked }))} className="h-4 w-4 rounded-sm border-gray-300 text-blue-600 focus:ring-blue-500" />
                        <span className="text-sm text-gray-700">SSL/TLS</span>
                      </label>
                    </div>
                  </div>
                </div>
                <div className="md:col-span-2">
                  <p className="text-sm font-semibold text-gray-700 mb-2">SMTP（送信）設定</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="label">ホスト</label>
                      <input type="text" className="input" value={mbForm.smtp_host} onChange={e => setMbForm(f => ({ ...f, smtp_host: e.target.value }))} />
                    </div>
                    <div>
                      <label className="label">ポート</label>
                      <input type="number" className="input" value={mbForm.smtp_port} onChange={e => setMbForm(f => ({ ...f, smtp_port: Number(e.target.value) }))} />
                    </div>
                    <div className="flex items-end pb-2">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" checked={mbForm.smtp_secure} onChange={e => setMbForm(f => ({ ...f, smtp_secure: e.target.checked }))} className="h-4 w-4 rounded-sm border-gray-300 text-blue-600 focus:ring-blue-500" />
                        <span className="text-sm text-gray-700">SSL/TLS</span>
                      </label>
                    </div>
                  </div>
                </div>
              </div>
              <div className="sticky bottom-0 z-10 -mx-4 -mb-4 mt-6 flex items-center justify-between gap-3 border-t border-gray-100 bg-white px-4 py-3 sm:-mx-6 sm:-mb-6 sm:px-6 sm:py-4">
                <div>
                  {mbModalId && (
                    <button
                      onClick={() => { const mb = mailboxes.find(m => m.id === mbModalId); if (mb) deleteMailboxModal(mb); }}
                      className="btn btn-sm border border-red-200 text-red-600 hover:bg-red-50 max-md:min-h-10"
                    >
                      削除
                    </button>
                  )}
                </div>
                <div className="flex gap-2 sm:gap-3">
                  <button onClick={() => setShowMbModal(false)} className="btn btn-secondary btn-sm max-md:min-h-10">キャンセル</button>
                  <button onClick={saveMailboxModal} disabled={mbSaving} className="btn btn-primary btn-sm max-md:min-h-10">
                    {mbSaving ? '保存中…' : mbModalId ? '変更を保存' : '作成する'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AdminSettings({ tab }: { tab: AdminTab }) {
  return (
    <Suspense fallback={<div className="flex items-center justify-center min-h-[200px] text-gray-500">読み込み中…</div>}>
      <AdminSettingsContent tab={tab} />
    </Suspense>
  );
}
