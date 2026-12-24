# 36. APIトークン（許可したアクセスの専用API）

> 最終更新: 2026-12-16

AIエージェントやスクリプトに、本人の代わりに許可した種類の操作だけをさせるための鍵です。プロフィール画面で「種類」を選ぶのではなく、**発行するときに許可するアクセス（スコープ）を複数選択**します。1本のトークンに経費申請と出張申請の両方を許可することも、片方だけ許可することもできます。**発行後も、有効なトークンの許可するアクセスを変更できます。**

## 発行と管理（プロフィール画面）

「プロフィール設定 → APIトークン」タブ（`/profile?tab=tokens`）で発行します。

- 選ぶもの:
  - **許可するアクセス（必須・1つ以上）**: 「経費申請」「出張申請」から複数選択（チェックボックス）。
  - **名前**: 1〜50文字。用途が分かる名前（例: Claude の経費エージェント）。
  - **接続元（任意）**: IP アドレスまたは CIDR を1行に1つ、最大10件。空ならどこからでも使えます。
- 発行するときは、直近の確認から設定された猶予時間（既定15分）が過ぎていればパスワードの入れ直しを求めます（`docs/35` のステップアップ認証。猶予分数は管理画面で変更できます）。アプリの自動ログイン状態（端末の鍵だけで入ったセッション）では発行できません（403 `reauth_required`）。スコープの変更も同じ確認が必要です。
- トークンは、発行した直後に1回だけ表示します。サーバーには SHA-256 だけを保存し、本体は保存しません。
- 一覧に出すもの: 名前、許可したアクセス（スコープ）、先頭12文字、作成日、最終使用日、失効する予定日、接続元、状態（有効・失効・取り消し済み）。ここから取り消せます。
- **発行後の変更**: 有効なトークンには一覧に「アクセスを変更」があり、チェックボックスで許可するアクセスを変えられます（1つ以上）。変更はすぐに反映され、変更前のスコープのAPIは 403 `scope_not_allowed`、追加したスコープのAPIは使えるようになります。トークン本体・名前・接続元・有効期限は変わりません（変更で有効期限は延びません）。失効・取り消し済みのトークンは変更できません（409 `not_active`）。
- 発行とスコープの変更には、直近の確認から猶予時間が過ぎていればパスワードの入れ直しが必要で、アプリの自動ログイン状態では行えません（403 `reauth_required`）。取り消しにはパスワードを求めません。
- 1人が持てるのは **5本まで**（有効で取り消していないものの合計。スコープの組み合わせに関係なく1人5本）。上限を超えると 409 `too_many_tokens` を返します。
- 監査ログ: 発行は `api_token_create`（`metadata` に `scopes`・`name`・`prefix`・`allowed_ips`）、スコープの変更は `api_token_scopes_update`（`scopes`・`previous_scopes`・`name`・`prefix`）、取り消しは `api_token_revoke`（`scopes`・`name`）として残します。
- トークンの形は `swa_<43文字のbase64url>` です。以前に発行した `swa_exp_<43文字>` のトークンは、移行後も「経費申請」だけを許可したトークンとしてそのまま使えます（失効までの間）。

## 許可するアクセス（スコープ）

| スコープ | 画面での表示 | 呼べるAPI | できること |
|---|---|---|---|
| `expenses` | 経費申請 | `/api/token/expenses/…` | 自分の経費の一覧・詳細・申請・修正・取り下げ、承認者としての承認・却下、区分・部署・紐付け可能な出張の取得 |
| `trips` | 出張申請 | `/api/token/trips/…` | 自分の出張の一覧・詳細・申請・修正・取り下げ・取消、承認者としての承認・却下、手当・部署の選択肢の取得 |

- 1本のトークンに複数のスコープを許可できます。許可したスコープのAPIだけを呼べます。
- トークンに許可されていないスコープのAPIを呼ぶと **403 `scope_not_allowed`** になります。存在しないスコープ（例: `/api/token/evaluations`）も同じ 403 です。
- 画面用のAPI（`/api/expenses`、`/api/trips`、`/api/approvals` など）はトークンでは呼べません（Bearer を付けてもセッション一致しないため 401）。逆に `/api/token/…` は Cookie では呼べません（Cookie を付けても無視し、ルートには渡しません）。
- スコープの一覧は `src/lib/api-token-scopes.ts` に1か所でまとめています。画面・サーバー・APIドキュメントはここを参照します。
- **アカウントの機能セット**（[38_feature_access.md](./38_feature_access.md)）で「経費・出張」がオフのときは、`expenses` / `trips` スコープのトークンは発行・変更できず（403 `feature_disabled`）、発行済みのトークンも呼ぶと 403 `feature_disabled` になります。プロフィールのAPIトークン画面でも、そのスコープは選べません。

