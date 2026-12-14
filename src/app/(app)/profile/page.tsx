'use client';
import SecuritySection from '@/components/security/SecuritySection';
import TwoFactorSection from '@/components/security/TwoFactorSection';
import { useEffect, useState, useCallback } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import FoldCard from '@/components/mobile/FoldCard';
import { canRegisterPasskey, needsPasskeyCleanup } from '@/lib/passkey-policy';
import PersonalInfoSection from '@/components/profile/PersonalInfoSection';
import BankAccountSection from '@/components/profile/BankAccountSection';
import HomeAddressSection from '@/components/profile/HomeAddressSection';
import YearEndSection from '@/components/profile/YearEndSection';
import PushSettingsSection from '@/components/profile/PushSettingsSection';
import ApiTokenSection from '@/components/profile/ApiTokenSection';

type Passkey = {
  id: string;
  name: string;
  device_type: string;
  backed_up: boolean;
  created_at: string;
  last_used_at: string | null;
};

// ── Password change section ──────────────────────────────────────────────────
function PasswordSection() {
  const [sending, setSending] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  async function requestReset() {
    setSending(true);
    setMsg(null);
    try {
      const res = await fetch('/api/profile/password-reset-request', { method: 'POST' });
      if (res.ok) {
        setMsg({ type: 'success', text: 'パスワード変更用のURLをMattermostのDMに送信しました。URLの有効期限は5分です。DMをご確認ください。' });
      } else {
        const d = await res.json().catch(() => ({}));
        const map: Record<string, string> = {
          no_mattermost: 'MattermostアカウントがリンクされていないためDMを送信できません。管理者にお問い合わせください。',
          mattermost_not_configured: 'Mattermostの連携設定が完了していません。管理者にお問い合わせください。',
          mattermost_error: 'Mattermostへの送信に失敗しました。設定を確認してください。',
          mattermost_dm_failed: 'MattermostへのDM作成に失敗しました。時間をおいてもう一度お試しください。',
          not_found: 'アカウントが見つかりませんでした。ログインし直してください。',
        };
        setMsg({ type: 'error', text: map[d.error] || 'エラーが発生しました' });
      }
    } catch {
      setMsg({ type: 'error', text: '通信エラーで送信できませんでした。接続を確認してもう一度お試しください。' });
    } finally {
      setSending(false);
    }
  }

  return (
    <FoldCard title="パスワード変更" label="パスワード変更" className="card rounded-2xl p-5" bodyClass="space-y-4">
      <div className="flex items-start gap-2.5 rounded-xl border border-gray-200 bg-gray-50/70 px-3.5 py-3">
        <svg aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>
        <p className="text-sm leading-relaxed text-gray-600">
          「パスワードを変更する」をクリックすると、MattermostのDMにパスワード変更用のURL（有効期限5分）が送信されます。
        </p>
      </div>
      {msg && (
        <div role="status" aria-live="polite" className={`rounded-lg px-4 py-3 text-sm ${msg.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-red-50 text-red-800 border border-red-200'}`}>
          {msg.text}
        </div>
      )}
      <div className="flex">
        <button onClick={requestReset} disabled={sending} className="btn btn-primary btn-sm">
          {sending ? '送信中…' : 'パスワードを変更する'}
        </button>
      </div>
    </FoldCard>
  );
}


