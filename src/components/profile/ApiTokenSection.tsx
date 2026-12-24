'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import FoldCard from '@/components/mobile/FoldCard';
import { API_TOKEN_SCOPES, API_TOKEN_SCOPE_LIST, type ApiTokenScope } from '@/lib/api-token-scopes';
import { featureForTokenScope, type FeatureId } from '@/lib/features';

type Item = {
  id: string; scopes: ApiTokenScope[]; name: string; prefix: string; allowed_ips: string[];
  created_at: string; last_used_at: string | null; expires_at: string; status: 'active' | 'expired' | 'revoked';
};
type Issued = { token: string; scopes: ApiTokenScope[] };

const ERRORS: Record<string, string> = {
  too_many_tokens: '有効なトークンは5本までです。使っていないものを取り消してください。',
  invalid_allowed_ips: '接続元の書き方が正しくありません（例: 203.0.113.5、203.0.113.0/24）。10件までです。',
  invalid_scopes: '許可するアクセスを1つ以上選んでください。',
  invalid_body: '名前を入れてください（50文字まで）。許可するアクセスも1つ以上選んでください。',
  reauth_required: 'アプリの自動ログインでは発行・変更できません。パスワードまたはパスキーでログインし直してから操作してください。',
  recent_login_required: 'パスワードの確認が必要です。確認できなかったため操作を完了できませんでした。',
  not_found: 'トークンが見つかりませんでした。一覧を読み込み直してください。',
  not_active: '失効・取り消し済みのトークンは変更できません。',
  feature_disabled: 'このアカウントでは「経費・出張」の機能が利用できない設定のため、発行・変更できません。システム管理者に確認してください。',
};
const day = (s: string) => new Date(s).toLocaleDateString('ja-JP');
const STATUS_LABEL: Record<Item['status'], string> = { active: '有効', expired: '失効', revoked: '取り消し済み' };
const STATUS_STYLE: Record<Item['status'], string> = {
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  expired: 'bg-amber-50 text-amber-700 border-amber-200',
  revoked: 'bg-gray-100 text-gray-500 border-gray-200',
};