## APIドキュメントの画面

- プロフィールの「APIトークン」の右上にある「i」マークから、`/profile/api-docs` を開きます。
- ログインしていないと見られません（`(app)` の下にあり、ログインしていなければ `src/proxy.ts` がログイン画面へ送ります）。
- 「AIに渡す」の欄に、「AI 用にコピー」と「Markdown で保存」のボタンがあります。このサイトのアドレスを入れた Markdown（`buildApiDocsMarkdown`）を、AI の会話や `CLAUDE.md` に貼れます。トークンは含みません（例は `$TOKEN`）。ログインが要るページなので、AI が自分で読みに行くことはできません。
- 内容は `src/lib/api-docs.ts` のデータから作ります。`tests/unit/api-docs.test.ts` が、載せたエンドポイントが実在すること、各スコープの `/api/token/<scope>` 配下の実在するルートが漏れなく載っていることを確かめます。スコープやルートを足すときは、ここにも足します。

## 失効

- 最後に使ってから7日を過ぎると、失効します。一度も使わなければ、発行から7日で失効します。ちょうど7日はまだ有効です。
- 判定は、呼び出しのたびに行います。失効したトークンで呼んでも、最終使用日時は変わりません（生き返りません）。
- `last_used_at` は、すべての確認が通ったあとにだけ更新します。期限切れ・取り消し済み・スコープ違い・接続元違いで弾かれた呼び出しでは更新しません。書き込みは前の値から1分以上たったときだけです。
- パスワードの変更・リセット、管理者による全リセット・ロック・2段階認証のリセット、「他の端末をログアウト」（全端末ログアウトを含む）をすると、その人のトークンはすべて取り消されます。
- 失効・取り消しから30日を過ぎた行は、本人が一覧を開いたときに消します（掃除用の cron はありません）。

## 呼び方

`Authorization: Bearer swa_…` を付けて、`/api/token/<スコープ>/…` を呼びます。

```bash
curl -H "Authorization: Bearer $TOKEN" https://<host>/api/token/expenses
curl -H "Authorization: Bearer $TOKEN" https://<host>/api/token/trips
```

- トークンで呼べるのは、許可したスコープの `/api/token/<スコープ>/` だけです。
- Cookie は使いません。付けても無視されます。
- 1分に呼べるのは、トークンごとに60回までです。超えると 429 `too_many_requests`（`Retry-After` 付き）。
- 間違い・期限切れ・権限不足・接続元違いの呼び出しは、接続元ごとに1分20回まで数え、超えると 429 になります。`/api/token/` からの失敗ではアドレスを自動ブロックしません（クラウドAIは複数人でアドレスを共有することがあるため）。代わりに `api_token_failures` をセキュリティイベントに残します。

## 監査ログ

トークン経由の操作は、監査ログの `metadata` に共通で次の2つを残します。

```json
{ "via": "api_token", "token_id": "<api_tokens.id>" }
```

対象となる操作: 経費 `expense_create` / `expense_update` / `expense_withdraw` / `expense_approve` / `expense_reject`、出張 `trip_create` / `trip_update` / `trip_withdraw` / `trip_cancel` / `trip_approve` / `trip_reject` / `trip_reject_approved`。

## 経費（スコープ `expenses` / `/api/token/expenses`）

| メソッドとパス | 内容 |
|---|---|
| `GET /api/token/expenses?month=YYYY-MM` | 自分の経費の一覧（`month` は任意。省くと新しい順に500件まで） |
| `GET /api/token/expenses/:id` | 自分の経費1件（他人のものは 404） |
| `POST /api/token/expenses` | 新規申請（`multipart/form-data`。項目は画面と同じ。領収書は `file`、最大5枚・1枚10MB） |
| `PATCH /api/token/expenses/:id` | 自分の待ち中・却下された申請を直す（JSON。却下されたものは出し直しになる）。承認済みでも、利用日の期間の締め日を過ぎていなければ変更でき、承認待ちに戻る（給与明細合算済み・全銀データ入りは不可） |
| `DELETE /api/token/expenses/:id` | 自分の待ち中・却下された申請を取り下げる（承認済み・返金済みは不可） |
| `GET /api/token/expenses/reviews` | 自分が承認できる待ち中の申請（承認者でなければ空） |
| `POST /api/token/expenses/:id/review` | `{ "action": "approve" \| "reject", "comment": "…" }`（却下にはコメントが要る。1000文字まで） |
| `GET /api/token/expenses/categories` | 選べる区分（`categories`）、申請できる部署（`units`）、紐付けられる自分の承認済み出張（`trips`） |

