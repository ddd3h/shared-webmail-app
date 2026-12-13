'use client';
import { useCallback, useEffect, useState } from 'react';
import FoldCard from '@/components/mobile/FoldCard';
import {
  DATA_CATEGORIES,
  DATA_CATEGORY_LABEL,
  INCIDENT_TYPES,
  INCIDENT_TYPE_LABEL,
  type DataCategory,
  type IncidentType,
} from '@/lib/security-incident-types';

type Config = { configured: boolean; missing: string[]; to: string | null };
type Recent = {
  id: string; at: string; type: IncidentType; type_label: string; summary: string;
  actor: string | null; mail_sent: boolean | null; sessions_ended: number | null;
  api_tokens_revoked: number | null; remember_keys_cleared: number | null; lockdown: boolean | null;
  containment_errors: string[];
};
type Result = {
  ok: boolean; id: string | null;
  email: { sent: boolean; to: string | null; reason: string | null; error: string | null; missing: string[] };
  sessions_ended: number | null;
  api_tokens_revoked: number | null;
  remember_keys_cleared: number | null;
  lockdown: { engaged: boolean; alreadyOn: boolean } | null;
  containment_errors: string[];
};

const MISSING_LABEL: Record<string, string> = {
  NOTIFY_SMTP_HOST: 'SMTPホスト (NOTIFY_SMTP_HOST)',
  NOTIFY_SMTP_USER: 'SMTPユーザー名 (NOTIFY_SMTP_USER)',
  NOTIFY_SMTP_PASS: 'SMTPパスワード (NOTIFY_SMTP_PASS)',
  NOTIFY_ADMIN_EMAIL: '通知先メールアドレス (NOTIFY_ADMIN_EMAIL)',
  NOTIFY_DISABLED: '通知メールの無効化 (NOTIFY_DISABLED=1)',
};

const when = (iso: string) => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const missingText = (keys: string[]) => keys.map(k => MISSING_LABEL[k] ?? k).join('、');
const releaseCommand = 'cd ~/shared-webmail-app && node --env-file=.env scripts/lockdown.mjs release';

function ResultCard({ result }: { result: Result }) {
  const email = result.email;
  const saved = result.id !== null;
  return (
    <FoldCard title="報告結果" label="報告結果" defaultOpen bodyClass="space-y-3">
      <p className={`rounded-lg px-3 py-2 text-sm ${email.sent && saved ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`} role="status">
        {email.sent
          ? `${saved ? '' : '記録の保存に失敗しましたが、'}通知メールを送信しました${email.to ? `（${email.to}）` : ''}。`
          : saved
            ? '記録は保存しましたが、通知メールは送信できませんでした。'
            : '記録の保存に失敗し、通知メールも送信できませんでした。'}
        {!email.sent && email.missing.length > 0 && <><br />未設定: {missingText(email.missing)}</>}
      </p>
      {!email.sent && email.error && (
        <details className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          <summary className="cursor-pointer">SMTPのエラー内容</summary>
          <p className="mt-1 break-all font-mono">{email.error}</p>
        </details>
      )}
      {result.sessions_ended !== null && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          全端末をログアウトしました（セッション {result.sessions_ended}件
          {result.api_tokens_revoked !== null ? `、APIトークン ${result.api_tokens_revoked}件` : ''}
          {result.remember_keys_cleared !== null ? `、端末の自動ログイン ${result.remember_keys_cleared}件` : ''}
          ）。{result.lockdown?.engaged || result.lockdown?.alreadyOn ? 'シャットアウト解除後に' : ''}再ログインしてください。
          {!(result.lockdown?.engaged || result.lockdown?.alreadyOn) && <> <a href="/login" className="underline">ログイン画面へ</a></>}
        </p>
      )}
      {(result.lockdown?.engaged || result.lockdown?.alreadyOn) && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <p className="font-semibold">{result.lockdown.engaged ? 'シャットアウトしました（全接続停止）。' : 'シャットアウトはすでに発動中です。'}</p>
          <p className="mt-1">解除するには、サーバー上で次を実行してください。設定された時間（既定120分）で自動解除されます。</p>
          <code className="mt-1 block break-all rounded-sm bg-white px-2 py-1 text-xs">{releaseCommand}</code>
        </div>
      )}
      {result.containment_errors.length > 0 && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          封じ込めに失敗しました: {result.containment_errors.join('、')}。管理画面とサーバーの状態を確認してください。
        </p>
      )}
    </FoldCard>
  );
}

