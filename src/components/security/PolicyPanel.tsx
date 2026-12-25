'use client';
import { useEffect, useState } from 'react';
import type { Policy } from './types';
import FoldCard from '@/components/mobile/FoldCard';

// アクセスの条件: どこから使えるか、セッションをどれだけ続けるか、端末の確認。
export default function PolicyPanel() {
  const [p, setP] = useState<Policy | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { fetch('/api/admin/security/policy').then(r => r.json()).then(setP).catch(() => {}); }, []);

  async function save() {
    if (!p) return;
    const res = await fetch('/api/admin/security/policy', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ allowed_cidrs: p.allowed_cidrs, trusted_cidrs: p.trusted_cidrs ?? '', allowed_countries: p.allowed_countries, session_max_days: Number(p.session_max_days), new_device_alert: p.new_device_alert, device_binding: p.device_binding, require_2fa: p.require_2fa, mfa_trust_days: Number(p.mfa_trust_days), block_bots: p.block_bots, block_agents: p.block_agents, remember_days: Number(p.remember_days), idle_minutes: Number(p.idle_minutes), reauth_minutes: Number(p.reauth_minutes ?? 15) }) });
    const e = await res.json().catch(() => ({}));
    setMsg(res.ok ? { ok: true, text: '保存しました' } : { ok: false, text: e.message ?? '保存できませんでした。入力を確認してください' });
  }

  if (!p) return <p className="text-sm text-ink-3">読み込み中…</p>;
  return (
    <FoldCard title="アクセスの条件" label="アクセスの条件" defaultOpen bodyClass="max-w-2xl space-y-4">
      <div><p className="text-xs text-ink-3 mt-0.5">いまあなたが使っているアドレス: <span className="font-mono text-ink-2">{p.your_ip}</span></p></div>
      <div>
        <label className="label">使えるネットワーク（1行に1つ。空なら制限なし）</label>
        <textarea className="input font-mono text-sm" rows={4} placeholder={'203.0.113.7  # 本社\n198.51.100.0/24  # 支社'} value={p.allowed_cidrs} onChange={e => setP({ ...p, allowed_cidrs: e.target.value })} data-testid="allowed-cidrs" />
        <p className="mt-1 text-xs text-ink-3">設定すると、それ以外のアドレスからはログインも利用もできません（APIトークンの道 /api/token/ には掛かりません。接続元はトークンごとに各自がプロフィールで決めます）。ご自身のアドレスが含まれていないと保存できません。</p>
      </div>
      <div>
        <label className="label">信頼するアドレス（ホワイトリスト。1行に1つ）</label>
        <textarea className="input font-mono text-sm" rows={3} placeholder={'203.0.113.7  # 本社\n198.51.100.0/24  # 支社'} value={p.trusted_cidrs ?? ''} onChange={e => setP({ ...p, trusted_cidrs: e.target.value })} data-testid="trusted-cidrs" />
        <p className="mt-1 text-xs text-ink-3">自社の回線など。ここにあるアドレスは自動ブロック（ロボット・スキャン・回数制限・スイーピング）されず、応答確認の対象にもならず、シャットアウトを発動させる回数にも数えません。ログイン・2段階認証・IPアドレスが変わったときの本人確認・回数制限・手動のブロックは、ほかと同じようにかかります。範囲は /16 まで（それより広い範囲は保存できません）。</p>
      </div>
      <div>
        <label className="label">ログインを許可する国（英語名をカンマ区切り。空なら制限なし）</label>
        <input className="input" placeholder="Japan" value={p.allowed_countries} onChange={e => setP({ ...p, allowed_countries: e.target.value })} />
      </div>
      <div className="rounded-lg bg-side p-3 space-y-2">
        <label className="flex items-start gap-2 text-sm font-medium text-ink"><input type="checkbox" className="mt-1" checked={p.require_2fa} onChange={e => setP({ ...p, require_2fa: e.target.checked })} />ログインは「パスキー」または「パスワード＋2段階認証」だけにする（推奨）</label>
        <p className="text-xs text-ink-3">オフにすると、パスワードだけでログインできてしまいます。2段階認証が未設定の人は、パスワードでのログイン時にその場で設定します。</p>
        <div className="max-w-xs"><label className="label">「このブラウザを信頼する」の日数（0=使わせない）</label><input className="input" type="number" min={0} max={90} value={p.mfa_trust_days} onChange={e => setP({ ...p, mfa_trust_days: Number(e.target.value) })} /></div>
      </div>
      <div className="rounded-lg bg-side p-3 space-y-2">
        <div className="max-w-xs"><label className="label">操作がないときに自動ログアウトするまでの分数（0=しない）</label><input className="input" type="number" min={0} max={1440} value={p.idle_minutes} onChange={e => setP({ ...p, idle_minutes: Number(e.target.value) })} /></div>
        <div className="max-w-xs"><label className="label">重要な操作の前に、パスワードの入れ直しを求める分数（0=求めない）</label><input className="input" type="number" min={0} max={240} value={p.reauth_minutes ?? 15} onChange={e => setP({ ...p, reauth_minutes: Number(e.target.value) })} data-testid="reauth-minutes" /></div>
        <p className="text-xs text-ink-3">ユーザーの追加・権限の変更、セキュリティ設定、メールボックスの権限、振込データ・給与の登録など、影響の大きい操作は、ログインやパスワードの入力から、この分数以内でないと実行できません（超えていると、その場でパスワードを聞きます。盗まれたセッションや、席を離れたままの画面では、実行できなくなります）。</p>
        <p className="text-xs text-ink-3">キーボード・タップ・マウス・スクロールがこの分数ないと、自動でログアウトします（1分前に「ログインを続ける」の確認が出ます）。画面を閉じたままでも、サーバー側でログインが切れます。「ログインを維持する」を選んだホーム画面のアプリ（PWA）は、端末の鍵だけで判断するため、この無操作の自動ログアウトの対象外です（接続元のアドレスが変わっても切れません）。</p>
      </div>
      <div className="rounded-lg bg-side p-3 space-y-2">
        <div className="max-w-xs"><label className="label">アプリ（PWA）のログインを維持する日数（0=使わせない）</label><input className="input" type="number" min={0} max={90} value={p.remember_days} onChange={e => setP({ ...p, remember_days: Number(e.target.value) })} /></div>
        <p className="text-xs text-ink-3">ホーム画面に追加したアプリは、最後に使ってからこの日数のあいだ、パスワードなしでログインし直せます（端末ごとの鍵で本人の端末か確認します）。この日数、一度も使わなければログアウトになります。</p>
      </div>
      <div className="rounded-lg bg-side p-3 space-y-1">
        <label className="flex items-start gap-2 text-sm font-medium text-ink"><input type="checkbox" className="mt-1" checked={p.block_bots} onChange={e => setP({ ...p, block_bots: e.target.checked })} />AI・クローラ・スクリプトなどのロボットからの接続を拒否する（推奨）</label>
        <p className="text-xs text-ink-3">ChatGPT・Claude・Google などのAIの収集ロボット、curl・Python・自動操作ブラウザなどを、自己申告（User-Agent）で見分けて断ります。なりすまされると防げないため、IP固定のセッションや2段階認証と併用します。監視ツールなどを通すときは、環境変数 BOT_ALLOW_UA に名前を書きます。</p>
      </div>
      <div className="rounded-lg bg-side p-3 space-y-1">
        <label className="flex items-start gap-2 text-sm font-medium text-ink"><input type="checkbox" className="mt-1" checked={p.block_agents} onChange={e => setP({ ...p, block_agents: e.target.checked })} />AIによるブラウザの操作を止める（推奨）</label>
        <p className="text-xs text-ink-3">Claude in Chrome・ChatGPT・Comet など、人の代わりにブラウザを動かすAIと、自動操作のツールが対象です。見つけると画面を閉じ、本人がAIを止めて、パスキーかパスワードで確認するまで使えません。接続元のアドレスはブロックしません。名乗らず、人とそっくりに動かすAIは見分けられないことがあります。本人が発行したAPIトークンでの利用は、対象外です。</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label className="label">セッションの最長日数（操作を続けていても、この日数でログアウト）</label><input className="input" type="number" min={1} max={90} value={p.session_max_days} onChange={e => setP({ ...p, session_max_days: Number(e.target.value) })} /></div>
        <div className="space-y-2 pt-5">
          <label className="flex items-start gap-2 text-sm text-ink-2"><input type="checkbox" className="mt-1" checked={p.new_device_alert} onChange={e => setP({ ...p, new_device_alert: e.target.checked })} />新しい端末からログインしたら本人にMattermostで知らせる</label>
          <label className="flex items-start gap-2 text-sm text-ink-2"><input type="checkbox" className="mt-1" checked={p.device_binding} onChange={e => setP({ ...p, device_binding: e.target.checked })} />Cookieを別の種類の端末で使われたら、セッションを終了する</label>
        </div>
      </div>
      {msg && <p className={`rounded-lg px-3 py-2 text-sm ${msg.ok ? 'bg-ok-soft text-ok' : 'bg-alert-soft text-alert'}`} role="status">{msg.text}</p>}
      <div className="flex justify-end"><button onClick={save} className="btn btn-primary px-5">保存</button></div>
    </FoldCard>
  );
}
