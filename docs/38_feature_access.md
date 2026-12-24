# 38. アカウントごとの機能セット（使える画面を選ぶ）

> 最終更新: 2026-12-24

アカウントごとに、使える画面のまとまりを選べるようにしました。「メールだけ使う人（経費申請も勤怠も使わない）」を、権限を変えずに作れます。

- **権限（アカウントの種別）** と **機能セット** は別々です。権限は今までどおり「管理者 / 一般」「経理担当」「人事担当」「承認（組織の役職）」で決まります。
- 機能セットは、その権限の中で **画面をさらに絞るだけ** です。機能セットで権限が増えることはありません。管理者や経理担当でも「メールのみ」にすれば、管理画面を除いてメールしか使えません。
- どの設定でも、**メール・連絡帳・通知・プロフィール** は使えます。管理者は **管理** も使えます。

## 機能の分け方（6つ）

| 機能ID | 画面での名前 | 対象の画面 | 対象の主なAPI |
|---|---|---|---|
| `calendar` | 予定表（カレンダー・ToDo） | `/calendar` `/todos` | `/api/calendar/*` `/api/todos/*` |
| `work` | 勤怠・給与 | `/work` | `/api/work/*`（`/api/work/me` を除く） |
| `expenses` | 経費・出張 | `/expenses` `/trips` `/approvals` | `/api/expenses/*` `/api/trips/*` `/api/approvals` |
| `payments` | 支払い・振込申請 | `/payments` | `/api/payments/*` |
| `org` | 組織・人事評価 | `/org` `/evaluations` | `/api/org/*` `/api/evaluations/*` `/api/year-end/*` |
| `finance` | 経理ツール（振込データ・オートフロー） | `/transfers` `/autoflow` | `/api/transfers/*` `/api/zengin/*` `/api/autoflow/*` `/api/freee/*` `/api/bank-accounts/*`（`/api/bank-accounts/me` を除く） |

- 常に使える画面: `/threads`（メール・検索・予定送信）、`/scheduled`、`/contacts`、`/notifications`、`/profile`、`/no-access`、`/admin/*`（管理者のみ）。
- 常に使えるAPI: `/api/work/me`、`/api/bank-accounts/me`、`/api/profile/*`、`/api/auth/*`、`/api/threads/*`、`/api/contacts/*`、`/api/notifications/*`、`/api/users`、`/api/admin/*` など（メール・連絡帳・通知・プロフィール・管理のAPI）。
- 自分の受取口座（プロフィール）は `finance` をオフにしても使えます（`/api/bank-accounts/me` と `/api/profile/bank-account` は対象外）。自分の年末調整は `/api/profile/year-end` なので `org` をオフにしても使えます。全員分の年末調整の取りまとめ（`/api/year-end`）は `org` の対象です。

対応表は `src/lib/features.ts` の `RULES` に1か所でまとめています。画面・APIを追加したときは、機能セットの対象にするか常に使えるようにするかを決めてください。**決め忘れは `tests/unit/features.test.ts` の検査で落ちます**（`src/app/(app)` と `src/app/api` のフォルダを全部見て、どちらにも分類されていないフォルダがあれば失敗）。

## プリセット

| プリセット | 画面での名前 | 使える機能 |
|---|---|---|
| `all` | すべて（標準） | 6つすべて |
| `mail_calendar` | メールと予定表 | `calendar` だけ |
| `mail_only` | メールのみ | なし |
| `custom` | カスタム | チェックボックスで選んだもの |

- 新規ユーザーの既定は `all`（すべて）です。今までのユーザーも `all` で移行するので、見え方は変わりません。
- プリセットを選ぶと、その中身を `feature_disabled` にも保存します。あとでカスタムに切り替えたときは、その一覧からチェックを足し引きできます。
- チェックボックスを触ると、自動で「カスタム」に切り替わります。

## データベース

`users` テーブルに2列あります（マイグレーション `20261224000000_user_feature_sets`）。

| 列 | 型 | 内容 |
|---|---|---|
| `feature_preset` | `String @default("all")` | `all` / `mail_calendar` / `mail_only` / `custom` |
| `feature_disabled` | `String[] @default([])` | カスタム時に使わない機能ID（プリセットでも中身を揃えておく） |

- 有効な機能は `enabledFeatures(account)` で計算します。プリセットは名前から計算するので、プリセットの中身の定義（`PRESET_DISABLED`）を変えれば、そのプリセットのユーザー全員にすぐ反映されます。
- 知らないプリセット名が入っていた場合は、カスタムと同じく `feature_disabled` を尊重します。

## 変えたときの効き方