// インシデント: report a suspected breach, record it, notify the administrator, and optionally contain it.
export default function IncidentPanel() {
  const [config, setConfig] = useState<Config | null>(null);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [type, setType] = useState<IncidentType>('personal_data_leak');
  const [occurredAt, setOccurredAt] = useState('');
  const [summary, setSummary] = useState('');
  const [categories, setCategories] = useState<DataCategory[]>([]);
  const [affectedCount, setAffectedCount] = useState('');
  const [actions, setActions] = useState('');
  const [endAllSessions, setEndAllSessions] = useState(false);
  const [engageLockdown, setEngageLockdown] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  // After a logout/lockdown this browser can no longer send requests; disable the actions instead of
  // letting a later click fail with a generic 401/403.
  const mustRelogin = result !== null && result.sessions_ended !== null;
  const lockedOut = result?.lockdown?.engaged === true || result?.lockdown?.alreadyOn === true;

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/security/incident', { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message ?? '読み込みできませんでした');
      setConfig(d.config ?? { configured: false, missing: [], to: null });
      setRecent(Array.isArray(d.recent) ? d.recent : []);
      setLoadError('');
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : '読み込みできませんでした');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const toggleCategory = (c: DataCategory) => setCategories(prev => prev.includes(c) ? prev.filter(x => x !== c) : [...prev, c]);

  async function testMail() {
    if (testing || mustRelogin || lockedOut) return;
    setTesting(true);
    setMsg(null);
    setResult(null);
    try {
      const res = await fetch('/api/admin/security/incident/test', { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.sent) setMsg({ ok: true, text: `テストメールを送信しました${d.to ? `（${d.to}）` : ''}。` });
      else setMsg({ ok: false, text: d.missing?.length ? `未設定: ${missingText(d.missing)}` : (d.message ?? 'テストメールを送信できませんでした') });
    } catch {
      setMsg({ ok: false, text: 'テストメールを送信できませんでした' });
    } finally {
      setTesting(false);
    }
  }

  async function submit() {
    if (submitting || mustRelogin || lockedOut) return;
    if (summary.trim().length < 10) { setMsg({ ok: false, text: '概要は10文字以上で入力してください' }); return; }
    const warning = engageLockdown
      ? 'シャットアウトすると、あなた自身も含めて全員がログインできなくなります。解除はサーバー上で行う必要があります。本当に実行しますか？'
      : endAllSessions
        ? '全端末をログアウトします。あなた自身もログアウトされます。よろしいですか？'
        : 'インシデントを記録して、管理者へメール通知します。よろしいですか？';
    if (!confirm(warning)) return;

    setSubmitting(true);
    setMsg(null);
    setResult(null);
    try {
      const res = await fetch('/api/admin/security/incident', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type,
          ...(occurredAt ? { occurred_at: occurredAt } : {}),
          summary: summary.trim(),
          data_categories: categories,
          ...(affectedCount.trim() !== '' ? { affected_count: Number(affectedCount) } : {}),
          ...(actions.trim() ? { actions_taken: actions.trim() } : {}),
          end_all_sessions: endAllSessions,
          engage_lockdown: engageLockdown,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setMsg({ ok: false, text: d.message ?? 'インシデントを記録できませんでした' }); return; }
      setResult(d as Result);
      // After a logout/lockdown the session is over (or every request is refused); reloading would only show an error.
      if (!endAllSessions && !engageLockdown) await load();
    } catch {
      setMsg({ ok: false, text: '通信に失敗しました' });
    } finally {
      setSubmitting(false);
    }
  }

  if (loading && !config) return <p className="text-sm text-gray-400">読み込み中…</p>;
  if (loadError && !config) return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{loadError}</p>;

  return (
    <div className="space-y-5">
      {loadError && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{loadError}</p>}
      {config && !config.configured && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900" role="status">
          <p className="font-semibold">通知メールが未設定です</p>
          <p className="mt-1">
            インシデントの記録は保存されますが、メールは送信されません。
            {config.missing.length > 0 ? <> 未設定: {missingText(config.missing)}。</> : null}
            <code className="mx-1 rounded-sm bg-white px-1">.env</code>に設定して再起動するか、
            <a href="/admin/settings" className="underline">システム設定</a>から設定してください。
          </p>
        </div>
      )}
      {config?.configured && (
        <p className="text-xs text-gray-500">通知先: <span className="font-mono text-gray-700">{config.to ?? '—'}</span></p>
      )}

      <FoldCard title="インシデントを報告" label="インシデントを報告" defaultOpen bodyClass="space-y-4">
        <p className="text-xs text-gray-500">
          不正アクセスや個人情報の漏洩など、セキュリティ上の問題が起きた（または疑われる）ときに記録し、管理者へメール通知します。
          個人情報そのものやパスワード・APIキーは書かないでください。
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label text-xs" htmlFor="incident-type">種別</label>
            <select id="incident-type" className="input" value={type} onChange={e => setType(e.target.value as IncidentType)} data-testid="incident-type">
              {INCIDENT_TYPES.map(t => <option key={t} value={t}>{INCIDENT_TYPE_LABEL[t]}</option>)}
            </select>
          </div>
          <div>
            <label className="label text-xs" htmlFor="incident-occurred-at">発生日時（日本時間・任意。空なら「いま」として扱います）</label>
            <input id="incident-occurred-at" type="datetime-local" className="input" value={occurredAt} onChange={e => setOccurredAt(e.target.value)} />
          </div>
        </div>

        <div>
          <label className="label text-xs" htmlFor="incident-summary">概要（必須・10文字以上）</label>
          <textarea id="incident-summary" className="input min-h-[120px]" rows={5} value={summary} onChange={e => setSummary(e.target.value)} placeholder="例: 退職者のアカウントが不正に使われ、メールボックスが閲覧された可能性があります。ログイン履歴では海外IPからアクセスがありました。" data-testid="incident-summary" />
        </div>

        <div>
          <label className="label text-xs">漏洩した可能性のある情報</label>
          <div className="grid gap-2 sm:grid-cols-2">
            {DATA_CATEGORIES.map(c => (
              <label key={c} className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" checked={categories.includes(c)} onChange={() => toggleCategory(c)} />
                {DATA_CATEGORY_LABEL[c]}
              </label>
            ))}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label text-xs" htmlFor="incident-affected">影響を受けた可能性のある人数（任意）</label>
            <input id="incident-affected" type="number" min={0} className="input" value={affectedCount} onChange={e => setAffectedCount(e.target.value)} placeholder="例: 12" />
          </div>
          <div>
            <label className="label text-xs" htmlFor="incident-actions">現在の対応（任意）</label>
            <textarea id="incident-actions" className="input" rows={3} value={actions} onChange={e => setActions(e.target.value)} placeholder="例: 該当アカウントをロックし、全端末をログアウトしました。ログを保全しています。" />
          </div>
        </div>

        <div className="rounded-xl border border-red-200 bg-red-50/60 p-3 space-y-2">
          <p className="text-sm font-semibold text-red-800">任意の封じ込め</p>
          <label className="flex items-start gap-2 text-sm text-gray-800">
            <input type="checkbox" className="mt-1" checked={endAllSessions} onChange={e => setEndAllSessions(e.target.checked)} />
            <span>全端末をログアウトする<br /><span className="text-xs text-gray-500">セッションに加えて、APIトークンとアプリの自動ログイン（信頼済みブラウザ）も失効します。パスワード・パスキーは残るため、必要ならアカウントのロックや全リセットも行ってください。あなた自身もログアウトされます。</span></span>
          </label>
          <label className="flex items-start gap-2 text-sm text-gray-800">
            <input type="checkbox" className="mt-1" checked={engageLockdown} onChange={e => setEngageLockdown(e.target.checked)} />
            <span>シャットアウトする（全接続停止）<br /><span className="text-xs text-gray-500">あなた自身もログインできなくなります。設定された時間（既定120分）で自動解除。手動解除はサーバー上で <code>{releaseCommand}</code>。</span></span>
          </label>
        </div>

        {msg && <p className={`rounded-lg px-3 py-2 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`} role="status">{msg.text}</p>}

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" onClick={testMail} disabled={testing || mustRelogin || lockedOut} className="btn btn-secondary btn-sm">{testing ? '送信中…' : 'テストメールを送信'}</button>
          <button type="button" onClick={submit} disabled={submitting || mustRelogin || lockedOut} className="btn btn-danger btn-sm">{submitting ? '送信中…' : '記録して通知'}</button>
        </div>
      </FoldCard>

      {result && <ResultCard result={result} />}

      <FoldCard title="最近のインシデント報告" label="最近のインシデント報告" badge={`${recent.length}件`} bodyClass="space-y-2">
        {recent.length === 0 ? <p className="text-sm text-gray-400">まだありません</p> : (
          <ul className="divide-y divide-gray-100">
            {recent.map(r => (
              <li key={r.id} className="py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-sm bg-red-100 px-1.5 py-0.5 text-[11px] font-medium text-red-700">{r.type_label}</span>
                  <span className="text-xs text-gray-400">{when(r.at)}</span>
                  <span className={`ml-auto text-xs ${r.mail_sent === false ? 'text-red-600' : 'text-gray-400'}`}>
                    {r.mail_sent === true ? 'メール送信済み' : r.mail_sent === false ? 'メール未送信' : 'メール状態不明'}
                  </span>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-gray-800">{r.summary || '（概要なし）'}</p>
                <p className="mt-0.5 text-xs text-gray-400">
                  {r.actor ?? '—'}
                  {r.sessions_ended !== null
                    ? ` / 全端末ログアウト セッション${r.sessions_ended}件${r.api_tokens_revoked !== null ? `・APIトークン${r.api_tokens_revoked}件` : ''}${r.remember_keys_cleared !== null ? `・端末${r.remember_keys_cleared}件` : ''}`
                    : ''}
                  {r.lockdown ? ' / シャットアウト' : ''}
                </p>
                {r.containment_errors.length > 0 && <p className="mt-0.5 text-xs text-red-600">封じ込め失敗: {r.containment_errors.join('、')}</p>}
              </li>
            ))}
          </ul>
        )}
      </FoldCard>
    </div>
  );
}