申請（POST）の主な項目:

- 必須: `expense_date`（YYYY-MM-DD）、`category`、`title`、`payment_method`（`personal` / `company`）。`category` が「自家用車」のときは `amount` を送らず、`destination` から金額を計算します。それ以外は `amount`（1円〜1億円の整数）が必須です。
- 部署（`unit_id`）は、所属が複数あれば必須、1つなら自動、所属なしなら null です（選べるのは自分が所属する部署だけ）。
- 任意: `description`、`trip_id`（出張に紐付ける。自分の承認済みの出張だけ）、`unit_id`（部署）、`destination` / `origin` / `manual_one_way_km`（自家用車）、`transit_from` / `transit_to` / `transit_summary`（交通費）、領収書 `file`。
- 修正（PATCH）の JSON は同じ項目が必須です（`amount` は自家用車以外で必須）。`description`、`trip_id`、`transit_*` は `null` で消せます。`trip_id` を送らない場合は今の紐付けのままです。
- 承認済みの経費は、利用日が属する期間の締め日を過ぎていなければ PATCH で変更できます（承認待ちに戻り、承認者・承認日時・コメントはクリアされる）。締め日を過ぎたもの、給与明細に合算済みのもの、全銀データに入ったものは 409 `not_editable` です。承認済みの経費は取り下げできません。
- ルールは画面と同じです（`src/lib/expense-actions.ts` を共有しています）。
- 自分の経費の取得・修正・取り下げで他人の申請の id を指定すると、404 になります。承認・却下（`/review`）は承認者が他人の申請に対して行えます（権限がなければ 403 `forbidden`）。
- 返金、振込、経理の操作（立替金の返金・給与明細への合算など）はできません。

## 出張（スコープ `trips` / `/api/token/trips`）

| メソッドとパス | 内容 |
|---|---|
| `GET /api/token/trips?status=pending\|approved\|rejected\|cancelled` | 自分の出張申請の一覧（`status` は任意）。`pending_count` も返す |
| `GET /api/token/trips/:id` | 自分の出張申請1件。手当、紐付いた経費、合計を含む（他人のものは 404） |
| `POST /api/token/trips` | 新規申請（JSON） |
| `PATCH /api/token/trips/:id` | 自分の待ち中・却下された出張を直す（JSON。却下されたものは再申請になる）。承認済みでも、出張開始日の期間の締め日を過ぎていなければ変更でき、承認待ちに戻る |
| `DELETE /api/token/trips/:id` | 自分の待ち中・却下された出張を取り下げる |
| `POST /api/token/trips/:id/cancel` | 自分の承認済みの出張を取り消す（紐付いた経費はそのまま残る） |
| `GET /api/token/trips/reviews` | 自分が承認できる待ち中の出張（承認者でなければ空） |
| `POST /api/token/trips/:id/review` | `{ "action": "approve" \| "reject", "comment": "…" }`（却下にはコメントが要る。承認済みを却下すると承認の取り消し） |
| `GET /api/token/trips/options` | 選べる日当・加算金（`allowance_types`）と、申請できる部署（`units`） |

申請（POST）の項目:

- 必須: `destination`（1〜200文字）、`purpose`（1〜2000文字）、`start_date`・`end_date`（YYYY-MM-DD）。`end_date >= start_date`、期間は最大90日（400 `invalid_dates`）。
- 任意: `daily_type_id`（日当を1つ。なしは `null`。`kind: "daily"` の手当だけ）、`addon_type_ids`（加算金の配列。`kind: "addon"` の手当だけ、最大30件）、`unit_id`（部署。所属が複数なら必須、所属が1つなら自動、所属なしなら null。選べるのは自分が所属する部署だけ）。
- 期間が自分の別の承認待ち・承認済みの出張と重なると 409 `{ "error": "overlap", "destination": "…" }`。却下・取消済みとは重なってよい。
- 日当・加算金は申請時点の単価・数量・金額を保存します（後で手当マスタの金額を変えても既存の申請は変わらない）。日数は出発日〜帰着日を含む日数、泊数は日数−1です。
- 修正（PATCH）は POST と同じ項目が必須です。却下された出張を修正すると承認待ちに戻ります。承認済みの出張も、出張開始日が属する期間の締め日（当日以前）を過ぎていなければ変更でき、承認待ちに戻ります（承認者・承認日時・コメントはクリア）。締め日を過ぎた承認済みの出張は 409 `not_editable` で、取り消し（`POST /:id/cancel`）のみできます。承認済みの出張は取り下げ（`DELETE`）できません。
- 承認・却下は画面と同じルールです（管理者、または申請した部署の承認者。自分の申請の扱い・1つ上の部署への回覧・二重承認防止・Mattermost通知を含む）。承認済みの出張を却下すると承認の取り消しになり、監査ログは `trip_reject_approved` になります。
- トークンAPIでは、他人の出張の閲覧・修正・取り下げ・取消と、経理・管理者向けの「手当の調整」はできません（自分の申請に限定）。
- トークン経由の出張の作成・修正・取り下げ・取消・承認・却下は、監査ログに `via: "api_token"` と `token_id` を残します。Mattermost 通知は画面と同じです（申請・再申請は承認者へ、承認・却下は申請者へ。修正・取り下げ・取消では通知しません）。
- 却下された出張を本人が取り下げる（`DELETE`）とき、承認済みだった頃に紐付いた経費が残っている場合は、紐付けを失わないように削除せず「取消」にします（通常は行ごと削除）。

## 経費申請と出張の紐付け

経費申請は出張と紐付けられます（画面・トークンAPIの両方に対応しています）。

- **画面**: 経費申請フォームの「出張に紐付ける（任意）」で、自分の承認済みの出張を選びます。出張の詳細にある「この出張の経費を申請」から開くと、その出張が選択済みになります。
- **トークンAPI**: `GET /api/token/expenses/categories` の `trips` に、自分の承認済みの出張（`id`・`destination`・`start_date`・`end_date`）が返ります。経費の `POST`（`trip_id` を multipart の項目として追加）または `PATCH`（JSON の `trip_id`）にその `id` を指定すると紐付きます。`PATCH` で `trip_id: null` を送ると紐付けを外せます。`trip_id` を送らない場合は今の紐付けのままです。
- **制約**: 紐付けられるのは自分の承認済みの出張だけです。他人の出張・承認待ち・却下・取消済みの出張を指定すると 400 `invalid_trip` になります。
- **詳細**: 経費の詳細（`trip`）に出張先と期間が出ます。承認待ちの一覧（`/api/token/expenses/reviews`・`/api/approvals`）にも紐付いた出張が出ます。出張の詳細には紐付いた経費の一覧と合計、出張費の合計（手当＋経費）が出ます（経費合計は却下された経費を除きます）。出張を取り消しても、紐付いた経費はそのまま残ります（`trip_id` も保持）。利用日が出張期間外でも紐付けできます（事前購入の切符など。画面では注意を表示）。
- スコープが `expenses` だけのトークンでも、`categories` で出張の一覧を取得して紐付けられます（出張の作成・承認には `trips` スコープが必要です）。

## エラー

失敗したときは、状態コードと `{ "error": "…" }` が返ります。主なもの:

