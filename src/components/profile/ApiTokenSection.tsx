'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import FoldCard from '@/components/mobile/FoldCard';
import { API_TOKEN_KINDS, API_TOKEN_KIND_LIST, type ApiTokenKind } from '@/lib/api-token-kinds';

type Item = {
  id: string; kind: ApiTokenKind; name: string; prefix: string; allowed_ips: string[];
  created_at: string; last_used_at: string | null; expires_at: string; status: 'active' | 'expired' | 'revoked';
};

const ERRORS: Record<string, string> = {
  too_many_tokens: 'この種類のトークンは5本までです。使っていないものを取り消してください。',
  invalid_allowed_ips: '接続元の書き方が正しくありません（例: 203.0.113.5、203.0.113.0/24）。10件までです。',
  invalid_body: '名前を入れてください（50文字まで）。',
};
const day = (s: string) => new Date(s).toLocaleDateString('ja-JP');

export default function ApiTokenSection() {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [kind, setKind] = useState<ApiTokenKind>(API_TOKEN_KIND_LIST[0].kind);
  const [name, setName] = useState('');
  const [ips, setIps] = useState('');
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/profile/api-tokens');
    if (res.ok) setItems((await res.json()).items ?? []);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function issue() {
    setBusy(true); setError(null); setIssued(null); setCopied(false);
    const allowed_ips = ips.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
    const res = await fetch('/api/profile/api-tokens', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, name: name.trim(), allowed_ips }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setError(ERRORS[d.error] ?? '発行できませんでした'); return; }
    setIssued(d.token); setName(''); setIps('');
    await load();
  }

  async function copy() {
    if (!issued) return;
    await navigator.clipboard.writeText(issued).catch(() => {});
    setCopied(true);
  }

  async function revoke(id: string) {
    if (!confirm('このトークンを取り消しますか？ 取り消したトークンは、もう使えません。')) return;
    const res = await fetch(`/api/profile/api-tokens/${id}`, { method: 'DELETE' });
    if (res.ok) await load();
  }

  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  return (
    <FoldCard title="APIトークン" className="card p-5" bodyClass="space-y-4" action={
      <Link href="/profile/api-docs" aria-label="APIドキュメントを開く" title="APIドキュメント"
        className="flex h-6 w-6 items-center justify-center rounded-full border border-gray-300 text-xs font-bold text-gray-500 hover:border-blue-400 hover:text-blue-600">
        i
      </Link>
    }>
      <p className="text-xs text-gray-500">
        AIエージェントやスクリプトから、決まった種類の操作だけを本人として行うための鍵です。種類ごとに専用のAPIしか呼べません。1週間使わないと、自動で失効します。
      </p>

      <div className="rounded-xl bg-gray-50 border border-gray-100 p-4 space-y-3">
        <div>
          <label className="label" htmlFor="api-token-kind">種類</label>
          <select id="api-token-kind" className="input" value={kind} onChange={e => setKind(e.target.value as ApiTokenKind)}>
            {API_TOKEN_KIND_LIST.map(k => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
          <p className="text-xs text-gray-400 mt-1">{API_TOKEN_KINDS[kind].description}</p>
        </div>
        <div>
          <label className="label" htmlFor="api-token-name">名前</label>
          <input id="api-token-name" className="input" maxLength={50} placeholder="例: Claude の経費エージェント" value={name} onChange={e => setName(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="api-token-ips">接続元（任意）</label>
          <textarea id="api-token-ips" className="input font-mono text-sm" rows={2} placeholder={'203.0.113.5\n203.0.113.0/24'} value={ips} onChange={e => setIps(e.target.value)} />
          <p className="text-xs text-gray-400 mt-1">1行に1つ。空のままなら、どこからでも使えます。</p>
        </div>
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        <button onClick={issue} disabled={busy || !name.trim()} className="btn btn-primary btn-sm">{busy ? '発行中…' : '発行する'}</button>
      </div>

      {issued && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-2" role="status">
          <p className="text-sm font-medium text-amber-900">トークンを発行しました。この画面を閉じると、二度と表示できません。</p>
          <code data-testid="issued-token" className="block break-all rounded-sm bg-white border border-amber-200 px-2 py-1 text-xs">{issued}</code>
          <div className="flex items-center gap-2">
            <button onClick={copy} className="btn btn-secondary btn-sm">{copied ? 'コピーしました' : 'コピー'}</button>
          </div>
          <pre className="text-xs text-gray-600 whitespace-pre-wrap break-all">{`curl -H "Authorization: Bearer ${issued.slice(0, 12)}…" ${origin}/api/token/${kind}`}</pre>
        </div>
      )}

      {loading ? (
        <p className="text-sm text-gray-400">読み込み中…</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-gray-400">発行したトークンはありません</p>
      ) : (
        <ul className="space-y-2">
          {items.map(t => (
            <li key={t.id} className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 border border-gray-100">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-gray-900 truncate">{t.name} <span className="text-xs text-gray-500">（{API_TOKEN_KINDS[t.kind]?.label ?? t.kind}）</span></p>
                <p className="text-xs text-gray-500 font-mono">{t.prefix}…</p>
                <p className="text-xs text-gray-500">
                  作成: {day(t.created_at)}
                  {` · 最終使用: ${t.last_used_at ? day(t.last_used_at) : 'なし'}`}
                  {t.status === 'active' && ` · ${day(t.expires_at)} まで使わないと失効`}
                  {t.allowed_ips.length > 0 && ` · 接続元: ${t.allowed_ips.join(', ')}`}
                </p>
              </div>
              {t.status === 'active' ? (
                <button onClick={() => revoke(t.id)} className="btn btn-secondary btn-sm shrink-0">取り消す</button>
              ) : (
                <span className="shrink-0 text-xs text-gray-500">{t.status === 'expired' ? '失効' : '取り消し済み'}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </FoldCard>
  );
}
