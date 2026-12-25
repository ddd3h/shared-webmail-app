# 下書き保存機能

> 最終更新: 2026-05-18

---

## 概要

メール作成フォーム（`ComposeForm`）で入力中の内容を自動的にDBへ保存し、ブラウザを閉じても再開できる機能。  
デバウンス方式により、入力が止まってから1秒後にサーバーへ保存する。

---

## 関連ファイル

| ファイル | 役割 |
|---|---|
| `src/hooks/useDraft.ts` | 保存ロジック（デバウンス・API呼び出し・状態管理） |
| `src/components/ComposeForm.tsx` | UIからuseDraftを呼び出す |
| `src/components/DraftStatus.tsx` | 保存状態のステータスバー表示 |
| `src/app/api/drafts/route.ts` | GET（一覧）・POST（新規作成） |
| `src/app/api/drafts/[id]/route.ts` | GET（取得）・PUT（更新）・DELETE（削除） |

---

## 保存フロー

```
ユーザーが入力（宛先・件名・本文）
         ↓
saveDraft() — ComposeForm内
  現在のフィールド値（to/cc/bcc/subject/html_body/mailbox_id）を収集
         ↓
scheduleSave(data) — useDraft
  pendingRef.current = data   ← 最新データを上書き保持
  既存タイマーをクリア
  1000ms タイマーをセット
         ↓ (1秒間入力がなければ発火)
saveNow(data) — useDraft
  savingRef.current = true   ← 多重実行ブロック
  ┌ draftId なし → POST /api/drafts   → 新規作成 → draftId を state に保存
  └ draftId あり → PUT  /api/drafts/{id} → 上書き更新
  成功: status='saved', savedAt=現在時刻
  失敗: status='error'
  finally: savingRef.current = false
```

**デバウンス1000ms** が核心。連続入力中はタイマーが毎回リセットされるため、入力が止まった1秒後だけ実際のネットワーク通信が発生する。

---

## 初期ロード（下書き再開）

`ComposeForm` に `draftId` prop が渡された場合、マウント時に下書きを復元する。

```
マウント + draftId あり
         ↓
GET /api/drafts/{id}
         ↓
to_raw   → toChips 配列に変換・セット
cc_raw   → ccChips 配列に変換・セット
bcc_raw  → bccChips 配列に変換・セット
subject  → subject state にセット
mailbox_id → selectedMailbox にセット
html_body → エディタに流し込み（richContentRef も更新）
```

---

## 送信後の削除

```
onSend() 成功
         ↓
deleteDraft() → DELETE /api/drafts/{id}
draftId = null, status = 'idle'
         ↓
連絡先未登録チェック → onCancel() でフォームを閉じる
```

---

## コラボ編集モード（チームメール）

チームメールボックスで返信・作成する場合、Yjs による共有編集（WebSocket）が有効になる。  
このとき本文はコラボエンジンが管理するため、下書き保存から本文フィールドを除外する。

| 状態 | 保存される内容 |
|---|---|
| 共有の編集（`sharedEditor = false`） | to/cc/bcc/subject/html_body/text_body/mailbox_id |
| 共有の編集（`sharedEditor = true`） | to/cc/bcc/subject/mailbox_id のみ（本文は `draftPayload` で除く） |

共有の編集のときの本文は、Yjs の状態として `PUT /api/drafts/[id]/yjs` で別に保存する。サーバーは受け取った状態を保存済みの状態にマージする（順序によらず、2回送っても同じ）。

### 構成（`src/lib/collab/` と `src/hooks/`）

React に依存しない部分を、決まりごと（不変条件）を持つ関数・クラスに分けてある。`ComposeForm.tsx` は、これらを呼ぶだけ。

| ファイル | 役目 |
|---|---|
| `lib/collab/shared-meta.ts` | `SharedMeta`: 全員に同じに見せる設定（署名、署名の表示、添付の版）を `meta` マップに読み書きする。`resolveSignature` / `resolveSigVisible` は、何を表示するかを決める純粋関数 |
| `hooks/useSharedSignature.ts` | 署名の表示と選択。署名を書く経路は「共有の状態」と「人の選択」だけ。自分の署名（マウント時に取得）は予備と seed で、上書きはしない |
| `lib/collab/yjs-saver.ts` | `YjsSaver`: 変更の2秒後（打ち続けて8秒を超えたら、次の変更で即）に差分だけ保存。ページを離れるときは beacon。保存は、`attach` した文書と下書きの組にだけ送る（文書が入れ替わっても、古い文書の変更は古い下書きへ） |
| `hooks/useYjsSaver.ts` | `YjsSaver` を画面につなぐ（`pagehide`・タブを隠したときの保存） |
| `lib/collab/draft-seed.ts` | `pickCollabSeed`: 新しい共有の文書が何で始まるか（引き継いだ本文 → 古い下書きの HTML → 転送の本文） |

