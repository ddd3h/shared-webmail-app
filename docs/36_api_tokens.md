# 36. APIトークン（種類ごとの専用API）

AIエージェントやスクリプトに、本人の代わりに決まった種類の操作だけをさせるための鍵です。

## 発行と管理（プロフィール画面）

- 「プロフィール設定 → ログインとセキュリティ → APIトークン」で発行します。
- 選ぶもの: 種類（いまは「経費申請」だけ）、名前、接続元（任意）。
- 発行するときは、パスワードの入れ直しを求めます（`docs/35` のステップアップ認証）。
- トークンは、発行した直後に1回だけ表示します。サーバーには SHA-256 だけを保存します。
- 一覧に出すもの: 名前、種類、先頭12文字、作成日、最終使用日、失効する予定日。ここから取り消せます。
- 1人が持てるのは、種類ごとに5本までです。
- 発行は `api_token_create`、取り消しは `api_token_revoke` として監査ログに残します。

## 失効

- 最後に使ってから7日を過ぎると、失効します。一度も使わなければ、発行から7日で失効します。
- 判定は、呼び出しのたびに行います。失効したトークンで呼んでも、最終使用日時は変わりません（生き返りません）。
- 失効・取り消しから30日を過ぎた行は、本人が一覧を開いたときに消します。

## 呼び方

`Authorization: Bearer swa_exp_…` を付けて、`/api/token/<種類>/…` を呼びます。

```bash
curl -H "Authorization: Bearer $TOKEN" https://<host>/api/token/expenses
```

- トークンで呼べるのは、その種類の `/api/token/<種類>/` だけです。画面用のAPI（`/api/expenses` など）は、トークンでは呼べません。
- `/api/token/` では Cookie を使いません。Cookie を付けても、ルートには渡しません。

## 経費（`/api/token/expenses`）

| メソッドとパス | 内容 |
|---|---|
| `GET /api/token/expenses?month=YYYY-MM` | 自分の経費の一覧 |
| `GET /api/token/expenses/:id` | 自分の経費1件 |
| `POST /api/token/expenses` | 新規申請（`multipart/form-data`。項目は画面と同じ。領収書は `file`） |
| `PATCH /api/token/expenses/:id` | 自分の待ち中・却下された申請を直す（JSON。却下されたものは出し直しになる） |
| `DELETE /api/token/expenses/:id` | 自分の待ち中・却下された申請を取り下げる |
| `GET /api/token/expenses/reviews` | 自分が承認できる待ち中の申請 |
| `POST /api/token/expenses/:id/review` | `{ "action": "approve" \| "reject", "comment": "…" }`（却下にはコメントが要る） |
| `GET /api/token/expenses/categories` | 区分と、申請できる部署（`unit_id`） |

- ルールは画面と同じです（`src/lib/expense-actions.ts` を共有しています）。
- 他人の申請の id を指定すると、404 になります。
- 返金、振込、経理の操作はできません。
- トークンでした申請・修正・取り下げ・承認・却下は、監査ログの `metadata` に `via: "api_token"` と `token_id` を残します。

## エラー

| 状態 | `error` | 意味 |
|---|---|---|
| 401 | `unauthorized` | `Authorization: Bearer` がない、または形が違う |
| 401 | `invalid_token` | 知らない、取り消し済み、持ち主がロックされている。期限切れなら `reason: "expired"` が付く |
| 403 | `wrong_kind` | トークンの種類と、パスの種類が違う |
| 403 | `ip_not_allowed` | トークンに決めた接続元と違う |
| 403 | `access_denied` | 接続元のアドレスがブロックされている |
| 429 | `too_many_requests` | 1分に60回を超えた（トークンごと）、または間違いが1分に20回を超えた（アドレスごと） |

## 入口での扱い（`src/proxy.ts`）

- `/api/token/` は、ブラウザ用の確認を通りません。管理画面の「許可する接続元」、origin の確認、ロボットの判定、スイープの検知、セッションがそれにあたります。代わりにトークンを確かめます。
- 全停止（ロックダウン）とブロック一覧は効きます。
- パスに `%2F` などのエンコードがあっても、Next.js と同じく1回デコードしたパスでも判定します（エンコードで通り道を迂回させない）。
- クラウドのAIは、ほかの利用者と同じアドレスから来ることがあります。そのため、この道ではアドレスのブロックもストライクもしません。間違いが続くと、`api_token_failures` をセキュリティイベントに残します。
- ルートは、入口とは別に、もう一度トークンを確かめます（`tokenActor`）。

## 種類を足すには

1. `src/lib/api-token-kinds.ts` に種類を足す。
2. `src/app/api/token/<種類>/` にルートを作る。各ルートの最初で `tokenActor(req, '<種類>')` を呼ぶ。
3. ルールは、画面用のルートと関数を共有する（`expense-actions.ts` と同じ形）。
4. この文書に、エンドポイントの表を足す。
