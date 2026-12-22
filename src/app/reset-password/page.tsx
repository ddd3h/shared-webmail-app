'use client';
import { useState, Suspense, useEffect, type ReactNode } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';

function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-linear-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-600 shadow-lg mb-4">
            <span className="text-white text-2xl font-bold">M</span>
          </div>
          <h1 className="text-2xl font-bold text-gray-900">共有メールワークスペース</h1>
          <p className="text-sm text-gray-500 mt-1">社内チームメール管理システム</p>
        </div>
        {children}
      </div>
    </div>
  );
}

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
      <div className="card p-8 shadow-xl" role="status">
        <p className="text-center text-sm text-gray-500">検証中…</p>
      </div>
    );
  }

  if (done) {
    return (
      <div className="card p-8 shadow-xl text-center tab-fade">
        <div className="w-12 h-12 rounded-full bg-emerald-100 flex items-center justify-center mx-auto mb-4">
          <svg aria-hidden className="w-6 h-6 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
        </div>
        <h2 className="text-lg font-semibold text-gray-900">パスワードを変更しました</h2>
        <p className="mt-1 text-sm text-gray-500">新しいパスワードでログインしてください。</p>
        <Link href="/login" className="btn btn-primary mt-6 w-full justify-center py-2.5">ログインページへ</Link>
      </div>
    );
  }

  return (
    <div className="card p-8 shadow-xl tab-fade">
      <div className="mb-6">
        <h2 className="text-lg font-semibold text-gray-900">パスワードをリセット</h2>
        <p className="mt-1 text-sm text-gray-500">新しいパスワードを入力してください。</p>
        <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs text-amber-800">
          <svg aria-hidden className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
          有効期限まで
          <span className="font-mono font-semibold tabular-nums text-amber-900">{timeLeft || '--:--'}</span>
        </div>
      </div>

      {error && (
        <div role="alert" className="mb-4 rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="new-password">新しいパスワード <span className="text-xs font-normal text-gray-600">（8文字以上）</span></label>
          <div className="relative">
            <input id="new-password" type={showPassword ? 'text' : 'password'} className="input min-h-10 pr-12" value={password} onChange={e => setPassword(e.target.value)} placeholder="8文字以上" required autoComplete="new-password" />
            <button
              type="button"
              onClick={() => setShowPassword(v => !v)}
              aria-label={showPassword ? '新しいパスワードを隠す' : '新しいパスワードを表示'}
              aria-pressed={showPassword}
              className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500"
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
              className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500"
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
          <button type="submit" disabled={loading} className="btn btn-primary w-full justify-center py-2.5">
            {loading ? '変更中…' : 'パスワードを変更する'}
          </button>
        </div>
      </form>
      <p className="mt-4 text-center">
        <Link href="/login" className="inline-flex min-h-10 items-center justify-center px-3 text-xs text-blue-600 hover:underline">ログインに戻る</Link>
      </p>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <AuthShell>
      <Suspense fallback={<div className="card p-8 shadow-xl" role="status"><p className="text-center text-sm text-gray-500">読み込み中…</p></div>}>
        <ResetForm />
      </Suspense>
    </AuthShell>
  );
}
