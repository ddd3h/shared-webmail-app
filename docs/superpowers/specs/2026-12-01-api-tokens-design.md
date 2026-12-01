# APIトークン（種類ごとの専用API）設計

日付: 2026-12-01

## 目的

AIエージェント（クラウドで動くものを含む）に、本人の代わりに経費申請を扱わせる。

- 本人はプロフィール画面でトークンを発行する。
- トークンは種類ごとに分ける。1本のトークンで呼べるのは、その種類の専用APIだけ。
- 最初の種類は「経費申請」。評価などは後で足す。
- 1週間使わなかったトークンは、自動で失効する。

## ユーザーが決めたこと

- 呼び出し元: AIエージェント。呼び方は REST で、`Authorization: Bearer <トークン>` を付ける。MCP サーバーは作らない。
- 接続元: クラウドから呼ぶこともある。
- 経費で許す操作: 自分の申請に加えて、承認者としての承認と却下。
- 接続元の制限: プロフィール画面で、トークンごとに本人が決める。

## 範囲外

- MCP サーバー。
- 経費以外の種類（評価、出張、ToDo）。ただし、種類を足せる作りにする。
- 返金、振込、経理の操作。
- パスワードの入れ直しが要る操作。
- 管理者がトークンを一覧したり取り消したりする画面。

## 1. データ

Prisma のモデル `api_tokens` を足す。マイグレーションは1本で、`scripts/deploy.sh` の `prisma migrate deploy` で流れる。

| 列 | 型 | 内容 |
|---|---|---|
| `id` | uuid | 主キー |
| `user_id` | uuid | 持ち主。ユーザーを消したら、トークンも消える（cascade） |
| `kind` | text | 種類。いまは `expenses` だけ |
| `name` | text | 本人が付ける名前。1〜50文字 |
| `token_hash` | text, unique | トークンの SHA-256（16進） |
| `prefix` | text | 一覧で見分けるための先頭12文字 |
| `allowed_ips` | text[] | 使ってよい接続元（IP または CIDR）。空なら、どこからでも使える |
| `created_at` | timestamptz | 発行した日時 |
| `last_used_at` | timestamptz, null | 最後に使えた日時 |
| `revoked_at` | timestamptz, null | 取り消した日時 |

トークンの形:

- 書式は `swa_<種類の短い名前>_<base64url の32バイト>`。経費なら `swa_exp_…` になる。
- トークンそのものは保存しない。本人に見せるのは、発行した直後の1回だけ。

本数の上限:

- 1人が持てるのは、種類ごとに5本まで。数えるのは、有効で取り消していないトークンだけ。
- 上限を超えて発行しようとすると、`409 too_many_tokens` を返す。

## 2. 種類の一覧

`src/lib/api-token-kinds.ts` に、種類を1か所でまとめる。

```ts
export const API_TOKEN_KINDS = {
  expenses: { short: 'exp', label: '経費申請', description: '自分の経費の申請と、承認者としての承認・却下' },
} as const;
export type ApiTokenKind = keyof typeof API_TOKEN_KINDS;
```

画面とサーバーは、どちらもこの一覧を使う。種類を足すときは、ここと `/api/token/<kind>/` のルートを足す。

## 3. 失効

純粋関数 `tokenExpiresAt(t) = (t.last_used_at ?? t.created_at) + 7日` で失効の日時を出す。この日時が今より前なら、期限切れとする。

- 判定はリクエストのたびに行う。夜間の掃除には頼らない。
- `last_used_at` は、すべての確認が通ったあとにだけ更新する。期限切れ・取り消し済み・接続元が違う、のどれかで弾かれた呼び出しでは更新しない。そのため、期限切れのトークンが生き返ることはない。
- 一度も使わなかったトークンは、発行から7日で失効する。
- `last_used_at` の書き込みは、前の値から1分以上たったときだけにする。毎回の書き込みを避けるため。
- 期限切れのトークンや取り消したトークンの行は、すぐには消さない。一覧で「失効」「取り消し済み」と表示する。
- 失効・取り消しから30日を過ぎた行は、一覧の API を呼んだときに、その人の分だけ消す。掃除のための cron は足さない。

