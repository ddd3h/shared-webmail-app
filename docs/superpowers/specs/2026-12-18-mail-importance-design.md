# メール一覧の「重要度モード」

## Context

メール一覧（`/threads`）は今、新しい順に並べるだけ。大事なメールが、メルマガや通知メールに埋もれてしまう。
そこで、表示を「時系列」と「重要度」でワンタップで切り替えられるようにする。重要度モードでは、メールを 3 段（最重要／重要／その他）のパネルに分け、上から順に並べる。

ユーザーと決めたこと:
- 重要度は**ルールで自動判定**する。外部の AI には送らない。手で段を変えられ、差出人を覚えさせることもできる。
- パネルは**縦に 3 段**。PC もスマホも同じ形。
- **個人メールと共有メールの両方**で使う。共有メールの重要度はチーム全員で共有する。

このプランは仕様と実装手順を兼ねる。承認されたら、まず本書を `docs/superpowers/specs/2026-12-18-mail-importance-design.md` に保存する。そのあと TDD で実装する。

---

## 仕様

### 1. データ（`prisma/schema.prisma` と新しいマイグレーション）

- enum `ThreadImportance { high normal low }`。画面での表示は 最重要 / 重要 / その他。
- `threads` に列を足す:
  - `importance ThreadImportance @default(normal)`: 判定前の古いメールも「重要」に出る。消えるメールはない。
  - `importance_reason String?`: 判定の理由コード（下の表）。
  - `importance_manual Boolean @default(false)`: 手で変えたスレッド。新着が来ても自動判定で上書きしない。
  - `importance_scored_at DateTime?`: null なら未判定。埋め戻しの対象になる。
- `messages` に `is_bulk Boolean @default(false)` を足す。同期の時点で `List-Id`、`List-Unsubscribe`、`Precedence: bulk|list|junk`、`Auto-Submitted`（`no` 以外）のどれかがあれば true にする。ヘッダーは DB に残らない（`raw_headers: null`）ので、同期の時点でしか分からないため。
- 新しいテーブル `importance_senders`（`id`, `mailbox_id`, `address`（小文字のメールアドレス）, `level`, `created_by`, `created_at`, `@@unique([mailbox_id, address])`）。差出人の記憶はメールボックス単位にする。個人メールなら本人だけ、共有メールならチームで共有される。

### 2. 判定ルール（純粋関数 `src/lib/importance.ts` の `classifyImportance`）

判定は**メールボックスの立場**で行う。共有メールには「自分」がいないので、「メールボックスのアドレスが To にある」「このメールボックスから差出人に送ったことがある」で見る。スレッドの段は、いちばん新しい受信メッセージで決める。

上から順に見て、最初に当たったものに決める:

| 順 | 条件 | 段 | 理由コード（画面の表示） |
|---|---|---|---|
| 1 | 差出人が `importance_senders` にある | 記憶した段 | `sender`（差出人の設定） |
| 2 | `is_bulk` が true | その他 | `bulk`（一斉配信） |
| 3 | 差出人のローカル部が自動送信らしい（noreply / no-reply / donotreply / mailer-daemon / postmaster / bounce / notification(s) / notify / newsletter など） | その他 | `automated`（自動送信） |
| 4 | 件名に「至急・緊急・大至急・本日中・今日中・urgent・asap」があり、CC だけで届いたのではない | 最重要 | `urgent`（至急の語） |
| 5 | CC だけで届いたのではなく、差出人が「返信したことのある相手」か「このスレッドでこちらから送信済み」 | 最重要 | `conversation`（やり取り中の相手） |
| 6 | CC だけで届いたのではなく、差出人が社内ドメイン | 最重要 | `internal`（社内から） |
| 7 | アドレスが CC にだけあり、To に無い | その他 | `cc`（CC で受信） |
| 8 | それ以外 | 重要 | `direct`（直接届いたメール） |

- 「CC だけで届いた」は、To に無く CC にだけある場合を指す。To にも CC にも無い場合（エイリアス転送や BCC）は直接届いたものとして扱う。エイリアスで受けたメールを不当に下げないため。
- 社内ドメインは、`users.email` とメールボックスのアドレスのドメインから作る。
- 手で変えたものは `importance_manual = true` にし、理由は `manual`（手で変更）にする。

