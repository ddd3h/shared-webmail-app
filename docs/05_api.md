# API仕様

> 最終更新: 2026-12-16
> 実装ファイル基準: `src/app/api/` 配下の全 `route.ts`（62ファイル）

---

## API全体概要

- **ベースURL**: `/api/`（Next.js Route Handlers）
- **認証**: `Cookie: sid` に iron-sealed session トークンを保持。全エンドポイントで `getSession()` + `requireAuth()` を実行（公開パスを除く）
- **コンテンツタイプ**: リクエスト/レスポンスともに `application/json`（ファイルアップロードは `multipart/form-data`）
- **エラー形式**: `{ "error": "<エラーコード>" }` + HTTPステータスコード

### 公開パス（認証不要）

`src/middleware.ts` の `PUBLIC_PATHS` より:
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET|POST /api/cron/*`（CRON_SECRET対応可）
- `POST /api/passkeys/auth-options`
- `POST /api/passkeys/auth`

### 管理者専用パス

`/api/admin/*` は middleware で `session.role === 'admin'` チェックあり。

---

## エンドポイント一覧

| Method | Path | 役割 | 認証 | 管理者のみ |
|---|---|---|---|---|
| POST | `/api/auth/login` | パスワードログイン | 不要 | — |
| POST | `/api/auth/logout` | ログアウト | 不要 | — |
| GET | `/api/auth/session` | セッション確認 | 必要 | — |
| POST | `/api/auth/agent-report` | 画面が、AIによる操作を見つけたことを伝える（自分のログインが保留になる。[24_security.md](24_security.md)） | 不要 | — |
| GET / POST | `/api/auth/confirm-address` | 保留中のログイン（接続元が変わった・AIによる操作）の本人確認。保留中の API は 403 `address_changed` / `agent_detected` | 必要（保留中でも可） | — |
| GET | `/api/passkeys/register-options` | Passkey登録チャレンジ取得 | 必要 | — |
| POST | `/api/passkeys/register` | Passkey登録 | 必要 | — |
| POST | `/api/passkeys/auth-options` | Passkey認証チャレンジ取得 | 不要 | — |
| POST | `/api/passkeys/auth` | Passkey認証 | 不要 | — |
| GET | `/api/passkeys` | 自分のPasskey一覧 | 必要 | — |
| GET | `/api/passkeys/[id]` | Passkey詳細 | 必要 | — |
| DELETE | `/api/passkeys/[id]` | Passkey削除 | 必要 | — |
| POST | `/api/profile/password` | パスワード変更 | 必要 | — |
| POST | `/api/profile/password-reset-request` | パスワードリセット要求 | 不要（推定） | — |
| POST | `/api/profile/password-reset` | パスワードリセット実行 | 不要（推定） | — |
| GET | `/api/profile/api-tokens` | 自分のAPIトークン一覧（スコープ・状態を含む） | 必要 | — |
| POST | `/api/profile/api-tokens` | APIトークン発行（`scopes` を1つ以上指定。要ステップアップ認証） | 必要 | — |
| DELETE | `/api/profile/api-tokens/[id]` | APIトークン取り消し | 必要 | — |
| PATCH | `/api/profile/api-tokens/[id]` | APIトークンのスコープ変更（`scopes` を1つ以上。有効なトークンのみ。要ステップアップ認証） | 必要 | — |
| GET | `/.well-known/openid-configuration` | 社内アプリのSSO（docs/40）: 各URLと使える機能の一覧 | 不要 | — |
| GET | `/sso/authorize` | SSO: ログインと利用許可を確かめ、コードを付けて社内アプリに戻す | セッション（なければログイン画面へ） | — |
| POST | `/api/sso/token` | SSO: コードをIDトークンとアクセストークンに換える（社内アプリのサーバーが呼ぶ） | `client_id` と `client_secret` | — |
| GET/POST | `/api/sso/userinfo` | SSO: 利用者の情報 | Bearer（SSOのアクセストークン） | — |
| GET | `/api/sso/jwks` | SSO: 署名を確かめるための公開鍵 | 不要 | — |
| GET | `/api/admin/sso` | SSO: 登録したアプリ・最近のログイン・届いていない通知の一覧 | 必要 | admin |
| POST | `/api/admin/sso/clients` | SSO: 社内アプリの登録（秘密鍵は応答で1回だけ返す） | 必要 | admin |
| PUT/DELETE | `/api/admin/sso/clients/[id]` | SSO: 登録の変更・停止・削除（削除は停止中だけ） | 必要 | admin |
| POST | `/api/admin/sso/clients/[id]/secret` | SSO: 秘密鍵の再発行 | 必要 | admin |
| POST | `/api/admin/sso/keys` | SSO: 署名鍵の入れ替え | 必要 | admin |
| GET/POST | `/api/token/expenses` | APIトークン（スコープ `expenses`）: 自分の経費の一覧・申請（multipart） | Bearer（`expenses`） | — |
| GET/PATCH/DELETE | `/api/token/expenses/[id]` | APIトークン（`expenses`）: 自分の経費1件の取得・修正・取り下げ | Bearer（`expenses`） | — |
| GET | `/api/token/expenses/categories` | APIトークン（`expenses`）: 区分・部署・紐付け可能な承認済み出張 | Bearer（`expenses`） | — |
| GET | `/api/token/expenses/reviews` | APIトークン（`expenses`）: 自分が承認できる経費 | Bearer（`expenses`） | — |
| POST | `/api/token/expenses/[id]/review` | APIトークン（`expenses`）: 経費の承認・却下 | Bearer（`expenses`） | — |
| GET/POST | `/api/token/trips` | APIトークン（スコープ `trips`）: 自分の出張の一覧・申請 | Bearer（`trips`） | — |
| GET/PATCH/DELETE | `/api/token/trips/[id]` | APIトークン（`trips`）: 自分の出張1件の取得・修正・取り下げ | Bearer（`trips`） | — |
| POST | `/api/token/trips/[id]/cancel` | APIトークン（`trips`）: 自分の承認済み出張の取消 | Bearer（`trips`） | — |
| POST | `/api/token/trips/[id]/review` | APIトークン（`trips`）: 出張の承認・却下（承認取消を含む） | Bearer（`trips`） | — |
| GET | `/api/token/trips/reviews` | APIトークン（`trips`）: 自分が承認できる出張 | Bearer（`trips`） | — |
| GET | `/api/token/trips/options` | APIトークン（`trips`）: 日当・加算金と申請できる部署 | Bearer（`trips`） | — |
| GET | `/api/token/mail` | APIトークン（スコープ `mail`）: メールの一覧（`unread=1` で未読だけ） | Bearer（`mail`） | — |
| GET | `/api/token/mail/mailboxes` | APIトークン（`mail`）: 見られるメールボックスと自分の署名 | Bearer（`mail`） | — |
| GET | `/api/token/mail/[id]` | APIトークン（`mail`）: やりとり1件の本文（既読にはしない） | Bearer（`mail`） | — |
| POST | `/api/token/mail/[id]/read` | APIトークン（`mail`）: 既読にする | Bearer（`mail`） | — |
| POST | `/api/token/mail/drafts` | APIトークン（`mail`）: 返信・新規の下書きを作る | Bearer（`mail`） | — |
| POST | `/api/token/mail_send` | APIトークン（スコープ `mail_send`）: 新規メールを送る | Bearer（`mail_send`） | — |
| POST | `/api/token/mail_send/[id]/reply` | APIトークン（`mail_send`）: 返信を送る | Bearer（`mail_send`） | — |
| GET | `/api/users` | ユーザー一覧 | 必要 | — |
| POST | `/api/users` | ユーザー作成 | 必要 | ✅ |
| GET | `/api/users/[id]` | ユーザー詳細 | 必要 | — |
| PUT | `/api/users/[id]` | ユーザー更新（名前、メール、権限、PW、Mattermost連携） | 必要 | ✅ |
| GET | `/api/users/[id]/avatar` | アバター取得 | 必要（推定） | — |
| POST | `/api/user/signature` | 署名更新（自分） | 必要 | — |
| POST | `/api/user/avatar` | アバター更新（自分） | 必要 | — |
| POST | `/api/user/storage-recalc` | 容量再計算 | 必要 | — |
| GET | `/api/mailboxes` | メールボックス一覧 | 必要 | — |
| POST | `/api/mailboxes` | メールボックス作成 | 必要 | ✅（teamのみ） |
| GET | `/api/mailboxes/[id]` | メールボックス詳細 | 必要 | — |
| PUT | `/api/mailboxes/[id]` | メールボックス更新 | 必要 | — |
| DELETE | `/api/mailboxes/[id]` | メールボックス削除 | 必要 | — |
| POST | `/api/mailboxes/[id]/test` | IMAP/SMTP接続テスト | 必要 | — |
| POST | `/api/mailboxes/[id]/resync` | 手動同期トリガー | 必要 | — |
| PUT | `/api/mailboxes/[id]/permissions` | 権限保存 | 必要 | — |
| GET | `/api/mailboxes/[id]/permissions/list` | 権限一覧 | 必要 | — |
| GET | `/api/threads` | スレッド一覧 | 必要 | — |
| GET | `/api/threads/[id]` | スレッド詳細 | 必要 | — |
| POST | `/api/threads/[id]/assign` | 担当変更 | 必要 | — |
| POST | `/api/threads/[id]/status` | ステータス変更 | 必要 | — |
| POST | `/api/threads/bulk` | 選んだスレッドの一括操作（`action`: `read` / `unread` / `status` / `spam` / `unspam` / `delete` / `importance`）。`importance` では `importance` と `remember_sender` を渡す | 必要 | — |
| PUT | `/api/threads/[id]/importance` | 重要度（最重要・重要・その他）の手動変更。差出人も覚えさせられる（[37_mail_importance.md](37_mail_importance.md)） | 必要 | — |
| POST | `/api/threads/[id]/read` | 既読にする | 必要 | — |
| POST | `/api/threads/[id]/unread` | 未読にする | 必要 | — |
| POST | `/api/threads/[id]/hide` | 非表示 | 必要 | — |
| POST | `/api/threads/[id]/archive` | アーカイブ | 必要 | — |
| POST | `/api/threads/[id]/delete` | 削除 | 必要 | — |
| POST | `/api/threads/[id]/move` | メールボックス移動 | 必要 | — |
| POST | `/api/threads/[id]/mattermost/discuss` | Mattermost議論作成 | 必要 | — |
| POST | `/api/threads/[id]/mattermost/forward` | Mattermostに転送 | 必要 | — |
| POST | `/api/threads/[id]/mattermost/link` | Mattermostリンク作成 | 必要 | — |
| POST | `/api/messages/compose` | 新規メール送信 | 必要 | — |
| POST | `/api/messages/[id]/reply` | 返信送信 | 必要 | — |
| GET | `/api/messages/[id]/attachment/[attId]` | 添付ファイルダウンロード | 必要 | — |
| GET | `/api/drafts` | 下書き一覧 | 必要 | — |
| POST | `/api/drafts` | 下書き作成 | 必要 | — |
| GET | `/api/drafts/[id]` | 下書き取得 | 必要 | — |
| PUT | `/api/drafts/[id]` | 下書き更新 | 必要 | — |
| DELETE | `/api/drafts/[id]` | 下書き削除 | 必要 | — |
| GET | `/api/contacts` | コンタクト一覧/検索 | 必要 | — |
| POST | `/api/contacts` | コンタクト作成 | 必要 | — |
| GET | `/api/contacts/[id]` | コンタクト詳細 | 必要 | — |
| PUT | `/api/contacts/[id]` | コンタクト更新 | 必要 | — |
| DELETE | `/api/contacts/[id]` | コンタクト削除 | 必要 | — |
| GET | `/api/contacts/google/auth` | Google OAuth開始 | 必要 | — |
| GET | `/api/contacts/google/callback` | Google OAuthコールバック | 不要（推定） | — |
| POST | `/api/contacts/google/sync` | Google連絡先同期 | 必要 | — |
| POST | `/api/push/subscribe` | Push購読登録 | 必要 | — |
| GET | `/api/push/vapid-public-key` | VAPID公開鍵取得 | 不要（推定） | — |
| POST | `/api/push/test` | テスト通知送信 | 必要 | — |
| GET | `/api/push/devices` | デバイス一覧 | 必要 | — |
| DELETE | `/api/push/devices/[id]` | デバイス削除 | 必要 | — |
| GET | `/api/admin/settings` | システム設定取得 | 必要 | ✅ |
| PUT | `/api/admin/settings` | システム設定更新 | 必要 | ✅ |
| POST | `/api/admin/settings/generate-vapid` | VAPID鍵生成 | 必要 | ✅ |
| GET | `/api/admin/settings/vapid-public-key` | VAPID公開鍵（管理用） | 必要 | ✅ |
| GET | `/api/admin/audit-logs` | 監査ログ取得 | 必要 | ✅ |
| GET | `/api/admin/connection-errors` | 接続エラー一覧 | 必要 | ✅ |
| GET | `/api/admin/notification-errors` | 通知エラー一覧 | 必要 | ✅ |
| POST | `/api/admin/notification-errors/[id]/retry` | 通知再試行 | 必要 | ✅ |
| GET | `/api/admin/users` | ユーザー管理（管理者用） | 必要 | ✅ |
| GET | `/api/cron/sync` | 全メールボックス同期 | 不要（CRON_SECRET任意） | — |
| GET | `/api/cron/embeddings` | 意味検索のベクトル作成（1回50件）。`Authorization: Bearer $CRON_SECRET` 必須 | CRON_SECRET | — |
| GET | `/api/search/semantic` | 意味検索が使えるか（`{enabled}`） | 要ログイン | — |
| POST | `/api/ai/reply` | AI返信文生成・校正 | 必要 | — |
| GET | `/api/admin/spam-classifier` | MLスパム分類器ステータス取得 | 必要 | ✅ |
| POST | `/api/admin/spam-classifier/model` | MLモデルアップロード | 必要 | ✅ |
| GET | `/api/admin/spam-classifier/export` | 学習データエクスポート | 必要 | ✅ |
| GET | `/api/admin/spam-senders` | スパム送信者リスト取得 | 必要 | ✅ |
| POST | `/api/admin/spam-senders` | スパム送信者追加 | 必要 | ✅ |
| DELETE | `/api/admin/spam-senders/[id]` | スパム送信者削除 | 必要 | ✅ |
| GET | `/api/autoflow/config` | オートフローの設定の取得 | 必要 | 経理・管理者 |
| PUT | `/api/autoflow/config` | オートフローの設定の保存 | 必要 | 経理・管理者 |
| POST | `/api/autoflow/run` | 今日の通知の確認／送信（`dry:false` と明示したときだけ送る） | 必要 | 経理・管理者 |
| GET | `/api/autoflow/notices` | 送信履歴 | 必要 | 経理・管理者 |
| GET | `/api/autoflow/plans` | 固定報酬の一覧と、登録できる人 | 必要 | 経理・管理者 |
| POST | `/api/autoflow/plans` | 固定報酬の登録 | 必要 | 経理・管理者 |
| PUT | `/api/autoflow/plans/[id]` | 固定報酬の変更（止める・再開もここ） | 必要 | 経理・管理者 |
| DELETE | `/api/autoflow/plans/[id]` | 固定報酬の削除 | 必要 | 経理・管理者 |
| GET | `/api/autoflow/extras` | 月ごとの加算・賞与の一覧 | 必要 | 経理・管理者 |
| POST | `/api/autoflow/extras` | 加算・賞与の追加 | 必要 | 経理・管理者 |
| DELETE | `/api/autoflow/extras/[id]` | 加算・賞与の取り消し | 必要 | 経理・管理者 |
| POST | `/api/autoflow/fixed/generate` | 指定した月の固定報酬の下書きを作る | 必要 | 経理・管理者 |
| GET | `/api/autoflow/profiles` | 控除の対象の人と、一人ひとりの登録（生年月日を含む） | 必要 | 経理・管理者 |
| PUT | `/api/autoflow/profiles/[userId]` | 控除の登録の保存 | 必要 | 経理・管理者 |
| POST | `/api/autoflow/deductions/estimate` | 控除の試算（明細は作らない） | 必要 | 経理・管理者 |
| POST | `/api/autoflow/deductions/recalc` | 自動で作った下書きの控除を計算し直す | 必要 | 経理・管理者 |

---

## 主要エンドポイント詳細

### `POST /api/auth/login`

**ファイル**: `src/app/api/auth/login/route.ts`

**リクエストボディ**:
```json
{ "email": "user@example.com", "password": "password123" }
```

**レスポンス（成功）**: `{ "ok": true }` + `Set-Cookie: sid=<sealed-token>`

**エラー**:
- `{ "error": "unauthorized" }` (401) — 認証失敗

---

### `GET /api/auth/session`

**ファイル**: `src/app/api/auth/session/route.ts`

**レスポンス（成功）**:
```json
{ "userId": "cuid...", "email": "user@example.com", "role": "user" }
```

---

### `PUT /api/users/[id]`

**管理者専用**

**リクエストボディ**:
```json
{
  "name": "新しい名前",
  "email": "new@example.com",
  "role": "admin",
  "password": "newpassword123",
  "mattermost_user_id": "s6ftom3jypgcuq7him9knzfo1a"
}
```
※ 全てのフィールドは省略可能。`mattermost_user_id` に `null` を指定すると削除。

**エラー**:
- `email_already_exists` (400) - 指定されたメールアドレスが既に使用されている
- `bad_request` (400) - 入力バリデーションエラー

---

### `GET /api/threads`

**ファイル**: `src/app/api/threads/route.ts`

**クエリパラメータ**:
| パラメータ | 型 | 説明 |
|---|---|---|
| `status` | string | `open`, `in_progress`, `waiting`, `done`, `archived` |
| `type` | string | `personal`, `team` |
| `q` | string | フリーテキスト検索（`from:`, `to:`, `subject:`, `has:attachment`, `after:`, `before:` プレフィックス対応） |
| `mine` | `'1'` | 自分が担当のもののみ |
| `unread` | `'1'` | 未読のみ（クライアントサイドフィルタ） |
| `importance` | string | 重要度モードの1つの段だけ: `high`（最重要）、`normal`（重要）、`low`（その他）。ほかの値は無視 |
| `limit` | number | 1ページの件数。1〜200、省略時 50 |

**レスポンス**:
```json
{
  "items": [
    {
      "id": "cuid...",
      "subject": "件名",
      "status": "open",
      "unread_count": 2,
      "importance": "high",
      "importance_reason": "conversation",
      "last_message_at": "2026-04-12T00:00:00.000Z",
      "mailbox": { "id": "...", "name": "共有メール", "type": "team" },
      "assigned_user": { "id": "...", "name": "担当者名" }
    }
  ]
}
```

---

### `GET /api/threads/[id]`

**ファイル**: `src/app/api/threads/[id]/route.ts`

**レスポンス**:
```json
{
  "id": "cuid...",
  "subject": "件名",
  "status": "open",
  "permissions": {
    "can_view": true,
    "can_reply": false,
    "can_assign": false
  },
  "mailbox": {
    "id": "...",
    "name": "ロケット開発部門",
    "type": "team",
    "mattermost_channel_id": null
  },
  "assigned_user": { "id": "...", "name": "担当者名" },
  "last_replied_by": null,
  "mattermost": null,
  "messages": [
    {
      "id": "...",
      "direction": "incoming",
      "from": { "name": "送信者", "email": "sender@example.com" },
      "to": "recipient@example.com",
      "cc": null,
      "subject": "件名",
      "sent_at": "2026-04-12T00:00:00.000Z",
      "received_at": "2026-04-12T00:00:00.000Z",
      "text_body": "本文テキスト",
      "html_body": "<p>本文HTML</p>",
      "has_attachments": false,
      "attachments": []
    }
  ]
}
```

**権限チェック**:
- 管理者・メールボックスオーナーは常にフル権限
- チームメールボックスの非管理者・非オーナーは `mailbox_permissions` テーブルの値を返す
- 個人メールボックスは常にフル権限を返す（UI表示用）

---

### `POST /api/threads/[id]/assign`

**ファイル**: `src/app/api/threads/[id]/assign/route.ts`

**リクエストボディ**:
```json
{ "user_id": "cuid..." }
```
または担当解除:
```json
{ "user_id": null }
```

**認可**: 管理者・オーナーは常に可。それ以外は `mailbox_permissions.can_assign = true` が必要。

**副作用**:
- スレッドステータスを `in_progress`（担当あり）または `open`（担当なし）に変更
- `thread_assignments` にレコード作成
- Push通知・Mattermost通知をキューに追加

---

### `POST /api/messages/[id]/reply`

**ファイル**: `src/app/api/messages/[id]/reply/route.ts`

**認可**: `canReplyMailbox()` (`src/lib/rbac.ts`) — 管理者・オーナーは常に可。それ以外は `can_reply = true` が必要。

**リクエスト**: `multipart/form-data` または `application/json`

| フィールド | 型 | 説明 |
|---|---|---|
| `to` | string[] (JSON) | 宛先（省略時は元メールのfromアドレス） |
| `cc` | string[] (JSON) | CC |
| `bcc` | string[] (JSON) | BCC |
| `subject` | string | 件名（省略時は `Re: {元件名}`） |
| `text` | string | テキスト本文 |
| `html` | string | HTML本文 |
| `file` | File[] | 添付ファイル（複数可） |

**レスポンス**: `{ "ok": true, "message_id": "..." }`

**副作用**:
- `messages` テーブルにレコード作成
- `message_sends` テーブルにジョブを `pending` でキュー
- `threads.last_sent_at`, `last_replied_by_user_id` を更新
- `sendMailForMessage()` を fire-and-forget で呼び出し

---

### `PUT /api/mailboxes/[id]/permissions`

**ファイル**: `src/app/api/mailboxes/[id]/permissions/route.ts`

**リクエストボディ**:
```json
{
  "items": [
    { "user_id": "cuid...", "can_view": true, "can_reply": false, "can_assign": false }
  ]
}
```

**認可**: 管理者または当該メールボックスのオーナー。

**動作**: 各ユーザーに対して `mailbox_permissions` を `upsert`（既存レコードは更新、なければ作成）。

---

### `GET /api/mailboxes`

**ファイル**: `src/app/api/mailboxes/route.ts`

**クエリパラメータ**:
| パラメータ | 型 | 説明 |
|---|---|---|
| `mine` | `'1'` | 管理者でも自分のアクセス可能なもののみ返す |

**レスポンス**: `{ "items": [...] }` — `permissions` 配列を含む

---

### `POST /api/push/subscribe`

**ファイル**: `src/app/api/push/subscribe/route.ts`

**リクエストボディ**:
```json
{
  "endpoint": "https://fcm.googleapis.com/...",
  "keys": { "p256dh": "...", "auth": "..." },
  "platform": "chrome",
  "userAgent": "Mozilla/5.0 ..."
}
```

**動作**: `push_subscriptions` テーブルに `upsert`（endpoint キーで一意）。

---

### `POST /api/ai/reply`

**ファイル**: `src/app/api/ai/reply/route.ts`

**概要**: OpenRouter経由でLLMを呼び出し、返信文の生成または校正を行う。`OPENROUTER_API_KEY` が未設定の場合は503を返す。

**リクエストボディ（返信モード）**:
```json
{ "threadId": "cuid...", "draft": "<p>作成中の返信文（省略可）</p>" }
```

**リクエストボディ（新規作成モード）**:
```json
{ "subject": "件名", "to": "to@example.com", "draft": "<p>作成中の本文（省略可）</p>" }
```

**動作**:
- `draft` が空 → 返信文/本文を新規生成
- `draft` あり → 既存下書きを校正・改善
- 返信モードはスレッド履歴最大10件（各本文先頭800文字）をコンテキストに含む

**レスポンス**: `{ "text": "生成されたテキスト" }`

**設定**（管理画面 `/admin/settings` の「AI返信アシスト」セクション）:
| 設定キー | 説明 |
|---|---|
| `OPENROUTER_API_KEY` | OpenRouter APIキー（必須） |
| `OPENROUTER_MODEL` | 使用モデル（デフォルト: `anthropic/claude-3.5-haiku`） |
| `AI_REPLY_EXTRA_PROMPT` | システムプロンプト末尾に追加する指示（任意） |

---

### `GET /api/cron/sync`

**ファイル**: `src/app/api/cron/sync/route.ts`

**認証**: `Authorization: Bearer <CRON_SECRET>` が設定されている場合は検証。未設定の場合は全リクエストを許可。

**動作**: 全アクティブメールボックスの同期を起動。

---

## ファイルアップロード

添付ファイルのアップロードは `POST /api/messages/[id]/reply` と `POST /api/messages/compose` で `multipart/form-data` として受け付ける。

ファイルは `storage/attachments/{uuid}{ext}` に保存され、`attachments` テーブルに `storage_key` として記録される。

ダウンロードは `GET /api/messages/[id]/attachment/[attId]` で提供。

---

## レート制限

**コード上での実装は確認できない**（要確認）。Vercel等のプラットフォームレベルのレート制限に依存している可能性あり。

---

## ページネーション

スレッド一覧（`GET /api/threads`）では `take` パラメータによる件数制限が内部的に実装されているが（未読時500件、通常200件）、クライアントからのページネーションパラメータは提供されていない（要確認）。

---

## 更新時チェック項目

- 新規エンドポイントを追加した場合はエンドポイント一覧テーブルと詳細節を更新すること
- リクエスト/レスポンス形式が変更された場合は対応する詳細節を更新すること
- 認可要件が変更された場合は一覧テーブルと詳細節の両方を更新すること
