# 環境変数

> 最終更新: 2026-04-12  
> 参照元: `src/` 配下の全ファイルの `process.env.*` 参照箇所

---

## 概要

`.env.example` ファイルは確認されていない（**要追加**）。`CLAUDE.md` に記載の `.env` サンプルが設定ガイドの代替となっている。

全ての環境変数はサーバーサイド専用（Node.js runtime）。クライアントに公開される変数（`NEXT_PUBLIC_*`）は `NEXT_PUBLIC_APP_URL` のみ。

---

## 環境変数一覧

### 必須

| 変数名 | 必須 | 用途 | 使用ファイル | シークレット |
|---|---|---|---|---|
| `DATABASE_URL` | ✅ | PostgreSQL接続文字列 | `prisma/schema.prisma` | ✅ |
| `TRUSTED_PROXY_COUNT` | - | 手前のリバースプロキシの台数（既定 1）。`X-Forwarded-For` の右から何番目を接続元とみなすか。IPが取れないリクエストは拒否されるため、台数を誤るとログインできなくなる。詳細は [24_security.md](24_security.md) | `src/lib/client-ip.ts` | - |
| `SESSION_SECRET` | ✅ | iron-webcryptoのセッション暗号化鍵（32文字以上） | `src/lib/auth.ts` | ✅ |
| `ENCRYPTION_KEY_HEX` | ✅ | AES-256-GCM鍵（32バイト = 64桁の16進文字列） | `src/lib/crypto.ts` | ✅ |

### 任意（機能有効化に必要）