署名の決まりごと:
- 表示する署名は、共有の状態にあればそれ。なければ、下書きを作った人の署名（それも無ければ、選んだもの、自分の）。作った人が署名を持たないとき（`creator_signature` が `''`）は、だれも署名を seed しない。
- 保存済みの下書きを読めなかったときは、自分の署名を seed しない（作った人の署名がわからないため）。
- seed は、部屋（collab サーバー）が同期したあと（`sync` が true）か、3秒待っても繋がらなかったときだけ。
- 共有の編集から外れたとき（From を変えたとき）は、それまで表示していた署名と表示の有無を引き継ぐ。
- 共有の署名は、未設定のときだけ seed が書く。そのあとに書くのは、人が署名を選んだときだけ。
- だれの署名か（保存なし = 名前とアドレス、空で保存 = なし）は `lib/mail/signature.ts`、本文・署名・引用の並びは `lib/mail/compose-body.ts` が決める。メールのAPI（[36_api_tokens.md](./36_api_tokens.md)）も同じものを使う。
- APIが作った下書きは、共有メールでも `is_shared: false` で、本文は `html_body` だけにある。開いたときに、その本文で共有の文書を始める。`cc_raw` の `''` は「Cc なし」の意味で、元のメールの Cc を入れない。

参加者の印（「〇〇 が編集中」）は、Yjs の awareness から作る（`src/lib/collab-users.ts`）。awareness の `change` は、だれかのカーソルが動くたびに届く。つまり1文字打つたびに届く。参加者が変わったとき（人・名前・色）だけ親の ComposeForm に渡すので、打っても作成画面全体は描き直さない。共有メールの返信で14文字を IME で打ったとき、描き直しは 28 回から 0 回に減った。

---

## カーソルが先頭・行の頭へ飛んだときの記録

「IME で速く打っていると、カーソルが本文の一番最初へ飛ぶ」「下書きの保存中に打っていると、行の頭へ戻る」という報告がある（Mac の Chrome、共有メールの返信）。手元では再現できていないので、起きたときの様子を記録する。

- エディタの拡張 `JumpWatch`（`src/lib/editor-jump-watch.ts`）が、個人・共有どちらの本文でも、キャレットが本文の先頭（`kind: doc`）か行の頭（`kind: line`。段落の頭か改行の直後）へ戻ったのを見つける。折り返しで見た目だけ改行された行の頭は見分けない。
- 何を飛びとみなすかは純粋な関数 `classifyJump`（`src/lib/editor-jump.ts`）が決める。決まりは J1〜J5:
  - J1 doc が変わらず、クリック・タップ・カーソルを動かすキー（矢印、Home/End、Cmd/Ctrl のショートカット）の直後（0.8 秒）か、マウス・指が押されたまま（ドラッグ）か、エディタがクリックから作った選択（`pointer` の印）なら、わざと動かしたので飛びではない。報告の回数にも数えない。
  - J2 自分で打った変更（文字・Enter・範囲の打ち替え・行頭まで消す・段落をまとめる）は、古い位置を変更に合わせて対応付けた位置から測るので、飛びにならない。
  - J3 ここで打っていない変更（ほかの人・自分の別の窓・直前1秒に入力なし・フォーカスなし）で、カーソルのいた文字ごと消されたときは、もとの位置から測り、`deleted` の印を付ける。
  - J4 3つ以上戻って、行き先が本文の先頭か行の頭のときだけ報告する。
  - J5 doc が変わったのに、印も直前の入力もないときは `foreign` の印を付ける（エディタが作っていない DOM の変更を読み込んだ。拡張機能など）。
- 見つけると 1.5 秒待ち、前の 6 秒と後の 1.5 秒の出来事を `POST /api/diag/editor-jump` に送る。出来事は、キー・変換・入力の種類・選択の移動・トランザクション（印の名前、前後の位置）・エディタの作成と破棄に加えて、次のもの。
  - `mu`: エディタの DOM の変化。種類と名前だけ（`c` 文字が変わった、`+SPAN.クラス名` 足された（`:x` はエディタが作っていない部品）、`-P` 消えた、`@style` 属性）。文字や値は入れない。
  - `sv`: 下書きの保存と部屋への参加（`src/lib/editor-jump-ring.ts` の `noteDraftEvent`）。`ys`/`yo`/`ye` 共有の保存の送信・成功・失敗、`ds`/`do`/`de` 下書き（JSON）の保存、`id` 下書きに id が付いた、`join` 部屋に入った、`sync` 最初の同期、`idb` このブラウザの写しを読んだ。