- 機能は **セッションの確認（`src/lib/auth.ts` の `checkLive`）が毎リクエストDBから読みます**（`role` と同じ1本のクエリ）。管理画面で変えると、**ログインし直さなくても次のリクエストからすぐ** 効きます（追加のSQLはありません）。
- 画面のメニューは `/api/work/me` の `features`（有効な機能IDの配列）で出し分けます。中身が空になったグループ（「申請・給与」「組織・人事」）は丸ごと隠れ、スマホの下部バーも残ったものだけで並びます。
- メニューから消えるだけでは、URLを直接開けば入れてしまうので、**`src/proxy.ts` が画面もAPIも止めます**。
  - 画面: `/no-access?feature=<機能ID>&from=<元のパス>` へリダイレクト。「この機能は利用できません」と、どの機能か・メールはどこのアカウントでも使えること・管理者への依頼を表示します。管理者にはユーザー設定へのリンクも出ます。
  - API: **403** `{ "error": "feature_disabled", "feature": "expenses" }`（`Cache-Control: no-store`）。
- `/api/work/me` は止めないので、画面は「機能が使えない」ことを知ってメニューを出し分けられます。

## 管理画面（管理 › ユーザー）

- ユーザーの新規作成・編集のフォームに **「利用できる機能」** があります。プリセットの選択と、6機能のチェックボックスです。
- ユーザー一覧の「権限」の欄に、`all` 以外のプリセットなら「メールのみ」「カスタム」などのバッジが出ます。
- `POST /api/users`・`PUT /api/users/:id` は `feature_preset` / `feature_disabled` を受け取ります。片方だけ送ったときは今の値と組み合わせます。おかしな値（知らないプリセット、知らない機能名、カスタムで一覧がない）は **400 `invalid_features`** です。返す一覧（`GET /api/users`）にもこの2つが入ります。
- 管理APIは管理者だけ（今までどおり）です。管理画面（`/admin/*`）は機能セットの対象外なので、管理者が自分を「メールのみ」にしても管理画面は使えません（ロックアウト防止のため対象外）。

## 権限との関係（例）

| アカウント | 機能セット | 結果 |
|---|---|---|
| 管理者 | すべて | 今までどおり全画面＋管理 |
| 管理者 | メールのみ | メール・連絡帳・通知・プロフィール＋管理。経費・勤怠・振込などは `/no-access` |
| 経理担当 | すべて | 今までどおり（経理の画面を含む） |
| 経理担当 | メールのみ | メールなどだけ。`/api/work/me` の `is_finance` は `true` のままだが、経理の画面・APIは 403 `feature_disabled` |
| 一般（承認権限あり） | メールのみ | チームの承認はメニューから消え、`/approvals` は `/no-access`、`/api/approvals` は 403 |
| 一般 | メールと予定表 | カレンダー・ToDo だけ追加。経費・勤怠などは使えない |

- 「経費・出張」機能がオフのときは、`/api/approvals` は空（`allowed: false`）を返します（画面は `/no-access` に着くので通常は呼ばれません）。
- 承認（`can_approve`）などの役割の判定は今までどおりで、機能セットはAND条件で効きます。

## APIトークン

- スコープ `expenses`（経費申請）と `trips`（出張申請）は、どちらも `expenses` 機能に関係します（`src/lib/features.ts` の `TOKEN_SCOPE_FEATURE`）。
- 機能がオフのアカウントでは、**そのスコープのトークンは発行・変更できません**（`POST /api/profile/api-tokens`・`PATCH /api/profile/api-tokens/:id` が 403 `feature_disabled`）。
- すでに発行してあるトークンは失効させず、呼んだときに **403 `feature_disabled`** を返します。あとで機能を戻せば、そのまま使えます。
- プロフィールの APIトークン画面は、使えないスコープのチェックを選べなくし、「このアカウントでは『経費・出張』の機能が利用できない設定のため…」と表示します。発行済みのトークンにも同じ案内を出します。
- `/api/token/<scope>/…` は `src/proxy.ts` の `tokenGate` が `checkApiToken` の中で機能を見ます（`src/lib/api-token-server.ts`）。ルート側の `tokenActor` も同じ確認を通ります。

## 新しい機能・画面を足すとき

1. `src/lib/features.ts` の `FEATURE_IDS`・`FEATURE_LABEL`・`FEATURE_HINT` に足す（6つのどれかに分けるなら）。`PRESET_DISABLED` の `mail_calendar` など、プリセットの中身も必要なら見直す。
2. `RULES` に対象のパス（画面とAPIの両方）を足す。`ALWAYS_ALLOWED` に個別の例外を足すのは、自分のアカウントだけのAPIのときだけにする。
3. メニュー項目（`src/components/nav/items.ts`）に `feature` を付ける。
4. `tests/unit/features.test.ts` の対応表（`PAGE_FEATURE` / `API_FEATURE`）を直す。
5. APIトークンのスコープを足すなら `TOKEN_SCOPE_FEATURE` にも足す（足し忘れは型エラー）。
6. 画面とAPIを `docs/38` の表に追記する。

## テスト

- `tests/unit/features.test.ts`: プリセット・カスタム・正規化・パス対応・トークンスコープ、および画面/APIの全フォルダが分類済みかの検査。
- `e2e/feature-access.spec.ts`: 管理APIでの保存・400、メールのみ/カスタムのAPI 403、経理担当でも権限が広がらないこと、APIトークンの発行・利用、メニュー（PC・スマホ）、`/no-access` へのリダイレクト、管理画面での設定とバッジ。