| 変数名 | 必須 | 用途 | 使用ファイル | シークレット |
|---|---|---|---|---|
| `VAPID_PUBLIC_KEY` | △ | Web Push VAPID公開鍵（管理画面でも生成可能） | `src/lib/push.ts` | いいえ |
| `VAPID_PRIVATE_KEY` | △ | Web Push VAPID秘密鍵（管理画面でも生成可能） | `src/lib/push.ts` | ✅ |
| `VAPID_SUBJECT` | △ | VAPID識別メールアドレス | `src/lib/push.ts` | いいえ |
| `MATTERMOST_BASE_URL` | △ | Mattermostサーバーベースurl（Bot連携用） | 未実装（stub） | いいえ |
| `MATTERMOST_BOT_TOKEN` | △ | Mattermost Bot APIトークン（Bot連携用） | 未実装（stub） | ✅ |
| `MATTERMOST_DEFAULT_CHANNEL_ID` | △ | Mattermost既定チャンネルID | 未実装（stub） | いいえ |
| `MATTERMOST_PREVIEW_ALLOWED_IPS` | △ | Mattermostのリンクプレビュー（OGP）を返してよい送信元IP（カンマ区切り、`/16`より狭いCIDR可）。空ならプレビュー無効。管理画面のMattermost設定からも変更できる | `src/app/share/mattermost/[token]/route.ts` | いいえ |
| `MATTERMOST_PREVIEW_TTL_DAYS` | - | プレビューURLの有効期限（日、既定30・1〜365） | `src/lib/mattermost-preview.ts` | いいえ |
| `MATTERMOST_PREVIEW_SECRET` | - | プレビューURLの署名鍵。未設定なら`SESSION_SECRET`から用途別に派生。変更すると既存のプレビューURLは無効 | `src/lib/mattermost-preview.ts` | ✅ |
| `NEXT_PUBLIC_APP_URL` | △ | アプリのベースURL（Push通知URLの生成等） | 要確認 | いいえ |
| `CRON_SECRET` | △ | `/api/cron/sync` の認証トークン | `src/app/api/cron/sync/route.ts` | ✅ |
| `NOTIFY_SMTP_HOST` | △ | 管理者通知メールのSMTPホスト。セキュリティインシデントの報告と重大イベントの自動アラートに使う。未設定なら通知メールを送らない | `src/lib/notify-mail.ts` | いいえ |
| `NOTIFY_SMTP_PORT` | - | 管理者通知メールのSMTPポート（既定 587） | `src/lib/notify-mail.ts` | いいえ |
| `NOTIFY_SMTP_SECURE` | - | `true` でSSL/TLS（ポート465など） | `src/lib/notify-mail.ts` | いいえ |
| `NOTIFY_SMTP_USER` | △ | 管理者通知メールのSMTPユーザー名 | `src/lib/notify-mail.ts` | いいえ |
| `NOTIFY_SMTP_PASS` | △ | 管理者通知メールのSMTPパスワード | `src/lib/notify-mail.ts` | ✅ |
| `NOTIFY_FROM_EMAIL` | - | 通知メールの送信元アドレス（未設定なら `NOTIFY_SMTP_USER`） | `src/lib/notify-mail.ts` | いいえ |
| `NOTIFY_ADMIN_EMAIL` | △ | 通知先の管理者アドレス。カンマ区切りで複数指定可。インシデント報告・重大イベントのアラートの宛先 | `src/lib/notify-mail.ts`, `src/lib/security-alert.ts`, `src/lib/security-incident.ts`, `src/lib/lockdown.ts`, `src/lib/reachability.ts` | いいえ |
| `NOTIFY_DISABLED` | - | `1` で通知メールを送らない（テスト・緊急停止用）。イベントの記録は続く | `src/lib/notify-mail.ts` | いいえ |
| `EMBEDDING_PROVIDER` / `EMBEDDING_API_URL` / `EMBEDDING_API_KEY` / `EMBEDDING_MODEL` / `EMBEDDING_DIMENSIONS` / `EMBEDDING_CACHE_DIR` / `EMBEDDING_LOCAL_ONLY` / `EMBEDDING_MIN_SCORE` | △ | 意味検索（Embedding）。`EMBEDDING_PROVIDER=local`（サーバー内のモデル）か `EMBEDDING_API_URL`（外部サービス）のどちらも無ければ機能ごと無効（詳しくは [30_semantic_search.md](30_semantic_search.md)） | `src/lib/embedding.ts`, `src/lib/semantic-search.ts` | いいえ |
| `BOT_BLOCK` / `BOT_ALLOW_UA` | △ | ロボット遮断と、AIによる操作の停止を、全体で止める（`off`）／例外にする User-Agent の一部。詳しくは [24_security.md](24_security.md) | `src/lib/bot-guard.ts` | いいえ |
| `SLOW_REQUEST_MS` | - | これ以上かかったリクエストを `[slow] GET /api/threads 200 1235ms` の形で1行ログに出す（既定 500、`0` で無効）。クエリ文字列は残さず、IDは `:id` にまとめる。遅い画面の特定用（`pm2 logs shared-webmail-app \| grep '\[slow\]'`） | `src/lib/slow-requests.ts` | いいえ |
| `BIG_RESPONSE_MB` | - | これ以上の大きさの応答を `[big] GET /api/threads/:id 200 34.7MB` の形で1行ログに出す（既定 3、`0` で無効）。あわせてサーバーのメモリ（`[mem] rss=… heap=… external=…`）を、50MB以上動いたとき・10分ごとに記録し、その間に多かったリクエストを添える。メモリ不足の原因調査用（`pm2 logs shared-webmail-app \| grep -E '\[big\]\|\[mem\]'`）。`SLOW_REQUEST_MS=0` のときは、これらもすべて止まる | `src/lib/slow-requests.ts` | いいえ |
| `PRISMA_LOG_QUERIES` | - | `1` で、実行したSQLをすべて標準出力に出す（画面ごとのSQL本数を数えるとき。普段は付けない。[32_admin_console.md](32_admin_console.md)） | `src/lib/db.ts` | いいえ |
| `ENCRYPTION_KEY_VERSION` | △ | 暗号鍵バージョン識別子（例: `"v1"`） | `src/lib/crypto.ts`（推定） | いいえ |
| `GOOGLE_CLIENT_ID` | △ | Google OAuth クライアントID（コンタクト同期用） | `src/app/api/contacts/google/auth/route.ts`, `sync/route.ts`, `callback/route.ts` | ✅ |
| `GOOGLE_MAPS_API_KEY` | △ | Google Maps（Routes API）のキー。Googleで距離を調べるときだけ必要（無料のOpenStreetMapでも調べられる）。管理画面から設定できる | `src/lib/route-distance.ts` | ✅ |
| `FREEE_AUTH_URL` / `FREEE_API_URL` | × | freee の認可・APIのアドレス（テスト用の差し替え。既定は `https://accounts.secure.freee.co.jp` / `https://api.freee.co.jp`）。freeeの接続情報は管理画面で設定（`33_freee.md`） | `src/lib/freee.ts` | ❌ |
| `GSI_URL` / `NOMINATIM_URL` / `OSRM_URL` | × | 無料の距離検索（国土地理院の住所検索・Nominatim・OSRM）のアドレスの差し替え（テスト用）。OSRM は管理画面（`OSRM_BASE_URL`）でも設定できる | `src/lib/route-distance.ts` | ❌ |
| `MAPS_API_URL` | × | Routes API の代わりに使うサービスのアドレス（テスト用。既定は `https://routes.googleapis.com`） | `src/lib/route-distance.ts` | ❌ |
| `GOOGLE_CLIENT_SECRET` | △ | Google OAuth クライアントシークレット（コンタクト同期用） | `src/app/api/contacts/google/sync/route.ts`, `callback/route.ts` | ✅ |
| `OPENROUTER_API_KEY` | △ | OpenRouter APIキー（AI返信アシスト用） | `src/app/api/ai/reply/route.ts` | ✅ |
| `OPENROUTER_MODEL` | △ | 使用LLMモデル（デフォルト: `anthropic/claude-3.5-haiku`） | `src/app/api/ai/reply/route.ts` | いいえ |