### 3. 判定するタイミング（`src/lib/importance-server.ts`）

- `scoreThreadImportance(threadId)`: 新着を受け取るたびに呼ぶ。迷惑メールのスレッドと、手で変えたスレッドは飛ばす。呼び出し元は、受信を保存する 2 か所: `src/lib/mail/sync.ts` のメッセージ作成後と、`src/workers/sync.ts` の同じ場所。迷惑メール判定のあとに呼ぶ。送信（`src/lib/mail/deliver.ts`）では判定し直さない。「やり取り中」は、次の受信のときに効けば十分なため。
- `scorePendingThreads(limit)`: `importance_scored_at IS NULL` のスレッドを新しい順に処理する。`src/instrumentation.node.ts` の `tick()` から 1 回 200 件ずつ呼ぶ。`indexPendingThreads` と同じやり方。古いメールは `is_bulk` が無いので、ルール 2 を除いて判定する。
- 「返信したことのある相手」は、メールボックスの送信メッセージの `to_raw` / `cc_raw` から宛先の集合を作って調べる。埋め戻しの 1 回の処理の中では、集合をメールボックスごとにキャッシュする。
- `rememberSender(mailboxId, address, level, userId)`: `importance_senders` に upsert する。さらに、そのメールボックスで、その差出人から受信がある手動でないスレッドを、同じ段に揃える。

### 4. API

- `GET /api/threads`: 引数 `importance=high|normal|low` と `limit`（1〜200、既定 50）を足す。`buildThreadsWhere`（`src/lib/threads-filter.ts`）に `importance` を足す。items に `importance` と `importance_reason` を足す。`allOnThisPage` の判定は、固定の `PAGE_LIMIT` ではなくリクエストの limit で行う。
- `PUT /api/threads/[id]/importance`（新規）: `{ level, remember_sender }` を受ける。`threads/[id]/status` と同じく、閲覧権限で確認し、`logAudit`（`change_importance`）を残す。
- `POST /api/threads/bulk`: action `importance` を足す。`{ importance, remember_sender }` を受ける。`remember_sender` が true なら、各スレッドの受信の差出人を覚える。
- `GET /api/threads/[id]`: `importance`、`importance_reason`、`importance_manual` を返す。
- API トークンのドキュメント（`src/lib/api-docs.ts`）は threads を扱っていないので、変えない。

### 5. 画面

- **切り替え**: タブバーの右端に「時系列｜重要度」のボタンを置く。スマホでは、横スクロールするタブの外に固定し、いつでも 1 タップで押せるようにする。選んだモードは `localStorage`（`threads.view`）に残す。`SEMANTIC_KEY` と同じやり方。
- **対象のタブ**: すべて・未読・自分の担当・未対応・対応中。送信済み・下書き・迷惑メールと検索中は、いつもの時系列の一覧にし、切り替えボタンは隠す。
- **パネル**（`src/components/threads/ImportancePanels.tsx`）: 最重要 → 重要 → その他 の順に縦に並べる。見出しには色の点、名前、件数（`totalCount`）を出す。パネルごとに SWR のキーを分け（`importance=` 付き、limit 20）、「さらに表示」で limit を 20 ずつ増やして取り直す（最大 200。それより前は時系列の表示で見る）。実装時の変更: カーソルで続きを足す方式だと、`useSWRInfinite` のキーが `/api/threads` で始まらず、`refreshMail()` で取り直されないため。最重要と重要は開いた状態、その他は畳んだ状態で始める。開閉の状態は `localStorage` に残す。0 件のパネルには「ありません」と出す。
- **行の部品化**: いま `page.tsx` の中に約 200 行で書いてある行の JSX（モバイル用と PC 用）を、`src/components/threads/ThreadRow.tsx` に切り出す。時系列とパネルの両方で使う。
- **選択**: 範囲選択では、表示順に並べた `[最重要…, 重要…, その他…]` の読み込み済みの行を 1 本の配列として扱う。重要度モードでは「このビューの全 N 件を選択」を出さない。
- **再読み込み**: パネルのキーも `/api/threads` で始まるので、既存の `refreshMail()`（`/api/threads` で始まるキーをすべて取り直す）がそのまま使える。実装時の変更: `refreshList()` は作らなかった。
- **段の変更**:
  - 一括操作バーに「重要度」メニューを置く。「このメールだけ」と「差出人も今後この段に」の 2 組に、最重要にする／重要にする／その他にする を並べる（実装時の変更: チェックボックスの代わりに選択肢の組にした）。PC でもスマホでも、選んで 2 タップで動かせる。
  - スレッド詳細（`src/app/(app)/threads/[id]/page.tsx`）の見出しに、3 段の切り替えと同じチェックを置く。そばに判定理由（例「自動: やり取り中の相手」）を小さく出す。