function ScopePicker({ selected, onToggle, idPrefix, groupLabel = '許可するアクセス', disabled = false, isUnavailable }: {
  selected: ApiTokenScope[]; onToggle: (scope: ApiTokenScope) => void; idPrefix: string; groupLabel?: string; disabled?: boolean;
  /** このアカウントの機能セットで使えないスコープ（選べない）。 */
  isUnavailable?: (scope: ApiTokenScope) => boolean;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label={groupLabel}>
      {API_TOKEN_SCOPE_LIST.map(s => {
        const checked = selected.includes(s.scope);
        const blocked = !!isUnavailable?.(s.scope);
        const off = disabled || blocked;
        return (
          <label key={s.scope}
            className={`flex items-start gap-2.5 rounded-xl border p-3 transition-colors ${checked ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500' : 'border-gray-200 bg-white hover:border-gray-300'} ${off ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
              checked={checked}
              disabled={off}
              onChange={() => onToggle(s.scope)}
              aria-label={s.label}
              aria-describedby={`${idPrefix}-${s.scope}`}
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-gray-900">{s.label}{blocked && <span className="ml-1.5 text-[11px] font-normal text-gray-500">（このアカウントでは利用できません）</span>}</span>
              <span id={`${idPrefix}-${s.scope}`} className="block text-[11px] leading-relaxed text-gray-500">{s.description}</span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

export default function ApiTokenSection() {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scopes, setScopes] = useState<ApiTokenScope[]>([]);
  const [name, setName] = useState('');
  const [ips, setIps] = useState('');
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<Issued | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editScopes, setEditScopes] = useState<ApiTokenScope[]>([]);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // アカウントの機能セット（経費・出張が使えないなら、そのスコープは選べない）。読み込めるまでは全部選べる扱い。
  const [features, setFeatures] = useState<FeatureId[] | null>(null);
  useEffect(() => {
    fetch('/api/work/me').then(r => (r.ok ? r.json() : null)).then(d => {
      if (d && Array.isArray(d.features)) setFeatures(d.features);
    }).catch(() => {});
  }, []);
  const isUnavailable = (scope: ApiTokenScope) => {
    if (features === null) return false;
    const f = featureForTokenScope(scope);
    return !!f && !features.includes(f);
  };

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/profile/api-tokens');
      if (res.ok) { setItems((await res.json()).items ?? []); setLoadError(null); }
      else setLoadError('トークンの一覧を読み込めませんでした');
    } catch {
      setLoadError('トークンの一覧を読み込めませんでした（通信エラー）');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  function toggleScope(scope: ApiTokenScope) {
    setScopes(cur => (cur.includes(scope) ? cur.filter(s => s !== scope) : [...cur, scope]));
  }

  async function issue() {
    setError(null);
    if (!name.trim()) { setError('名前を入れてください（50文字まで）。'); return; }
    if (scopes.length === 0) { setError('許可するアクセスを1つ以上選んでください。'); return; }
    setBusy(true); setIssued(null); setCopied(false);
    try {
      const allowed_ips = ips.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
      const res = await fetch('/api/profile/api-tokens', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scopes, name: name.trim(), allowed_ips }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setError(ERRORS[d.error] ?? '発行できませんでした。時間をおいてもう一度お試しください'); return; }
      setIssued({ token: d.token, scopes: d.item.scopes });
      setName(''); setIps(''); setScopes([]);
      await load();
    } catch {
      setError('発行できませんでした（通信エラー）。接続を確認してもう一度お試しください');
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!issued) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(issued.token);
      } else {
        const ta = document.createElement('textarea');
        ta.value = issued.token; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        if (!ok) throw new Error('copy failed');
      }
      setCopied(true); setTimeout(() => setCopied(false), 2500);
    } catch {
      setError('クリップボードにコピーできませんでした。トークンを選択してコピーしてください。');
    }
  }

  async function revoke(id: string) {
    if (!confirm('このトークンを取り消しますか？ 取り消したトークンは、もう使えません。')) return;
    setError(null);
    try {
      const res = await fetch(`/api/profile/api-tokens/${id}`, { method: 'DELETE' });
      if (res.ok) await load();
      else setError('トークンを取り消せませんでした。時間をおいてもう一度お試しください');
    } catch {
      setError('トークンを取り消せませんでした（通信エラー）');
    }
  }

  function startEdit(t: Item) {
    // 機能セットで使えないスコープは外して編集を始める（そのままでは保存できないため）
    setEditingId(t.id); setEditScopes(t.scopes.filter(s => !isUnavailable(s))); setEditError(null); setNotice(null);
  }

  function cancelEdit() {
    if (editBusy) return;
    setEditingId(null); setEditError(null);
  }

  function toggleEditScope(scope: ApiTokenScope) {
    setEditScopes(cur => (cur.includes(scope) ? cur.filter(s => s !== scope) : [...cur, scope]));
  }

  async function saveEdit(t: Item) {
    setEditError(null);
    if (editScopes.length === 0) { setEditError('許可するアクセスを1つ以上選んでください。'); return; }
    setEditBusy(true);
    try {
      const res = await fetch(`/api/profile/api-tokens/${t.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scopes: editScopes }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setEditError(ERRORS[d.error] ?? '変更できませんでした。時間をおいてもう一度お試しください'); return; }
      setEditingId(null);
      setNotice(`「${t.name}」の許可するアクセスを変更しました`);
      await load();
    } catch {
      setEditError('変更できませんでした（通信エラー）。接続を確認してもう一度お試しください');
    } finally {
      setEditBusy(false);
    }
  }

  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const exampleScope = issued?.scopes[0] ?? scopes[0] ?? 'expenses';
  const activeCount = items.filter(t => t.status === 'active').length;

  return (
    <FoldCard
      title="APIトークン"
      label="APIトークン"
      defaultOpen
      className="card rounded-2xl p-5"
      bodyClass="space-y-4"
      action={
        <Link href="/profile/api-docs" aria-label="APIドキュメントを開く" title="APIドキュメント"
          className="flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-xs font-bold text-gray-500 transition-colors hover:border-blue-400 hover:text-blue-600 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 md:h-7 md:w-7">
          i
        </Link>
      }
    >
      <div className="rounded-xl border border-blue-100 bg-blue-50/60 px-4 py-3">
        <p className="text-xs leading-relaxed text-blue-900">
          AIエージェントやスクリプトから、本人として操作するための鍵です。発行時に <strong>許可するアクセス</strong> を選び、選んだAPIだけを呼べるようにします。発行後も「アクセスを変更」から変更できます。1週間使わないと自動で失効します。
        </p>
      </div>

      <div className="space-y-4 rounded-xl border border-gray-200 bg-gray-50/70 p-4">
        <div>
          <p className="label mb-1.5">許可するアクセス <span className="text-xs font-normal text-gray-500">（1つ以上）</span></p>
          <ScopePicker selected={scopes} onToggle={toggleScope} idPrefix="api-token-new" isUnavailable={isUnavailable} />
          <p className="mt-1.5 text-[11px] text-gray-500">複数選ぶと、1本のトークンで両方のAPIを利用できます。選ばなかったAPIにはアクセスできません。発行後も変更できます。</p>
          {API_TOKEN_SCOPE_LIST.some(s => isUnavailable(s.scope)) && (
            <p className="mt-1.5 text-[11px] text-gray-600">このアカウントでは「経費・出張」の機能が利用できない設定のため、経費・出張のAPIは選べません。</p>
          )}
        </div>
        <div>
          <label className="label" htmlFor="api-token-name">名前</label>
          <input id="api-token-name" className="input max-md:min-h-10" maxLength={50} placeholder="例: Claude の経費エージェント" value={name} onChange={e => setName(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="api-token-ips">接続元（任意）</label>
          <textarea id="api-token-ips" className="input font-mono text-sm" rows={2} placeholder={'203.0.113.5\n203.0.113.0/24'} value={ips} onChange={e => setIps(e.target.value)} />
          <p className="mt-1 text-xs text-gray-500">1行に1つ。空のままなら、どこからでも使えます。</p>
        </div>
        {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <button onClick={issue} disabled={busy || !name.trim() || scopes.length === 0} className="btn btn-primary btn-sm max-md:min-h-10 max-md:h-10">
            {busy ? '発行中…' : '発行する'}
          </button>
          <span className="text-[11px] text-gray-500">発行時にパスワードの確認を求めることがあります</span>
        </div>
      </div>

      {issued && (
        <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4" role="status">
          <p className="text-sm font-medium text-amber-900">トークンを発行しました。このページを離れると、二度と表示できません。</p>
          <p className="text-xs text-amber-800">許可したアクセス: {issued.scopes.map(s => API_TOKEN_SCOPES[s]?.label ?? s).join('、')}</p>
          <code data-testid="issued-token" className="block break-all rounded-lg border border-amber-200 bg-white px-2.5 py-2 text-xs">{issued.token}</code>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={copy} className="btn btn-secondary btn-sm max-md:min-h-10 max-md:h-10">{copied ? 'コピーしました' : 'コピー'}</button>
            <span role="status" aria-live="polite" className="text-[11px] text-amber-700">{copied ? 'クリップボードにコピーしました' : 'トークンは安全な場所に保管し、会話や文書に貼らないでください'}</span>
          </div>
          <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-gray-900 p-2.5 text-[11px] leading-relaxed text-gray-100">{`curl -H "Authorization: Bearer $TOKEN" ${origin}/api/token/${exampleScope}`}</pre>
        </div>
      )}

      <div className="flex items-center justify-between pt-1">
        <h3 className="text-sm font-semibold text-gray-900">発行済みのトークン</h3>
        {!loading && !loadError && <span className="text-xs text-gray-500">有効 {activeCount}本 / 5本</span>}
      </div>
      {notice && <p role="status" aria-live="polite" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{notice}</p>}
      {loading ? (
        <p className="text-sm text-gray-500">読み込み中…</p>
      ) : loadError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-3 text-sm text-red-700">
          <p>{loadError}</p>
          <button type="button" onClick={() => { setLoading(true); void load(); }} className="btn btn-secondary btn-sm mt-2 max-md:min-h-10 max-md:h-10">再読み込み</button>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-200 py-6 text-center">
          <p className="text-sm text-gray-500">発行したトークンはありません</p>
          <p className="mt-1 text-xs text-gray-500">上のフォームから、必要なアクセスだけを許可して発行できます。</p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {items.map(t => (
            <li key={t.id} className="rounded-xl border border-gray-200 bg-white p-3.5">
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-gray-900">{t.name}</p>
                  <p className="mt-0.5 font-mono text-xs text-gray-500">{t.prefix}…</p>
                </div>
                <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLE[t.status]}`}>{STATUS_LABEL[t.status]}</span>
              </div>
              {editingId === t.id ? (
                <div className="mt-2.5 space-y-3 rounded-xl border border-blue-200 bg-blue-50/50 p-3">
                  <p className="text-xs font-semibold text-blue-900">許可するアクセスを変更</p>
                  <ScopePicker
                    selected={editScopes}
                    onToggle={toggleEditScope}
                    idPrefix={`api-token-edit-${t.id}`}
                    groupLabel={`${t.name}の許可するアクセス`}
                    disabled={editBusy}
                    isUnavailable={isUnavailable}
                  />
                  <p className="text-[11px] text-gray-500">変更はすぐに反映されます。トークン本体と有効期限は変わりません。</p>
                  {editError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{editError}</p>}
                  <div className="flex flex-wrap justify-end gap-2">
                    <button type="button" onClick={cancelEdit} disabled={editBusy} className="btn btn-secondary btn-sm max-md:min-h-10 max-md:h-10">キャンセル</button>
                    <button type="button" onClick={() => saveEdit(t)} disabled={editBusy || editScopes.length === 0} className="btn btn-primary btn-sm max-md:min-h-10 max-md:h-10">
                      {editBusy ? '変更中…' : '変更を保存'}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {t.scopes.map(s => (
                      <span key={s} className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${isUnavailable(s) ? 'bg-gray-100 text-gray-500' : 'bg-blue-50 text-blue-700'}`}>{API_TOKEN_SCOPES[s]?.label ?? s}</span>
                    ))}
                  </div>
                  {t.status === 'active' && t.scopes.some(s => isUnavailable(s)) && (
                    <p className="mt-1.5 text-[11px] text-amber-700">このアカウントでは「経費・出張」の機能が利用できないため、このトークンからはそのAPIを呼べません。</p>
                  )}
                  <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-gray-500 sm:grid-cols-4">
                    <div><dt className="text-gray-500">作成日</dt><dd>{day(t.created_at)}</dd></div>
                    <div><dt className="text-gray-500">最終使用</dt><dd>{t.last_used_at ? day(t.last_used_at) : 'なし'}</dd></div>
                    <div><dt className="text-gray-500">有効期限</dt><dd>{day(t.expires_at)}</dd></div>
                    <div><dt className="text-gray-500">接続元</dt><dd className="break-all">{t.allowed_ips.length > 0 ? t.allowed_ips.join(', ') : 'どこからでも'}</dd></div>
                  </dl>
                  {t.status === 'active' && (
                    <div className="mt-2.5 flex flex-wrap justify-end gap-2 border-t border-gray-100 pt-2.5">
                      <button type="button" onClick={() => startEdit(t)} disabled={editingId !== null || editBusy} className="btn btn-secondary btn-sm max-md:min-h-10 max-md:h-10">アクセスを変更</button>
                      <button type="button" onClick={() => revoke(t.id)} disabled={editingId !== null || editBusy} className="btn btn-sm max-md:min-h-10 max-md:h-10 rounded-lg border border-red-200 bg-white px-3 py-1 text-xs text-red-600 hover:bg-red-50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-red-400 disabled:opacity-50">取り消す</button>
                    </div>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </FoldCard>
  );
}