> **注意**: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` は環境変数に設定しなくても、管理画面（`/admin/settings`）から生成・保存できる。保存先は `app_settings` テーブル。

---

## 各変数の詳細

### `DATABASE_URL`

```env
DATABASE_URL="postgresql://user@localhost:5432/webmail_app?schema=public"
```

- PostgreSQL 接続文字列。Prisma の `datasource db { url = env("DATABASE_URL") }` で参照。
- 開発環境: ローカルPostgreSQL（デフォルトユーザー `ddd3h`）
- 本番環境: PostgreSQL 16以上が必要

---

### `SESSION_SECRET`

```env
SESSION_SECRET="ランダムな32文字以上の文字列"
```

- iron-webcrypto の sealed session に使用するパスワード。
- `src/lib/auth.ts` の先頭で `const secretRaw = process.env.SESSION_SECRET || 'dev-secret-at-least-32-chars-long!!'` として参照。
- **未設定時はデフォルト値が使用される（開発環境専用）。本番環境では必ず強力なランダム文字列を設定すること。**

---

### `ENCRYPTION_KEY_HEX`

```env
ENCRYPTION_KEY_HEX="0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20"
```

- AES-256-GCM の256ビット（32バイト）鍵を16進数64文字で表現。
- `src/lib/crypto.ts` で参照。IMAPパスワード・SMTPパスワード・Google OAuthトークンの暗号化に使用。
- **変更するとDB内の全暗号化データが復号不能になる。絶対に変更しないこと（鍵ローテーション手順は未実装）。**

生成コマンド例:
```bash
openssl rand -hex 32
```

---

### `ENCRYPTION_KEY_VERSION`

```env
ENCRYPTION_KEY_VERSION="v1"
```

- `mailbox_credentials.encryption_key_version` カラムに保存される鍵バージョン識別子。
- 将来的な鍵ローテーション対応用。現在は `"v1"` 固定で運用。

---

### `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`

```env
VAPID_PUBLIC_KEY="BxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxD_g"
VAPID_PRIVATE_KEY="xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
VAPID_SUBJECT="mailto:admin@example.com"
```

- Web Push通知に使用。設定しない場合は管理画面から生成・DBに保存する方式でも動作する。
- `src/lib/push.ts` の `ensureWebPushConfigured()` で `app_settings` テーブルから取得して設定。
- 環境変数が設定されている場合の読み込み箇所: **要確認**（`app_settings` テーブル優先か環境変数優先かは要確認）

---

### `CRON_SECRET`

```env
CRON_SECRET="your-strong-cron-secret"
```

- `GET /api/cron/sync` エンドポイントの認証に使用。
- 設定した場合: `Authorization: Bearer <CRON_SECRET>` ヘッダーが必要。
- 未設定の場合: 全リクエストを許可。**本番環境では必ず設定すること。**

Vercel Crons の場合は `vercel.json` で:
```json
{
  "crons": [{ "path": "/api/cron/sync", "schedule": "*/5 * * * *" }]
}
```

---

### `NOTIFY_SMTP_HOST` / `NOTIFY_SMTP_PORT` / `NOTIFY_SMTP_SECURE` / `NOTIFY_SMTP_USER` / `NOTIFY_SMTP_PASS` / `NOTIFY_FROM_EMAIL` / `NOTIFY_ADMIN_EMAIL` / `NOTIFY_DISABLED`

```env
NOTIFY_SMTP_HOST="smtp.example.com"
NOTIFY_SMTP_PORT="587"
NOTIFY_SMTP_SECURE="false"
NOTIFY_SMTP_USER="noreply@example.com"
NOTIFY_SMTP_PASS="********"
NOTIFY_FROM_EMAIL="noreply@example.com"
# 複数の宛先はカンマ区切り
NOTIFY_ADMIN_EMAIL="admin@example.com,security@example.com"
```

- 管理者への通知メール（DoS検知・セキュリティインシデントの報告・重大なセキュリティイベントの自動アラート）に使う専用のSMTP設定。メールの送受信に使うアカウントとは別でよい。
- `NOTIFY_SMTP_HOST`・`NOTIFY_SMTP_USER`・`NOTIFY_SMTP_PASS`・`NOTIFY_ADMIN_EMAIL` のどれかが空なら、通知メールは送信しない（アプリはそのまま動く）。
- `NOTIFY_SMTP_PORT` の既定は `587`。`NOTIFY_SMTP_SECURE=true` でSSL/TLS（ポート465など）。`false` のときは **STARTTLSを必須**にし、TLS 1.2以上を使う（平文で認証情報を送らない）。
- `NOTIFY_FROM_EMAIL` が空なら `NOTIFY_SMTP_USER` を送信元にする。
- `NOTIFY_ADMIN_EMAIL` は通知先。**カンマ区切り**で複数指定できる。管理画面（`/admin/settings`）の「管理者通知設定 (SMTP)」からも変更でき、`/admin/security#incident` の「テストメールを送信」で確認できる。
- 管理画面で保存した値（`app_settings`）を優先し、まだ保存していない項目は `.env` を使う。管理画面から保存した値は `.env` にも書き込まれ、実行中のプロセスにも即時反映される（再起動不要）。
- `NOTIFY_DISABLED=1` で通知メールを一時的に止められる（テスト・緊急停止用。イベントの記録は続く）。
- 詳しくは [24_security.md](24_security.md) の「8. セキュリティインシデントの通知」を参照。