- 行の `title` には判定理由を入れる。マウスを乗せると見える。

### 6. やらないこと

- AI による判定。差出人をドメイン単位で覚えること。覚えた差出人の一覧画面（別の段を選び直せば上書きできる）。
- 重要度によって通知を変えること。

---

## 実装手順（承認後、TDD で進める）

0. `node_modules/next/dist/docs/` で Route Handler（動的な `params`）の章を読む（AGENTS.md の指示）。本書を spec として保存する。
1. スキーマとマイグレーションを足し、`prisma generate` する。
2. `tests/unit/importance.test.ts` を先に書き、`classifyImportance` を実装する。表の 8 ルールとエイリアスの扱いを、それぞれ確かめる。
3. `importance-server.ts` を書き、同期の 2 か所と `tick()` につなぐ。同期でヘッダーから `is_bulk` を取る。
4. `threads-filter.ts` と API（一覧・詳細・新しい importance・bulk）を直す。`buildThreadsWhere` の importance 条件の単体テストを足す。
5. `ThreadRow.tsx` を切り出す。時系列の見た目が変わらないことを、既存の e2e で確かめる。
6. `ImportancePanels.tsx`、切り替えボタン、`refreshList()`、一括操作バーの「重要度」、詳細画面の切り替えを作る。
7. e2e を足す: `e2e/importance-view.spec.ts` と `importance-view.mobile.spec.ts`。各段に入るメールを seed する。確かめる内容は、切り替え、3 段の表示、件数、一括で段を移すこと、差出人の記憶、リロード後もモードが残ること。
8. 機能のコミットのあと、ドキュメントを別のコミットにする（このリポジトリの慣例）。新しい `docs/37_mail_importance.md` を書き、`00_index`、`03_frontend`、`05_api`、`06_database`、`08_email_integration`、`appendix_schema_reference` を更新する。

## 主なファイル

- 新規: `src/lib/importance.ts`、`src/lib/importance-server.ts`、`src/app/api/threads/[id]/importance/route.ts`、`src/components/threads/ThreadRow.tsx`、`src/components/threads/ImportancePanels.tsx`、マイグレーション、テスト、`docs/37_mail_importance.md`
- 変更: `prisma/schema.prisma`、`src/lib/mail/sync.ts`、`src/workers/sync.ts`、`src/instrumentation.node.ts`、`src/lib/threads-filter.ts`、`src/app/api/threads/route.ts`、`src/app/api/threads/[id]/route.ts`、`src/app/api/threads/bulk/route.ts`、`src/app/(app)/threads/page.tsx`、`src/app/(app)/threads/[id]/page.tsx`
- 流用: `buildThreadsWhere`、`indexPendingThreads` のやり方（`src/lib/semantic-search.ts`）、権限確認と `logAudit`（`threads/[id]/status/route.ts`）、`viewableThreadIds`（`src/lib/rbac.ts`）、`SenderAvatar`

## 確認

- `npm test`（vitest と typecheck）
- `npx playwright test e2e/importance-view.spec.ts e2e/importance-view.mobile.spec.ts`、それに一覧まわりの既存 e2e（`navigation`、`mail-search.mobile` など）
- `npm run dev` で手で確かめる: 切り替えが 1 タップで効くこと、埋め戻しのあと古いメールが段に分かれること、段を変えると即座に移ること、差出人を記憶させると同じ差出人の別スレッドも移ること、共有メールで別のユーザーにも同じ段に見えること。
- `scripts/measure-queries.mjs` で、`importance` 付きの一覧のクエリ時間を測る。遅ければ `threads(importance, last_message_at)` にインデックスを足す。
