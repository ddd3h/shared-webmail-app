'use client';
import { useState, Suspense, useEffect, type ReactNode } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import OutsideShell from '@/components/OutsideShell';
import Icon from '@/components/ui/Icon';

function ResetForm() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const token = searchParams.get('token') || '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [validating, setValidating] = useState(true);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [timeLeft, setTimeLeft] = useState<string | null>(null);

  // Validate token on mount
  useEffect(() => {
    if (!token) {
      router.replace('/invalid-link?reason=invalid');
      return;
    }

    async function checkToken() {
      try {
        const res = await fetch(`/api/profile/password-reset-check?token=${token}`);
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          const reason = d.error === 'expired' ? 'expired' : d.error === 'used' ? 'used' : 'invalid';
          router.replace(`/invalid-link?reason=${reason}`);
        } else {
          setExpiresAt(d.expires_at);
          setValidating(false);
        }
      } catch (e) {
        setValidating(false);
      }
    }
    checkToken();
  }, [token, router]);

  // Timer effect
  useEffect(() => {
    if (!expiresAt || done) return;

    const timer = setInterval(() => {
      const now = new Date().getTime();
      const end = new Date(expiresAt).getTime();
      const diff = end - now;

      if (diff <= 0) {
        clearInterval(timer);
        setTimeLeft('0:00');
        router.replace('/invalid-link?reason=expired');
      } else {
        const mins = Math.floor(diff / 60000);
        const secs = Math.floor((diff % 60000) / 1000);
        setTimeLeft(`${mins}:${secs.toString().padStart(2, '0')}`);
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [expiresAt, done, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password !== confirm) { setError('パスワードが一致しません'); return; }
    if (password.length < 8) { setError('8文字以上で設定してください'); return; }
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/profile/password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword: password })
      });
      if (res.ok) {
        setDone(true);
      } else {
        const d = await res.json().catch(() => ({}));
        if (d.error === 'token_invalid') {
          router.replace('/invalid-link?reason=expired');
        } else {
          setError(d.error === 'password_too_short' ? 'パスワードは8文字以上で設定してください' : 'エラーが発生しました');
        }
      }
    } catch {
      setError('通信エラーで変更できませんでした。接続を確認してもう一度お試しください');
    } finally {
      setLoading(false);
    }
  }

  if (!token) return null;
  if (validating) {
    return (
      <div role="status">
        <p className="text-sm text-ink-3">検証中…</p>
      </div>
    );
  }

  if (done) {
    return (
      <div className="tab-fade">
        <Icon name="check" className="mb-3 h-7 w-7 text-ok" />
        <h2 className="text-xl font-bold text-ink">パスワードを変更しました</h2>
        <p className="mt-1 text-sm text-ink-2">新しいパスワードでログインしてください。</p>
        <Link href="/login" className="btn btn-primary mt-6 min-h-11 w-full">ログインページへ</Link>
      </div>
    );
  }

  return (
    <div className="tab-fade">
      <div className="mb-6">
        <h2 className="text-xl font-bold text-ink">パスワードをリセット</h2>
        <p className="mt-1 text-sm text-ink-2">新しいパスワードを入力してください。</p>
        <div className="mt-3 inline-flex items-center gap-1.5 text-[0.8125rem] text-wait">
          <Icon name="clock" className="h-4 w-4" />
          有効期限まで
          <span className="font-mono font-semibold tabular-nums text-wait">{timeLeft || '--:--'}</span>
        </div>
      </div>

      {error && (
        <div role="alert" className="mb-4 rounded-lg bg-alert-soft p-3 text-sm text-alert">
          {error}
        </div>
      )}

      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="new-password">新しいパスワード <span className="text-xs font-normal text-ink-2">（8文字以上）</span></label>
          <div className="relative">
            <input id="new-password" type={showPassword ? 'text' : 'password'} className="input min-h-10 pr-12" value={password} onChange={e => setPassword(e.target.value)} placeholder="8文字以上" required autoComplete="new-password" />
            <button
              type="button"
              onClick={() => setShowPassword(v => !v)}
              aria-label={showPassword ? '新しいパスワードを隠す' : '新しいパスワードを表示'}
              aria-pressed={showPassword}
              className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-ink-3 hover:bg-soft hover:text-ink-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark"
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                {showPassword && <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 4l16 16" />}
              </svg>
            </button>
          </div>
        </div>
        <div>
          <label className="label" htmlFor="confirm-password">新しいパスワード（確認）</label>
          <div className="relative">
            <input id="confirm-password" type={showConfirm ? 'text' : 'password'} className="input min-h-10 pr-12" value={confirm} onChange={e => setConfirm(e.target.value)} placeholder="もう一度入力" required autoComplete="new-password" />
            <button
              type="button"
              onClick={() => setShowConfirm(v => !v)}
              aria-label={showConfirm ? '確認用パスワードを隠す' : '確認用パスワードを表示'}
              aria-pressed={showConfirm}
              className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-ink-3 hover:bg-soft hover:text-ink-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark"
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                {showConfirm && <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 4l16 16" />}
              </svg>
            </button>
          </div>
        </div>
        <div className="pt-1">
          <button type="submit" disabled={loading} className="btn btn-primary min-h-11 w-full">
            {loading ? '変更中…' : 'パスワードを変更する'}
          </button>
        </div>
      </form>
      <p className="mt-4 text-center">
        <Link href="/login" className="inline-flex min-h-10 items-center justify-center px-3 text-[0.8125rem] text-mark hover:underline">ログインに戻る</Link>
      </p>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <OutsideShell nameIsHeading>
      <Suspense fallback={<div role="status"><p className="text-sm text-ink-3">読み込み中…</p></div>}>
        <ResetForm />
      </Suspense>
    </OutsideShell>
  );
}