| 状態 | `error` | 意味 |
|---|---|---|
| 400 | `invalid_body` | 送った項目の形が違う（個別には `invalid_dates`、`comment_required`、`too_many_files`、`file_too_large`、`invalid_file_type` など） |
| 400 | `invalid_query` | `month` / `status` などの絞り込みの形式が違う |
| 400 | `invalid_trip` | 経費の `trip_id` が自分の承認済みの出張ではない |
| 400 | `invalid_allowance` / `multiple_daily` | 出張の手当が選べない、または日当を2つ選んでいる |
| 400 | `unit_required` / `invalid_unit` | 部署の選択が必要、または自分が所属していない部署 |
| 400 | `invalid_scopes` | 発行: 許可するアクセスが空、または知らないスコープ |
| 400 | `invalid_allowed_ips` | 発行: 接続元の書き方が違う、または10件を超えた |
| 400 | `home_not_set` / `route_not_found` / `route_failed` / `distance_required` / `manual_not_allowed` | 経費（自家用車）: 出発地の自宅が未登録、行き先が見つからない、距離の入力が必要 など |
| 401 | `unauthorized` | `Authorization: Bearer` がない、または形が違う |
| 401 | `invalid_token` | 知らない、取り消し済み、持ち主がロックされている。期限切れなら `reason: "expired"` が付く |
| 403 | `scope_not_allowed` | そのトークンに許可されていないスコープのAPIを呼んだ（存在しないスコープも含む） |
| 403 | `ip_not_allowed` | トークンに決めた接続元と違う |
| 403 | `access_denied` | 接続元のアドレスがブロックされている |
| 403 | `ip_unknown` | 接続元のアドレスが分からない |
| 403 | `forbidden` | その操作をする権限がない（承認者ではない、他人の申請など） |
| 403 | `self_approval` | 管理者が複数いるとき、自分の申請は自分で承認できない |
| 403 | `recent_login_required` | 発行・スコープ変更: パスワードの入れ直し（確認）が必要。画面がダイアログを開く |
| 403 | `reauth_required` | 発行・スコープ変更: アプリの自動ログインでは行えない（パスワードまたはパスキーでログインし直す） |
| 404 | `not_found` | 指定した id がない、または他人のもの |
| 409 | `not_editable` / `not_pending` / `not_deletable` / `not_approved` | いまの状態では直せない・承認できない・取り下げ/取消できない |
| 409 | `overlap` | 出張の期間が、自分の他の承認待ち・承認済みの出張と重なっている（`destination` 付き） |
| 409 | `too_many_tokens` | 発行: 1人が持てるのは5本まで |
| 409 | `not_active` | スコープ変更: 失効・取り消し済みのトークンは変更できない |
| 429 | `too_many_requests` | 1分に60回を超えた（トークンごと）、または間違いが1分に20回を超えた（アドレスごと） |
| 503 | `lockdown` | 全停止中 |

## 入口での扱い（`src/proxy.ts`）

- `/api/token/` は、ブラウザ用の確認を通りません。管理画面の「使えるネットワーク」、origin の確認、ロボットの判定、スイープの検知、セッションがそれにあたります。代わりにトークンを確かめます。
- 全停止（ロックダウン）と、既存のブロック一覧は効きます（ブロック済みのアドレスは 403 `access_denied`）。
- パスに `%2F` などのエンコードがあっても、Next.js と同じく1回デコードしたパスでも判定します（エンコードで通り道を迂回させない）。
- 確認の順番: Bearer の形 → 失敗回数（アドレスごと）→ ハッシュで行を検索（不明・取り消し・ロック中 → 401、期限切れ → 401 `reason: "expired"`）→ パスのスコープがトークンの `scopes` に含まれるか（違う → 403 `scope_not_allowed`）→ 接続元（違う → 403 `ip_not_allowed`）→ 1分60回の上限 → `last_used_at` 更新。
- クラウドのAIは、ほかの利用者と同じアドレスから来ることがあります。そのため、この道では新たな自動ブロックやストライクはしません。間違いが続くと、`api_token_failures` をセキュリティイベントに残します。
- ルートは、入口とは別に、もう一度トークンを確かめます（`tokenActor(req, <scope>)`）。proxy の設定が変わって確認が抜けても穴にならないようにするためです。外から送られてきた `x-api-token-id` / `x-api-user-id` は使いません（ルートは DB の結果だけを信じます）。

## 範囲外

- MCP サーバー。
- 経費・出張以外の操作（評価、ToDo、振込、経理の操作）。スコープを足せる作りにしてあります。
- 管理者がトークンを一覧・取り消しする画面（本人のプロフィール画面のみ）。
- トークンAPIからの経理・管理者向け操作（経費の返金、出張の手当調整など）。

## スコープやエンドポイントを足すには

1. `src/lib/api-token-scopes.ts` にスコープを足す（新規トークンは `swa_<ランダム>`。旧 `swa_exp_…` 形式も読み取れる）。
2. `src/app/api/token/<スコープ>/` にルートを作る。各ルートの最初で `tokenActor(req, '<スコープ>')` を呼ぶ。
3. ルールは、画面用のルートと関数を共有する（`src/lib/expense-actions.ts`・`src/lib/trip-actions.ts` と同じ形）。監査ログには `via`（`token_id` 付き）を渡す。
4. この文書に、エンドポイントの表とルールを足す。
5. `src/lib/api-docs.ts` にも、エンドポイントを足す（画面のドキュメントに出る。足し忘れると unit テストが落ちる）。
6. `docs/appendix_routes_inventory.md` と `docs/05_api.md` を更新する。
7. テスト（`tests/unit/api-token.test.ts`・`tests/unit/api-docs.test.ts`・`e2e/api-tokens.spec.ts`）を足す。
