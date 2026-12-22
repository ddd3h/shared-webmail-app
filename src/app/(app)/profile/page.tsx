'use client';
import SecuritySection from '@/components/security/SecuritySection';
import TwoFactorSection from '@/components/security/TwoFactorSection';
import { useEffect, useState, useCallback, useRef } from 'react';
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
        <svg aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>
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
        <button onClick={requestReset} disabled={sending} className="btn btn-primary btn-sm max-md:min-h-10 max-md:h-10">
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
    <FoldCard title="メールアカウント" label="メールアカウント" defaultOpen className="card rounded-2xl p-5" bodyClass="space-y-4">
      <p className="mt-0.5 hidden text-xs text-gray-500 md:block">割り当てられているメールアカウントの同期・接続テストができます</p>
      {loading ? (
        <p className="text-sm text-gray-500">読み込み中…</p>
      ) : loadError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <p>{loadError}</p>
          <button type="button" onClick={() => { setLoading(true); void load(); }} className="btn btn-secondary btn-sm mt-2 max-md:min-h-10 max-md:h-10">再読み込み</button>
        </div>
      ) : mailboxes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-200 px-4 py-6 text-center text-sm text-gray-500">アクセス可能なメールアカウントはありません</div>
      ) : (
        <div className="space-y-2">
          {mailboxes.map(mb => (
            <div key={mb.id} className="flex flex-col gap-2.5 rounded-xl border border-gray-100 bg-gray-50 p-3 sm:flex-row sm:items-center sm:gap-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-gray-900">{mb.display_name}</p>
                <p className="break-all text-xs text-gray-500">{mb.email_address}</p>
                {mb.sync_state?.last_success_at && (
                  <p className="text-xs text-gray-500">最終同期: {new Date(mb.sync_state.last_success_at).toLocaleString('ja-JP')}</p>
                )}
                {results[mb.id] && (
                  <p role="status" aria-live="polite" className={`mt-0.5 text-xs ${results[mb.id].type === 'success' ? 'text-emerald-600' : 'text-red-500'}`}>
                    {results[mb.id].text}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2 sm:gap-1.5">
                <button onClick={() => doTest(mb.id)} disabled={testing[mb.id]} className="btn btn-secondary btn-sm flex-1 max-md:min-h-10 max-md:h-10 sm:flex-none">
                  {testing[mb.id] ? 'テスト中…' : '接続テスト'}
                </button>
                <button onClick={() => doSync(mb.id)} disabled={syncing[mb.id]} className="btn btn-primary btn-sm flex-1 max-md:min-h-10 max-md:h-10 sm:flex-none">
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
    return <FoldCard title="パスキー" label="パスキー" className="card rounded-2xl p-5" bodyClass="space-y-4"><p className="text-sm text-gray-500">読み込み中…</p></FoldCard>;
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
          <button onClick={() => setShowNameInput(true)} className="btn btn-secondary btn-sm shrink-0 gap-1 whitespace-nowrap max-md:min-h-10 max-md:h-10">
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
          <div className="flex flex-wrap gap-2">
            <button onClick={addPasskey} disabled={adding} className="btn btn-primary btn-sm max-md:min-h-10 max-md:h-10">
              {adding ? '登録中…' : 'パスキーを登録する'}
            </button>
            <button onClick={() => { setShowNameInput(false); setNewName(''); }} className="btn btn-secondary btn-sm max-md:min-h-10 max-md:h-10">
              キャンセル
            </button>
          </div>
        </div>
      )}

      {/* Passkey list */}
      {loading ? (
        <p className="text-sm text-gray-500">読み込み中…</p>
      ) : passkeys.length === 0 ? (
        <div className="text-center py-6 text-sm text-gray-500">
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
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-red-50 hover:text-red-600 focus:outline-hidden focus:ring-2 focus:ring-red-400 md:h-8 md:w-8"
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


type ProfileTab = 'basic' | 'money' | 'security' | 'tokens' | 'notify' | 'mail';

const Icon = ({ d }: { d: string }) => (
  <svg aria-hidden className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d={d} />
  </svg>
);

const PROFILE_TABS: { key: ProfileTab; label: string; short: string; description: string; icon: React.ReactNode }[] = [
  { key: 'basic', label: '基本情報', short: '基本', description: '個人情報・自宅', icon: <Icon d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /> },
  { key: 'money', label: '口座・年末調整', short: '口座', description: '受取口座・年末調整', icon: <Icon d="M3 10h18M5 6h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2zm2 8h4" /> },
  { key: 'security', label: 'セキュリティ', short: 'セキュリティ', description: 'パスワード・認証・端末', icon: <Icon d="M12 3l7 3v6c0 5-3.5 7.5-7 9-3.5-1.5-7-4-7-9V6l7-3zm0 6v4m0 0v4m0-4h4m-4 0H8" /> },
  { key: 'tokens', label: 'APIトークン', short: 'API', description: '外部連携・APIドキュメント', icon: <Icon d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" /> },
  { key: 'notify', label: '通知・アプリ', short: '通知', description: 'プッシュ通知・インストール', icon: <Icon d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6 6 0 10-12 0v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0a3 3 0 11-6 0m6 0H9" /> },
  { key: 'mail', label: 'メール', short: 'メール', description: 'メールアカウント・署名', icon: <Icon d="M3 8l9 6 9-6M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /> },
];

const HASH_TAB: Record<string, ProfileTab> = {
  '#bank': 'money', '#year-end': 'money', '#home': 'basic',
  '#notifications': 'notify', '#api-tokens': 'tokens', '#api-token': 'tokens', '#tokens': 'tokens',
  '#security': 'security', '#password': 'security', '#passkey': 'security', '#mfa': 'security',
  '#mailbox': 'mail', '#signature': 'mail',
  '#group-personal': 'basic', '#group-security': 'security', '#group-notifications': 'notify', '#group-mail': 'mail',
};

function tabFromLocation(): ProfileTab {
  const hash = window.location.hash;
  if (HASH_TAB[hash]) return HASH_TAB[hash];
  const q = new URLSearchParams(window.location.search).get('tab');
  if (q && PROFILE_TABS.some(t => t.key === q)) return q as ProfileTab;
  return 'basic';
}

// ── Main page ────────────────────────────────────────────────────────────────
export default function ProfilePage() {
  const [signature, setSignature] = useState('');
  const [savedSignature, setSavedSignature] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [tab, setTab] = useState<ProfileTab>('basic');
  const [visited, setVisited] = useState<ProfileTab[]>(['basic']);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const tabRefs = useRef<Partial<Record<ProfileTab, HTMLButtonElement | null>>>({});

  useEffect(() => {
    let alive = true;
    setLoadError(false);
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
        if (alive) setLoadError(true);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [reloadKey]);

  // tab from ?tab=... or legacy deep links (#bank, #home, #notifications, #year-end ...)
  useEffect(() => {
    const applyFromLocation = () => {
      const next = tabFromLocation();
      setTab(next);
      setVisited(cur => (cur.includes(next) ? cur : [...cur, next]));
    };
    applyFromLocation();
    window.addEventListener('hashchange', applyFromLocation);
    window.addEventListener('popstate', applyFromLocation);
    return () => {
      window.removeEventListener('hashchange', applyFromLocation);
      window.removeEventListener('popstate', applyFromLocation);
    };
  }, []);

  // after a deep link switches tab (and after loading), bring the target card into view
  useEffect(() => {
    if (loading) return;
    const raw = window.location.hash.slice(1);
    if (!raw) return;
    const id = decodeURIComponent(raw);
    const timer = requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(timer);
  }, [loading, tab]);

  function selectTab(next: ProfileTab) {
    setTab(next);
    setVisited(cur => (cur.includes(next) ? cur : [...cur, next]));
    const url = new URL(window.location.href);
    if (next === 'basic') url.searchParams.delete('tab'); else url.searchParams.set('tab', next);
    url.hash = '';
    window.history.replaceState(null, '', url.pathname + url.search);
  }

  function onTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (!['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    let nextIndex = index;
    if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = PROFILE_TABS.length - 1;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') nextIndex = (index + 1) % PROFILE_TABS.length;
    else nextIndex = (index - 1 + PROFILE_TABS.length) % PROFILE_TABS.length;
    const next = PROFILE_TABS[nextIndex].key;
    selectTab(next);
    requestAnimationFrame(() => tabRefs.current[next]?.focus());
  }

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
      <div className="mx-auto max-w-5xl space-y-4" aria-busy="true" aria-label="プロフィールを読み込み中">
        <div className="h-40 animate-pulse rounded-2xl border border-gray-200 bg-white" />
        <div className="grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-1"><div className="h-14 animate-pulse rounded-xl bg-gray-200" /><div className="h-14 animate-pulse rounded-xl bg-gray-200" /><div className="h-14 animate-pulse rounded-xl bg-gray-200" /></div>
          <div className="h-64 animate-pulse rounded-2xl border border-gray-200 bg-white" />
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="mx-auto max-w-5xl space-y-4">
        <h1 className="text-lg font-bold text-gray-900 sm:text-xl">プロフィール設定</h1>
        <div className="rounded-2xl border border-gray-200 bg-white px-4 py-10 text-center" role="alert">
          <p className="text-sm text-red-700">プロフィール情報を読み込めませんでした。時間をおいてもう一度お試しください。</p>
          <button type="button" onClick={() => { setLoading(true); setReloadKey(k => k + 1); }} className="btn btn-secondary btn-sm mt-3 max-md:min-h-10 max-md:h-10">再読み込み</button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {msg && (
        <div role="status" className={`fixed inset-x-4 top-4 z-50 rounded-xl px-4 py-3 text-sm font-medium shadow-lg sm:inset-x-auto sm:right-4 ${msg.type === 'success' ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'}`}>
          {msg.text}
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-xs">
        <div className="relative h-16 bg-gradient-to-r from-blue-600 via-blue-500 to-indigo-500 sm:h-24">
          <div aria-hidden className="absolute -right-8 -top-10 h-32 w-32 rounded-full bg-white/10" />
          <div aria-hidden className="absolute right-20 top-6 h-16 w-16 rounded-full bg-white/10" />
        </div>
        <div className="px-4 pb-4 sm:px-5 sm:pb-5">
          <div className="flex flex-wrap items-end gap-3 sm:gap-4">
            <div className="relative -mt-7 flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl border-4 border-white bg-blue-50 text-2xl font-bold text-blue-700 shadow-sm sm:-mt-8 sm:h-16 sm:w-16">
              <span aria-hidden>{(name || '?').slice(0, 1).toUpperCase()}</span>
              {email && <img src={`/api/user/avatar?u=${encodeURIComponent(email)}`} alt="" className="absolute inset-0 h-full w-full object-cover" onError={e => { e.currentTarget.style.display = 'none'; }} />}
            </div>
            <div className="min-w-0 flex-1 pb-1">
              <h1 className="text-lg font-bold text-gray-900 sm:text-xl">プロフィール設定</h1>
              <p className="mt-0.5 truncate text-sm text-gray-500">
                {name || 'アカウント'}{email ? ` ・ ${email}` : ''}
              </p>
            </div>
            <span className="mb-1 hidden rounded-full bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-600 sm:inline-flex">アカウント設定</span>
          </div>
          <p className="mt-2 hidden text-xs leading-relaxed text-gray-500 md:block">
            項目ごとに設定を分けています。変更内容は各カードの操作で確定します。
          </p>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)] lg:items-start">
        <div className="lg:sticky lg:top-20">
          <div role="tablist" aria-label="プロフィールの項目" className="grid grid-cols-2 gap-2 lg:grid-cols-1">
            {PROFILE_TABS.map((t, i) => {
              const active = tab === t.key;
              return (
                <button
                  key={t.key}
                  ref={el => { tabRefs.current[t.key] = el; }}
                  type="button"
                  role="tab"
                  id={`profile-tab-${t.key}`}
                  aria-selected={active}
                  aria-controls={`profile-panel-${t.key}`}
                  aria-label={t.label}
                  aria-describedby={`profile-tab-desc-${t.key}`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => selectTab(t.key)}
                  onKeyDown={e => onTabKeyDown(e, i)}
                  className={`flex min-h-12 items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 lg:gap-3 ${active ? 'border-blue-200 bg-blue-50 text-blue-900 shadow-xs' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:bg-gray-50'}`}
                >
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${active ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-500'}`}>{t.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium leading-tight">
                      <span className="lg:hidden">{t.short}</span>
                      <span className="hidden lg:inline">{t.label}</span>
                    </span>
                    <span id={`profile-tab-desc-${t.key}`} className="mt-0.5 hidden text-[11px] leading-tight text-gray-500 lg:block">{t.description}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-w-0">
          {PROFILE_TABS.map(t => (
            <section
              key={t.key}
              role="tabpanel"
              id={`profile-panel-${t.key}`}
              aria-labelledby={`profile-tab-${t.key}`}
              hidden={tab !== t.key}
              tabIndex={tab === t.key ? 0 : undefined}
              className={`${tab === t.key ? 'tab-fade' : ''} min-w-0 space-y-3 rounded-xl focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2`}
            >
              {visited.includes(t.key) && (
                <>
                  <div className="flex items-start gap-2.5 px-1">
                    <span aria-hidden className="mt-1 h-4 w-1 shrink-0 rounded-full bg-blue-500" />
                    <div>
                      <h2 className="text-sm font-bold tracking-wide text-gray-700">{t.label}</h2>
                      <p className="mt-0.5 text-xs text-gray-500">{t.description}</p>
                    </div>
                  </div>

                  {t.key === 'basic' && (
                    <>
                      <PersonalInfoSection />
                      <HomeAddressSection />
                    </>
                  )}

                  {t.key === 'money' && (
                    <>
                      <BankAccountSection />
                      <YearEndSection />
                    </>
                  )}

                  {t.key === 'security' && (
                    <>
                      <div className="pt-1 text-[11px] font-semibold tracking-wide text-gray-500">ログイン方法</div>
                      <PasswordSection />
                      <PasskeySection />
                      <TwoFactorSection />
                      <div className="pt-1 text-[11px] font-semibold tracking-wide text-gray-500">端末と履歴</div>
                      <SecuritySection />
                    </>
                  )}

                  {t.key === 'tokens' && <ApiTokenSection />}

                  {t.key === 'notify' && <PushSettingsSection />}

                  {t.key === 'mail' && (
                    <>
                      <MailboxSection />

              {/* Signature */}
              <FoldCard title="メール署名" label="メール署名" className="card rounded-2xl p-5" bodyClass="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs text-gray-500 mt-0.5">返信フォームを開いたとき、本文末尾に自動で挿入されます</p>
                  </div>
                  {isDirty && (
                    <span className="rounded-sm bg-amber-50 px-2 py-1 text-xs text-amber-600">未保存の変更</span>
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
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-gray-500">プレーンテキスト形式</p>
                  <div className="flex gap-2">
                    <button onClick={() => setSignature(savedSignature)} disabled={!isDirty} className="btn btn-secondary btn-sm max-md:min-h-10 max-md:h-10">リセット</button>
                    <button onClick={saveSig} disabled={saving || !isDirty} className="btn btn-primary btn-sm max-md:min-h-10 max-md:h-10">
                      {saving ? '保存中…' : '署名を保存'}
                    </button>
                  </div>
                </div>
                {signature && (
                  <div className="border border-gray-200 rounded-lg p-3 bg-gray-50">
                    <p className="text-xs text-gray-500 mb-2">プレビュー</p>
                    <div className="border-t border-gray-300 pt-2">
                      <pre className="text-xs text-gray-600 font-sans whitespace-pre-wrap">{signature}</pre>
                    </div>
                  </div>
                )}
              </FoldCard>
                    </>
                  )}
                </>
              )}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