---

### `NEXT_PUBLIC_APP_URL`

```env
NEXT_PUBLIC_APP_URL="http://localhost:3000"
```

- アプリのベースURL。`NEXT_PUBLIC_` プレフィックスによりクライアントコードでも参照可能。
- **WebAuthn Relying Party ID** として使用（`src/lib/passkey-rp.ts`）。本番URLを正確に設定しないとパスキー認証が機能しない。
- パスワードリセットリンクのベースURL（`src/app/api/profile/password-reset-request/route.ts`）
- Google OAuthコールバックURL（`src/app/api/contacts/google/auth/route.ts`）
- アバターリダイレクトURL（`src/app/api/user/avatar/route.ts`）

---

### `MATTERMOST_PREVIEW_ALLOWED_IPS` / `MATTERMOST_PREVIEW_TTL_DAYS` / `MATTERMOST_PREVIEW_SECRET`

```env
# Mattermostサーバーがこのアプリへ来るときの送信元IP（カンマ区切り、/16より狭いCIDR可）
MATTERMOST_PREVIEW_ALLOWED_IPS="192.168.10.20,10.0.0.0/24"
# プレビューURLの有効期限（日、既定30・1〜365）
MATTERMOST_PREVIEW_TTL_DAYS="30"
# 未設定ならSESSION_SECRETから用途別に派生（変更すると既存のプレビューURLは無効）
# MATTERMOST_PREVIEW_SECRET=""
```