- 報告は `v: 2`。開いたままの古いページから来る `v: 1`（`kind` なし）も受け取る。
- 送るのは 30 秒に1回まで、1ページで5回まで。サーバーも1人1時間30回まで。
- 打った文字は送らない。キーは Space・Enter・矢印などの名前だけで、それ以外は `char` にする。Cmd/Ctrl と一緒に押したアルファベットだけは、ショートカットとして文字を残す。`code` は送らない（IME 中はローマ字になるため）。サーバーも `isSafeDetail` で確かめ直し、合わないものは 400 にする。
- 記録はサーバーのログ（pm2 の out ログ）に `[editor-jump]` で始まる1行で出る。`ssh mymail 'grep "\[editor-jump\]" ~/.pm2/logs/shared-webmail-app-out-0.log'` で読む。形が合わずに受け取らなかった報告も `[editor-jump] rejected` で出る（合わなかった項目の場所だけで、値は出さない）。
- `jump.tags` の意味: `typing` は直前2秒に打鍵または変換があった、`nav` は矢印や Cmd/Ctrl のショートカットのすぐ後、`pointer` はクリックのすぐ後、`remote` はほかの人の編集で動いた、`undo` は取り消し、`range` は飛ぶ前が範囲の選択だった（変換中の文節など）、`deleted` と `foreign` は上の J3・J5。
- 2026-12-04 までの 24 件の読み: 約20件はドラッグ・クリック・Cmd+↑（いまは J1 で報告しない）。3件は、フォーカスのない Mac の Chrome で、印も入力もなく本文が置き換わり、それが同じ下書きを開いていた Safari に届いて、そちらのカーソルが先頭へ行った（`foreign` + `deleted` の形）。
- 2026-12-06 の1件（Mac の Firefox、個人メール、`v: 2`）で原因が分かった。下の「原因（Firefox）」を参照。
- テスト: `tests/unit/editor-jump-classify.test.ts`（J1〜J5 を、本番の記録の形と、全部の組み合わせで）、`tests/components/JumpWatch.test.ts`（本物のエディタで）、`tests/components/JumpWatch-collab.test.ts`（Y.Doc 2つ: ほかの人の変更はカーソルを対応付けどおりに動かすだけ）、`e2e/compose-typing.spec.ts`（保存の応答を 2.5 秒遅らせ、その間も打ち続ける。個人の新規・共有の新規・共有の返信。Chromium では飛ばない）。

### 原因（Firefox）: 変換中に文字を消すと、変換が行の頭へ移る

- 起きる操作: Mac の Firefox で、IME の変換中（確定前）に Backspace で文字を消し、そのまま続けて打つ・消す。下書きの保存とは関係がない。
- 見え方: 変換中の文字が行の頭（その行の文字のかたまりの先頭）へ移り、行の頭の文字を上書きする。もとの場所には、消す前の変換中の文字が残る。
- 仕組み:
  1. `prosemirror-view` 1.42.8 は、文字が消えただけの変更を「Backspace キーが押された」とみなし、キーの処理（`handleKeyDown`）を呼ぶ。変換中でも呼ぶ。
  2. Tiptap の Backspace の処理（`editor.commands.first(...)`）は、何もしないときも空のトランザクションを出す。
  3. このとき ProseMirror の持つ本文はまだ消す前のものなので、画面の文字を消す前の文字で書き直す（`nodeValue` の代入）。続いて消したあとの文字でもう一度書き直す。
  4. Firefox は、変換中の文字の場所を、その文字のかたまり（テキストノード）の中の範囲として持っている。かたまりの文字が丸ごと代入されると、範囲は先頭（0）へつぶれる。
  5. 次の打鍵で、Firefox は先頭から前の変換の長さだけを置き換える。これが「行の頭へ飛ぶ」。
- 本番の記録（2026-12-06）: 変換が 6 文字から 5 文字に減った次の打鍵で、キャレットが 41 から 12 へ、次に 11 へ動いた（行の頭 8 + 変換の長さ 4、3）。Firefox で同じ操作をまねると、同じ形になる。
- 直し方: `prosemirror-view` を 1.42.9 にした（`package.json` の `overrides`）。1.42.9 は、変換中にキーの処理を呼ばない。`overrides` は、Tiptap が 1.42.9 以上を使うようになったら外す。
- テスト: `tests/components/ime-shrink.test.ts`（変換中の文字を消しても、エディタがその行の文字を書き直さない。1.42.8 では失敗する）。

---

## 状態一覧（DraftStatus）

| status | 意味 |
|---|---|
| `idle` | 入力待ち（まだ何も打っていない） |
| `dirty` | 未保存の変更あり（打ってから保存が始まるまで） |
| `saving` | 保存中（API通信中） |
| `saved` | 保存完了（`savedAt` に時刻が入る） |
| `error` | 保存失敗（5 秒後に自動で再試行する） |

---

## 既知のバグ・課題

| 重大度 | 場所 | 内容 |
|---|---|---|
| 高 | `ComposeForm.tsx:201` | 送信成功後の `deleteDraft()` が連絡先確認ダイアログより先に実行されるが、送信は成功済みのため実害なし（許容） |
| 中 | `useDraft.ts:70` | 高速入力時に `pendingRef` が上書きされ続け、中間の変更がサーバーに届かない可能性がある（デバウンス仕様上の許容範囲） |
| 低 | `useDraft.ts` | PUT レスポンスに更新後の body が含まれないが、フロントは使用していないため実害なし |