// ── Mailbox section ──────────────────────────────────────────────────────────
function MailboxSection() {
  const [mailboxes, setMailboxes] = useState<{ id: string; display_name: string; type: string; email_address: string; sync_state?: { last_success_at: string | null } | null }[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState<Record<string, boolean>>({});
  const [testing, setTesting] = useState<Record<string, boolean>>({});
  const [results, setResults] = useState<Record<string, { type: 'success' | 'error'; text: string }>>({});
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch('/api/mailboxes?mine=1');
      if (!res.ok) throw new Error('failed');
      const d = await res.json();
      setMailboxes(d.items || []);
    } catch {
      setLoadError('メールアカウントを読み込めませんでした。時間をおいてもう一度お試しください。');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function doSync(id: string) {
    setSyncing(prev => ({ ...prev, [id]: true }));
    try {
      const res = await fetch(`/api/mailboxes/${id}/resync`, { method: 'POST' });
      setResults(prev => ({
        ...prev,
        [id]: res.ok ? { type: 'success', text: '同期完了' } : { type: 'error', text: '同期に失敗しました' }
      }));
    } catch {
      setResults(prev => ({ ...prev, [id]: { type: 'error', text: '通信エラーで同期できませんでした' } }));
    } finally {
      setSyncing(prev => ({ ...prev, [id]: false }));
      setTimeout(() => setResults(prev => { const next = { ...prev }; delete next[id]; return next; }), 3000);
    }
  }

  async function doTest(id: string) {
    setTesting(prev => ({ ...prev, [id]: true }));
    try {
      const res = await fetch(`/api/mailboxes/${id}/test`, { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      const ok = res.ok && d.imap?.ok && d.smtp?.ok;
      setResults(prev => ({
        ...prev,
        [id]: ok ? { type: 'success', text: '接続OK' } : { type: 'error', text: `接続エラー: ${d.imap?.error || d.smtp?.error || '失敗'}` }
      }));
    } catch {
      setResults(prev => ({ ...prev, [id]: { type: 'error', text: '通信エラーで接続テストできませんでした' } }));
    } finally {
      setTesting(prev => ({ ...prev, [id]: false }));
      setTimeout(() => setResults(prev => { const next = { ...prev }; delete next[id]; return next; }), 4000);
    }
  }

  return (
    <FoldCard title="メールアカウント" label="メールアカウント" className="card rounded-2xl p-5" bodyClass="space-y-4">
      <div>
        <p className="text-xs text-gray-500 mt-0.5">割り当てられているメールアカウントの同期・接続テストができます</p>
      </div>
      {loading ? (
        <p className="text-sm text-gray-400">読み込み中…</p>
      ) : loadError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <p>{loadError}</p>
          <button type="button" onClick={() => { setLoading(true); void load(); }} className="btn btn-secondary btn-sm mt-2">再読み込み</button>
        </div>
      ) : mailboxes.length === 0 ? (
        <p className="text-sm text-gray-400">アクセス可能なメールアカウントはありません</p>
      ) : (
        <div className="space-y-2">
          {mailboxes.map(mb => (
            <div key={mb.id} className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 border border-gray-100">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-gray-900 truncate">{mb.display_name}</p>
                <p className="text-xs text-gray-400 truncate">{mb.email_address}</p>
                {mb.sync_state?.last_success_at && (
                  <p className="text-xs text-gray-400">最終同期: {new Date(mb.sync_state.last_success_at).toLocaleString('ja-JP')}</p>
                )}
                {results[mb.id] && (
                  <p role="status" aria-live="polite" className={`text-xs mt-0.5 ${results[mb.id].type === 'success' ? 'text-emerald-600' : 'text-red-500'}`}>
                    {results[mb.id].text}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button onClick={() => doTest(mb.id)} disabled={testing[mb.id]} className="btn btn-secondary btn-sm">
                  {testing[mb.id] ? 'テスト中…' : '接続テスト'}
                </button>
                <button onClick={() => doSync(mb.id)} disabled={syncing[mb.id]} className="btn btn-primary btn-sm">
                  {syncing[mb.id] ? '同期中…' : '同期'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </FoldCard>
  );
}

// ── Passkey section ──────────────────────────────────────────────────────────
function PasskeySection() {
  const [passkeys, setPasskeys] = useState<Passkey[]>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [showNameInput, setShowNameInput] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [supported, setSupported] = useState<boolean | null>(null);

  useEffect(() => {
    setSupported(typeof window !== 'undefined' && !!window.PublicKeyCredential);
  }, []);

  const fetchPasskeys = useCallback(async () => {
    try {
      const res = await fetch('/api/passkeys');
      if (res.ok) {
        const d = await res.json();
        setPasskeys(d.passkeys || []);
      } else {
        setMsg({ type: 'error', text: 'パスキーの一覧を読み込めませんでした' });
      }
    } catch {
      setMsg({ type: 'error', text: 'パスキーの一覧を読み込めませんでした（通信エラー）' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchPasskeys(); }, [fetchPasskeys]);

  async function addPasskey() {
    setAdding(true);
    setMsg(null);
    try {
      const optRes = await fetch('/api/passkeys/register-options');
      if (!optRes.ok) throw new Error('オプションの取得に失敗しました');
      const options = await optRes.json();

      let attResp;
      try {
        attResp = await startRegistration({ optionsJSON: options });
      } catch (e: any) {
        if (e?.name === 'NotAllowedError') {
          setMsg({ type: 'error', text: 'パスキーの登録がキャンセルされました' });
          return;
        }
        throw e;
      }

      const verRes = await fetch('/api/passkeys/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...attResp, name: newName || 'パスキー' })
      });

      if (verRes.ok) {
        setMsg({ type: 'success', text: 'パスキーを登録しました' });
        setNewName('');
        setShowNameInput(false);
        await fetchPasskeys();
      } else {
        const d = await verRes.json().catch(() => ({}));
        throw new Error(d.message || d.error || '登録に失敗しました');
      }
    } catch (e: any) {
      setMsg({ type: 'error', text: e?.message || 'エラーが発生しました' });
    } finally {
      setAdding(false);
    }
  }

  async function removePasskey(id: string) {
    if (passkeys.length === 1 && !confirm('このパスキーを削除すると、パスワードでのログインに戻ります。よろしいですか？')) return;
    try {
      const res = await fetch(`/api/passkeys/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setPasskeys(prev => prev.filter(p => p.id !== id));
        setMsg({ type: 'success', text: 'パスキーを削除しました' });
      } else {
        setMsg({ type: 'error', text: 'パスキーを削除できませんでした' });
      }
    } catch {
      setMsg({ type: 'error', text: '通信エラーでパスキーを削除できませんでした' });
    }
  }

  if (supported === null) {
    return <FoldCard title="パスキー" label="パスキー" className="card rounded-2xl p-5" bodyClass="space-y-4"><p className="text-sm text-gray-400">読み込み中…</p></FoldCard>;
  }

  if (!supported) {
    return (
      <FoldCard title="パスキー" label="パスキー" className="card rounded-2xl p-5" bodyClass="space-y-4">
        <p className="text-sm text-gray-500">このブラウザはパスキーに対応していません。</p>
      </FoldCard>
    );
  }

  return (
    <FoldCard title="パスキー" label="パスキー" className="card rounded-2xl p-5" bodyClass="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-gray-500 mt-0.5">パスワード不要の生体認証・デバイス認証でログインできます。登録すると、パスワードではログインできなくなります（パスキーは1人1つまで）</p>
        </div>
        {!showNameInput && canRegisterPasskey(passkeys.length) && (
          <button onClick={() => setShowNameInput(true)} className="btn btn-secondary btn-sm shrink-0 gap-1 whitespace-nowrap">
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            追加
          </button>
        )}
      </div>

      {needsPasskeyCleanup(passkeys.length) && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900" role="alert">
          パスキーは1人1つまでになりました。いま{passkeys.length}つ登録されています。普段使うもの1つを残して、ほかは削除してください。
        </div>
      )}

      {msg && (
        <div role="status" aria-live="polite" className={`rounded-lg px-4 py-3 text-sm ${msg.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-red-50 text-red-800 border border-red-200'}`}>
          {msg.text}
        </div>
      )}

      {/* Add new passkey */}
      {showNameInput && (
        <div className="rounded-xl bg-blue-50 border border-blue-200 p-4 space-y-3">
          <p className="text-sm font-medium text-blue-900">新しいパスキーを登録</p>
          <div>
            <label className="label text-blue-800" htmlFor="passkey-new-name">パスキーの名前（任意）</label>
            <input
              id="passkey-new-name"
              type="text"
              className="input"
              placeholder="例: MacBook Touch ID、iPhone Face ID"
              value={newName}
              onChange={e => setNewName(e.target.value)}
              maxLength={50}
            />
          </div>
          <div className="flex gap-2">
            <button onClick={addPasskey} disabled={adding} className="btn btn-primary btn-sm">
              {adding ? '登録中…' : 'パスキーを登録する'}
            </button>
            <button onClick={() => { setShowNameInput(false); setNewName(''); }} className="btn btn-secondary btn-sm">
              キャンセル
            </button>
          </div>
        </div>
      )}

      {/* Passkey list */}
      {loading ? (
        <p className="text-sm text-gray-400">読み込み中…</p>
      ) : passkeys.length === 0 ? (
        <div className="text-center py-6 text-sm text-gray-400">
          <svg className="w-10 h-10 mx-auto mb-2 opacity-30" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
          </svg>
          パスキーはまだ登録されていません
        </div>
      ) : (
        <div className="space-y-2">
          {passkeys.map(pk => (
            <div key={pk.id} className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 border border-gray-100">
              <div className="shrink-0 w-9 h-9 rounded-full bg-white border border-gray-200 flex items-center justify-center">
                <svg className="w-5 h-5 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
                </svg>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-gray-900">{pk.name}</p>
                <p className="text-xs text-gray-500 mt-0.5">
                  登録: {new Date(pk.created_at).toLocaleDateString('ja-JP')}
                  {pk.last_used_at && ` · 最終使用: ${new Date(pk.last_used_at).toLocaleDateString('ja-JP')}`}
                  {pk.backed_up && <span className="ml-1 text-emerald-600">· クラウドバックアップ済み</span>}
                </p>
              </div>
              <button
                onClick={() => removePasskey(pk.id)}
                className="shrink-0 rounded-lg p-2 text-gray-400 transition-colors hover:bg-red-50 hover:text-red-600 focus:outline-hidden focus:ring-2 focus:ring-red-400"
                title="削除"
                aria-label={`${pk.name}を削除`}
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
              </button>
            </div>
          ))}
        </div>
      )}
    </FoldCard>
  );
}


const GroupTitle = ({ title, description }: { title: string; description: string }) => (
  <div className="flex items-start gap-2.5 px-1 pt-4">
    <span aria-hidden className="mt-1 h-4 w-1 shrink-0 rounded-full bg-blue-500" />
    <div>
      <h2 className="text-sm font-bold tracking-wide text-gray-700">{title}</h2>
      <p className="mt-0.5 text-xs text-gray-400">{description}</p>
    </div>
  </div>
);

const PROFILE_GROUPS = [
  { id: 'group-personal', label: '個人情報と口座' },
  { id: 'group-security', label: 'ログインとセキュリティ' },
  { id: 'group-notifications', label: '通知とアプリ' },
  { id: 'group-mail', label: 'メール' },
];

// ── Main page ────────────────────────────────────────────────────────────────
export default function ProfilePage() {
  const [signature, setSignature] = useState('');
  const [savedSignature, setSavedSignature] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch('/api/user/signature');
        if (!res.ok) throw new Error('failed');
        const d = await res.json();
        if (!alive) return;
        setName(d.name || '');
        setEmail(d.email || '');
        const sig = d.signature ?? `${d.name || ''}\n${d.email || ''}`;
        setSignature(sig);
        setSavedSignature(sig);
      } catch {
        if (alive) setMsg({ type: 'error', text: 'プロフィール情報の読み込みに失敗しました。ページを再読み込みしてください。' });
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, []);

  async function saveSig() {
    setSaving(true);
    try {
      const res = await fetch('/api/user/signature', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signature })
      });
      if (res.ok) {
        setSavedSignature(signature);
        setMsg({ type: 'success', text: '署名を保存しました' });
        setTimeout(() => setMsg(null), 3000);
      } else {
        setMsg({ type: 'error', text: '署名を保存できませんでした。もう一度お試しください' });
      }
    } catch {
      setMsg({ type: 'error', text: '通信エラーで署名を保存できませんでした' });
    } finally {
      setSaving(false);
    }
  }

  const isDirty = signature !== savedSignature;

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl space-y-4" aria-busy="true" aria-label="プロフィールを読み込み中">
        <div className="h-40 animate-pulse rounded-2xl border border-gray-200 bg-white" />
        <div className="flex gap-2"><div className="h-7 w-28 animate-pulse rounded-full bg-gray-200" /><div className="h-7 w-32 animate-pulse rounded-full bg-gray-200" /><div className="h-7 w-24 animate-pulse rounded-full bg-gray-200" /></div>
        <div className="h-56 animate-pulse rounded-2xl border border-gray-200 bg-white" />
        <div className="h-32 animate-pulse rounded-2xl border border-gray-200 bg-white" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {msg && (
        <div role="status" className={`fixed inset-x-4 top-4 z-50 rounded-xl px-4 py-3 text-sm font-medium shadow-lg sm:inset-x-auto sm:right-4 ${msg.type === 'success' ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'}`}>
          {msg.text}
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-xs">
        <div className="relative h-24 bg-gradient-to-r from-blue-600 via-blue-500 to-indigo-500">
          <div aria-hidden className="absolute -right-8 -top-10 h-32 w-32 rounded-full bg-white/10" />
          <div aria-hidden className="absolute right-20 top-6 h-16 w-16 rounded-full bg-white/10" />
        </div>
        <div className="px-5 pb-5">
          <div className="flex flex-wrap items-end gap-4">
            <div className="relative -mt-8 flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl border-4 border-white bg-blue-50 text-2xl font-bold text-blue-700 shadow-sm">
              <span aria-hidden>{(name || '?').slice(0, 1).toUpperCase()}</span>
              {email && <img src={`/api/user/avatar?u=${encodeURIComponent(email)}`} alt="" className="absolute inset-0 h-full w-full object-cover" onError={e => { e.currentTarget.style.display = 'none'; }} />}
            </div>
            <div className="min-w-0 flex-1 pb-1">
              <h1 className="text-xl font-bold text-gray-900">プロフィール設定</h1>
              <p className="mt-0.5 truncate text-sm text-gray-500">
                {name || 'アカウント'}{email ? ` ・ ${email}` : ''}
              </p>
            </div>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-gray-500">
            個人情報・セキュリティ・通知・メールの設定をまとめて管理できます。変更内容は各カードの操作で確定します。
          </p>
        </div>
      </div>

      <nav aria-label="プロフィールの項目" className="flex flex-wrap gap-2 px-0.5 pb-1">
        {PROFILE_GROUPS.map(g => (
          <a key={g.id} href={`#${g.id}`} className="inline-flex min-h-10 items-center whitespace-nowrap rounded-full border border-gray-200 bg-white px-3.5 py-2 text-xs font-medium text-gray-600 transition-colors hover:border-blue-300 hover:text-blue-700 focus:outline-hidden focus:ring-2 focus:ring-blue-500">
            {g.label}
          </a>
        ))}
      </nav>

      <section id="group-personal" className="scroll-mt-20 space-y-3">
        <GroupTitle title="個人情報と口座" description="会社に登録されている情報、住所、受取口座、年末調整" />
        <PersonalInfoSection />
        <HomeAddressSection />
        <BankAccountSection />
        <YearEndSection />
      </section>

      <section id="group-security" className="scroll-mt-20 space-y-3">
        <GroupTitle title="ログインとセキュリティ" description="パスワード・パスキー・2段階認証・端末・APIトークン" />
        <PasswordSection />
        <PasskeySection />
        <TwoFactorSection />
        <SecuritySection />
        <ApiTokenSection />
      </section>

      <section id="group-notifications" className="scroll-mt-20 space-y-3">
        <GroupTitle title="通知とアプリ" description="プッシュ通知とホーム画面へのインストール" />
        <PushSettingsSection />
      </section>

      <section id="group-mail" className="scroll-mt-20 space-y-3">
        <GroupTitle title="メール" description="割り当てられたメールアカウントと署名" />
        <MailboxSection />

        {/* Signature */}
        <FoldCard title="メール署名" label="メール署名" className="card rounded-2xl p-5" bodyClass="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs text-gray-500 mt-0.5">返信フォームを開いたとき、本文末尾に自動で挿入されます</p>
          </div>
          {isDirty && (
            <span className="text-xs text-amber-600 bg-amber-50 px-2 py-1 rounded-sm">未保存の変更</span>
          )}
        </div>
        <div>
          <label htmlFor="profile-signature" className="sr-only">メール署名</label>
          <textarea
            id="profile-signature"
            className="input resize-y font-mono text-sm"
            rows={5}
            value={signature}
            onChange={e => setSignature(e.target.value)}
            placeholder={`${name}\n${email}`}
          />
        </div>
        <div className="flex items-center justify-between">
          <p className="text-xs text-gray-400">プレーンテキスト形式</p>
          <div className="flex gap-2">
            <button onClick={() => setSignature(savedSignature)} disabled={!isDirty} className="btn btn-secondary btn-sm">リセット</button>
            <button onClick={saveSig} disabled={saving || !isDirty} className="btn btn-primary btn-sm">
              {saving ? '保存中…' : '署名を保存'}
            </button>
          </div>
        </div>
        {signature && (
          <div className="border border-gray-200 rounded-lg p-3 bg-gray-50">
            <p className="text-xs text-gray-400 mb-2">プレビュー</p>
            <div className="border-t border-gray-300 pt-2">
              <pre className="text-xs text-gray-600 font-sans whitespace-pre-wrap">{signature}</pre>
            </div>
          </div>
        )}
        </FoldCard>
      </section>
    </div>
  );
}