## 4. 入口（`src/proxy.ts`）

`/api/token/` で始まるパスは、専用の通り道にする。この分岐は、ロックダウンの判定と `isIpBlocked` の判定のすぐ後に置く。次のものより前で分ける。

- 管理画面の「許可する接続元」
- origin の確認
- ロボットの判定
- スイープの判定
- セッション

この通り道で、順に確かめること:

1. `Authorization: Bearer swa_…` がある。なければ `401 unauthorized`。
2. 1分あたりの失敗の回数を、アドレスごとに数える。上限を超えたら `429`。
   - クラウドのアドレスは共有されることがある。そのため、`blockIp` も `addStrike` も呼ばない。
3. ハッシュで行を探す。見つからない、取り消し済み、期限切れのどれかなら、`401 invalid_token` を返す。
   - 期限切れのときは `reason: 'expired'` を付ける。
4. パスの `<kind>` と、トークンの `kind` が一致する。違えば `403 wrong_kind`。
5. `allowed_ips` が空でなければ、接続元が条件に合う。合わなければ `403 ip_not_allowed`。照合には `src/lib/cidr.ts` の `matchesAny` を使う。
6. 持ち主がロックや削除されていない。されていれば `401 invalid_token`。
7. 成功した呼び出しを、トークンごとに1分あたり60回までに制限する。超えたら `429`。

すべて通ったら、次の2つをする。

- `last_used_at` を更新する。
- リクエストヘッダー `x-api-token-id` と `x-api-user-id` を付け直して、ルートへ渡す。外から送られてきた同名のヘッダーは、必ず消してから付ける。

Cookie はこの通り道では見ない。セッションのクッキーを延ばすこともしない。

proxy で確かめた結果を、ルートがそのまま信じると危ない。proxy の設定が変わって確認が抜けると、穴になるため。そこで、ルートは自分でも `requireApiToken(req, kind)`（`src/lib/api-token.ts`）を呼ぶ。この関数は、上の 1〜6 をもう一度 DB で確かめる。ヘッダーに頼るのは、ログに使う ID だけにする。

既存の `/api/expenses/*` は、これまでどおりセッションしか見ない。Bearer トークンを付けて呼んでも、通らない。このことをテストで確かめる。

## 5. 経費の専用API（`/api/token/expenses/…`）

| メソッドとパス | 内容 |
|---|---|
| `GET /api/token/expenses` | 自分の経費の一覧。`?month=YYYY-MM` で絞れる |
| `GET /api/token/expenses/:id` | 自分の経費1件の詳細 |
| `POST /api/token/expenses` | 新規申請。`multipart/form-data` で領収書を添付できる。項目は画面の申請と同じ |
| `PATCH /api/token/expenses/:id` | 自分の待ち中の申請を直す |
| `DELETE /api/token/expenses/:id` | 自分の待ち中の申請を取り下げる |
| `GET /api/token/expenses/reviews` | 自分が承認できる待ち中の申請の一覧 |
| `POST /api/token/expenses/:id/review` | 承認または却下。本文は `{ action: 'approve' \| 'reject', comment? }` で、却下にはコメントが要る |
| `GET /api/token/expenses/categories` | 選べる区分と、自分が申請できる部署 |

ルールは複製しない。いまの `src/app/api/expenses/**/route.ts` の中身を、`src/lib/expense-actions.ts` の関数に切り出す。画面用のルートとトークン用のルートは、どちらもこの関数を呼ぶ。

切り出す関数（引数は `actor` と入力。戻り値は結果、またはエラーのコードと HTTP の状態）:

- `listOwnClaims`
- `getOwnClaim`
- `createClaim`（区分、走行距離、交通、出張との紐付け、部署の解決、領収書の保存、通知を含む）
- `updateOwnClaim`
- `withdrawOwnClaim`
- `listReviewable`
- `reviewClaim`（`canReviewRequest`、自分の申請の承認禁止、1つ上の部署へ回す処理、`updateMany` による二重承認の防止、通知を含む）

承認するときに `canReviewRequest` と自分の申請の扱いをどう組み合わせるかは、最新のコミット（e135539）の挙動をそのまま関数に移す。

監査ログ（`logAudit`）の `metadata` には、`via: 'api_token'` と `token_id` を足す。

## 6. トークンを管理するAPI（セッションで呼ぶ）

| メソッドとパス | 内容 |
|---|---|
| `GET /api/profile/api-tokens` | 自分のトークンの一覧。種類、名前、`prefix`、接続元、作成日、最終使用日、失効する予定日、状態（有効・失効・取り消し）を返す |
| `POST /api/profile/api-tokens` | 発行する。本文は `{ kind, name, allowed_ips: string[] }`。トークンの本体は、この返事で1回だけ返す |
| `DELETE /api/profile/api-tokens/:id` | 取り消す。自分のトークンだけ取り消せる |

- 発行は `recentAuthOrResponse()` でパスワードの入れ直しを求める。取り消しには求めない。
- `allowed_ips` の各要素は、`cidr.ts` で読める IP か CIDR に限る。上限は10件。読めない値があれば `400 invalid_allowed_ips`。
- 発行は `api_token_create`、取り消しは `api_token_revoke` として監査ログに残す。

## 7. プロフィール画面

`src/components/profile/ApiTokenSection.tsx` を作る。置き場所は「ログインとセキュリティ」グループの最後。`FoldCard` を使う。

- 発行するときに入れるもの: 種類（`API_TOKEN_KINDS` から選ぶ）、名前、接続元（任意。1行に1つ）。
- 発行が `recent_login_required` で断られたら、パスワードを聞いて同じ発行をもう一度行う。既存の仕組みを使う。
- 発行した直後は、トークン本体とコピーのボタンを出す。あわせて「この画面を閉じると二度と表示できません」と出す。
- 一覧には、名前、種類、`prefix…`、作成日、最終使用日、失効する予定日（または「失効」「取り消し済み」）、取り消しのボタンを出す。
- 使い方の短い例を出す。`curl -H "Authorization: Bearer …" https://<host>/api/token/expenses`

## 8. 文書

- `docs/36_api_tokens.md` を書く。内容は、仕組み、エンドポイント、エラーのコード、失効、接続元の制限、範囲外のこと。
- `docs/24_security.md` と `docs/28_profile.md` から、この文書へリンクする。
- `docs/appendix_routes_inventory.md` と `docs/appendix_schema_reference.md` を更新する。

## 9. テスト

単体テスト（vitest）:

- `tokenExpiresAt` と期限切れの判定（境界: ちょうど7日）
- トークンの形の検査と、`prefix` の取り出し
- `allowed_ips` の検査と照合

e2e（Playwright）:

- プロフィールで発行し、Bearer で一覧を取り、申請し、取り下げる。
- 期限切れ: DB の `last_used_at` を8日前にすると 401 になり、`last_used_at` が変わらない。
- 種類の違うパス（例 `/api/token/evaluations`）は 403 になる。
- Cookie だけで `/api/token/expenses` を呼ぶと 401 になる。
- Bearer だけで `/api/expenses` を呼ぶと 401 になる。
- 接続元が合わないと 403 になる。
- 承認: 承認者のトークンで承認できる。自分の申請は承認できない。
- 取り消したトークンは 401 になる。
- スクリプトの User-Agent でトークンの通り道を呼んでも、アドレスがブロックされない。

既存の経費のテスト（`e2e` の経費、承認、部署の spec）も流す。画面用のルートの挙動が変わっていないことを確かめるため。
