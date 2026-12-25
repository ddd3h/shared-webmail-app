'use client';
import { useEffect, useRef, useState } from 'react';
import { startAuthentication } from '@simplewebauthn/browser';
import { certainSign } from '@/lib/agent-signals';

// The session is held, because the address of the connection changed (see lib/address-confirm.ts) or because an AI agent operated the browser
// (lib/agent-hold.ts): the person proves who they are again, the way they log in (the passkey, or the password and the code), and goes on where they
// were. Used in the dialog of SessionGuard, on the cover of AgentGuard and on the /confirm-address page.
export type AddressResult = 'ok' | 'ended';

type Info = { needed: boolean; method: 'passkey' | 'password' | 'none'; code: boolean; agent?: boolean };

const inp = 'w-full min-h-11 rounded-lg border border-edge px-3 py-2 text-sm focus:outline-hidden focus:ring-2 focus:ring-mark';
const ERRORS: Record<string, string> = {
  wrong_password: 'パスワードが違います',
  invalid_code: '認証コードが違います（認証アプリの6桁の数字）。ログインで使ったばかりのコードは使えないので、次のコードに変わってから入れてください',
  passkey_failed: 'パスキーで確認できませんでした。このアカウントのパスキーを使ってください',
  challenge_expired: '時間がたちすぎました。もう一度お試しください',
  too_many_requests: '試行が多すぎます。しばらくしてからお試しください',
};

export default function AddressCheck({ onDone }: { onDone: (r: AddressResult) => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false); // the agent is still at work: the proof has to wait until it is stopped
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const onDone = (r: AddressResult) => doneRef.current(r);
    let alive = true;
    const ask = () => fetch('/api/auth/confirm-address', { cache: 'no-store' })
      .then(async res => {
        if (!alive) return;
        if (res.status === 401) { onDone('ended'); return; }
        const d = (await res.json()) as Info;
        if (!d.needed) { onDone('ok'); return; }
        setInfo(d);
      })
      .catch(() => { if (alive) setError('確認の準備ができませんでした。通信の状態を確かめて、ページを開き直してください'); });
    void ask();
    // proved in another tab in the meantime: this one goes on by itself when the person comes back to it
    const onShow = () => { if (document.visibilityState === 'visible') void ask(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { alive = false; document.removeEventListener('visibilitychange', onShow); };
  }, []);

  const agent = !!info?.agent;
  useEffect(() => {
    if (!agent) return;
    const look = () => setRunning(certainSign() !== null);
    look();
    const t = window.setInterval(look, 1000);
    return () => window.clearInterval(t);
  }, [agent]);

  async function send(body: Record<string, unknown>) {
    const res = await fetch('/api/auth/confirm-address', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok) { onDone('ok'); return; }
    if (res.status === 401) { onDone('ended'); return; }
    const d = await res.json().catch(() => ({}));
    setError(ERRORS[d.error] ?? '確認できませんでした');
  }

  async function withPasskey() {
    setBusy(true); setError('');
    try {
      const opt = await fetch('/api/auth/confirm-address/options', { method: 'POST' });
      if (opt.status === 401) { onDone('ended'); return; }
      if (!opt.ok) { const d = await opt.json().catch(() => ({})); setError(ERRORS[d.error] ?? '確認の準備ができませんでした'); return; }
      let answer;
      try { answer = await startAuthentication({ optionsJSON: await opt.json() }); }
      catch (e) { setError((e as { name?: string })?.name === 'NotAllowedError' ? 'パスキーでの確認がキャンセルされました' : 'パスキーで確認できませんでした'); return; }
      await send({ passkey: answer });
    } catch { setError('通信できませんでした。もう一度お試しください'); } finally { setBusy(false); }
  }

  async function withPassword(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try { await send({ password, ...(code ? { code } : {}) }); } catch { setError('通信できませんでした。もう一度お試しください'); } finally { setBusy(false); }
  }

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.assign('/login');
  }

  return (
    <div className="space-y-3">
      {agent ? (
        <>
          <p className="text-sm text-ink-2">AIや自動操作のツールが、このブラウザを動かしているのを見つけたため、画面を閉じました。AIを止めて、本人であることを確かめると、続きから使えます。</p>
          {running && <p role="status" className="rounded-lg bg-wait-soft px-3 py-2 text-sm text-wait">AIがまだ動いています。止めると、確認できるようになります。止めても変わらないときは、ページを開き直してください。</p>}
        </>
      ) : info && <p className="text-sm text-ink-2">インターネットの接続元（IPアドレス）が変わりました。安全のため、続ける前に本人であることを確かめます。確かめると、新しい接続元からもそのまま使えます。</p>}
      {!info && !error && <p role="status" aria-live="polite" className="text-sm text-ink-3">準備しています…</p>}
      {info?.method === 'passkey' && (
        <button type="button" onClick={withPasskey} disabled={busy || running} className="btn btn-primary min-h-11 w-full">
          {busy ? '確認しています…' : 'パスキーで確認する'}
        </button>
      )}
      {info?.method === 'password' && (
        <form onSubmit={withPassword} className="space-y-3">
          <input className={inp} type="password" autoComplete="current-password" autoFocus aria-label="パスワード" placeholder="パスワード" value={password} onChange={e => setPassword(e.target.value)} />
          {info.code && <input className={inp} inputMode="numeric" autoComplete="one-time-code" aria-label="認証コード" placeholder="認証コード（6桁）" value={code} onChange={e => setCode(e.target.value)} />}
          <button type="submit" disabled={busy || running || !password || (info.code && !code)} className="btn btn-primary min-h-11 w-full">
            {busy ? '確認しています…' : '確認する'}
          </button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-alert">{error}</p>}
      <p className="text-xs text-ink-3">
        {agent ? 'AIを使っていないのにこの画面が出たときも、確認すれば使えます。' : '心当たりがないときや、'}確認できないときは <button type="button" onClick={logout} className="underline hover:text-ink-2 rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark">ログアウト</button> して、ログインし直してください。
      </p>
    </div>
  );
}
