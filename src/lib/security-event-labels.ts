// Human labels for the security events shown on the admin screen and in alert emails.
// Kept free of server-only imports so both client components and server code can use it.

export const EVENT_LABEL: Record<string, string> = {
  login_sweep: '多数のアカウントを試行（スイーピング）', ip_blocked: 'アドレスを自動ブロック', sweep_detected: '大量アクセスを検知', bad_origin: '他サイトからの更新リクエストを拒否',
  new_device_login: '新しい端末からのログイン', login_country_blocked: '許可されていない国からのログイン', mfa_enabled: '2段階認証が有効になった', mfa_disabled: '2段階認証が解除された', mfa_reset: '管理者が2段階認証をリセット', mfa_recovery_used: '回復コードでログイン', mfa_locked: '認証コードの入力を何度も間違えた', policy_2fa_off: '「パスワード＋2段階認証」の必須設定がオフにされた', policy_2fa_on: '「パスワード＋2段階認証」が必須になった',
  device_login_refused: 'アプリの自動ログイン（端末の鍵）を拒否',
  bot_blocked: 'ロボット（AI・クローラ・スクリプト）の接続を拒否',
  agent_blocked: 'AIによるブラウザの操作を見つけ、画面を閉じた', agent_confirmed: 'AIの操作を止めたあと、本人確認できたので使えるようにした', agent_confirm_failed: 'AIの操作を止めたあとの本人確認に失敗', agent_session_ended: 'AIの操作を止めたあと本人確認できず、セッションを終了',
  ip_unknown: '接続元のIPアドレスが分からないアクセスを拒否',
  lockdown_engaged: 'シャットアウト（全接続停止）を発動', lockdown_active: 'シャットアウト中のアクセスを記録', lockdown_expired: 'シャットアウトを自動解除', reachability: '接続元の応答を確認',
  account_reset_all: '管理者がアカウントを全リセット（パスキー・2段階認証・パスワード）', password_login_refused: 'パスキー登録済みのアカウントへのパスワードログインを拒否',
  session_ip_mismatch: '別のIPアドレスからのセッション使用を検知し、セッションを終了',
  session_ip_changed: 'IPアドレスが変わったため、本人確認を求めた', session_ip_confirmed: 'IPアドレスが変わったあと、本人確認できたので使い続けられるようにした', session_ip_confirm_failed: 'IPアドレスが変わったあとの本人確認に失敗',
  trusted_ip_not_blocked: '信頼するアドレスのため、自動ブロックしなかった', trusted_ips_changed: '信頼するアドレス（ホワイトリスト）を変更',
  session_device_mismatch: 'Cookieの使い回しを疑い、セッションを終了',
  session_max_age: '期限切れのセッションを終了', session_locked_account: 'ロック中のアカウントのセッションを終了', user_locked: 'アカウントをロック', user_unlocked: 'アカウントのロックを解除',
  security_incident_declared: 'セキュリティインシデントを報告', security_incident_notified: 'インシデント通知メールを送信', security_incident_mail_failed: 'インシデント通知メールの送信に失敗',
  notification_settings_changed: '管理者通知の設定が変更された',
  sso_client_failures: '社内アプリ（SSO）の秘密鍵の間違いが続いた', sso_code_reused: '社内アプリ（SSO）のログイン用コードが2回使われた', sso_logout_undelivered: '社内アプリ（SSO）にログアウトを知らせられなかった',
  api_token_failures: 'APIトークンの認証失敗が続いた', reauth_failed: '再認証（本人確認）に失敗',
};

// What a stored login failure reason means, in words (limits have several variants that read the same to a person)
const REASONS: Record<string, string> = {
  wrong_password: 'パスワード違い', user_not_found: 'パスワード違い', account_locked: 'アカウントがロック中', country_not_allowed: '許可されていない国',
  ip_blocked: 'ブロック中のアドレス', wrong_2fa: '認証コードが違う', network_not_allowed: '許可されていないネットワーク', sweep_blocked: 'スイーピング（多数のアカウントを試行）',
};
export const reasonLabel = (reason: string | null) => (!reason ? '' : reason.startsWith('rate_limited') ? '試行回数の制限' : REASONS[reason] ?? reason);