- Mattermostの「Mattermostで議論」で投稿するスレッドリンクを、Mattermostのリンクプレビュー（OGP）用の署名付きURL（`/share/mattermost/<token>`）にする。ブラウザのURLをコピーしてMattermostに貼った場合も、MattermostのUAと許可IPのときだけ通常の `/threads/:id` がOGPになる。
- **`MATTERMOST_PREVIEW_ALLOWED_IPS` が空のときはOGPを返さない**（安全側）。管理画面の「Mattermost」→「リンクプレビュー（OGP）を許可する接続元IP」からも設定できる。
- `MATTERMOST_PREVIEW_ALLOWED_IPS` は、アプリから見たMattermostサーバーの送信元IP。nginxの `X-Forwarded-For` を通した後の値で判定する（`TRUSTED_PROXY_COUNT` の設定に従う）。Mattermostのコンテナやクラウドの出口IPが変わる場合はCIDRで指定する。
- 詳しい仕組み・脅威モデル・確認方法は [24_security.md](24_security.md) の「Mattermostのリンクプレビュー（OGP）」を参照。

---

### `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`

```env
GOOGLE_CLIENT_ID="xxxxx.apps.googleusercontent.com"
GOOGLE_CLIENT_SECRET="GOCSPX-xxxxxxxx"
```

- Google Contacts APIとの連携（`/contacts/google/*`）に必要。
- Google Cloud Console でOAuthクライアントを作成して取得する。
- リダイレクトURIに `{NEXT_PUBLIC_APP_URL}/api/contacts/google/callback` を設定すること。
- 未設定の場合、Google連携機能は動作しない（コンタクトの手動管理は引き続き可能）。

---

### `OPENROUTER_API_KEY` / `OPENROUTER_MODEL`

```env
OPENROUTER_API_KEY="sk-or-..."
OPENROUTER_MODEL="anthropic/claude-3.5-haiku"
```

- AI返信アシスト機能（`POST /api/ai/reply`）に使用。
- APIキーは [openrouter.ai/keys](https://openrouter.ai/keys) で取得する。
- 環境変数より管理画面（`/admin/settings`）の `app_settings` テーブルの値が優先される。
- `OPENROUTER_API_KEY` が未設定の場合、AIボタンは503エラーを返す。
- `AI_REPLY_EXTRA_PROMPT`（追加システムプロンプト）は管理画面のみで設定可能（環境変数なし）。

---

## .env ファイルの管理

`.env.example` ファイルが存在しない。新メンバーのオンボーディング時のため、以下のファイルを作成することを推奨:

```bash
# .env.example
DATABASE_URL="postgresql://user@localhost:5432/webmail_app?schema=public"
SESSION_SECRET=""  # openssl rand -base64 32 で生成
ENCRYPTION_KEY_HEX=""  # openssl rand -hex 32 で生成
ENCRYPTION_KEY_VERSION="v1"
VAPID_PUBLIC_KEY=""  # 管理画面から生成可能
VAPID_PRIVATE_KEY=""  # 管理画面から生成可能
VAPID_SUBJECT="mailto:admin@example.com"
MATTERMOST_BASE_URL=""
MATTERMOST_BOT_TOKEN=""
MATTERMOST_DEFAULT_CHANNEL_ID=""
MATTERMOST_PREVIEW_ALLOWED_IPS=""
# MATTERMOST_PREVIEW_TTL_DAYS="30"
# MATTERMOST_PREVIEW_SECRET=""
NEXT_PUBLIC_APP_URL="http://localhost:3000"
CRON_SECRET=""  # 本番環境では必ず設定
GOOGLE_CLIENT_ID=""  # Google Contactsとの連携に必要
GOOGLE_CLIENT_SECRET=""  # Google Contactsとの連携に必要
OPENROUTER_API_KEY=""  # AI返信アシスト用（openrouter.ai で取得）
OPENROUTER_MODEL=""  # デフォルト: anthropic/claude-3.5-haiku
```

---

## 開発環境と本番環境の違い

| 変数 | 開発環境 | 本番環境 |
|---|---|---|
| `DATABASE_URL` | ローカルPostgreSQL | クラウドDBまたはVPS PostgreSQL |
| `SESSION_SECRET` | デフォルト値でも動作（非推奨） | 必ず強力なランダム文字列 |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | `https://your-domain.com` |
| `CRON_SECRET` | 未設定でも可 | 必ず設定 |
| Cookie `secure` | false（HTTP） | **true（HTTPS）— コード修正が必要** |

---

## 更新時チェック項目

- 新規環境変数を追加した場合は本ドキュメントの一覧テーブルに追記すること
- `.env.example` ファイルを作成したら「.envファイルの管理」節を更新すること
- セキュリティ要件が変わった場合は「開発環境と本番環境の違い」表を更新すること
