# 画面の見た目の決まり

> 最終更新: 2026-12-24

全部の画面が同じ見た目と使い方になるように、色・部品・並べ方を1か所で決めています。新しい画面を作るとき、今ある画面を直すときは、ここにある部品と色の名前を使ってください。決めた経緯は[設計書](superpowers/specs/2026-12-24-ui-redesign-design.md)にあります。

## 考え方

1. **線で区切る。** 一覧や設定の項目は、箱（カード）に入れずに細い線で分けます。
2. **影は、浮いているものだけ。** メニュー、ダイアログ、一時的な通知だけに影を付けます。
3. **色には役目がある。** 灰色と墨が基本です。青は「未読」「フォーカス」「リンク」だけ、赤・黄・緑は状態だけに使います。
4. **状態は色だけで伝えない。** 印の形か文字を必ず添えます（`StatusMark`）。
5. **主なボタン（墨色）は1画面に1つ。** ほかは線だけのボタンにします。

## 画面の骨格

| 画面の幅 | メニュー | メール |
|---|---|---|
| 1200px以上 | 左に216px | 開いていないときは一覧だけを画面いっぱいに。開くと一覧（384px）と本文を横に並べる |
| 1024〜1199px | 左に216px | 一覧と本文は別の画面 |
| 768〜1023px | 左にアイコンだけ（56px） | 一覧と本文は別の画面 |
| 767px以下 | 下のバーと「メニュー」のシート | 一覧と本文は別の画面 |

- メニューは `src/components/nav/Sidebar.tsx`（PC）と `src/components/nav/MobileNav.tsx`（スマホ）です。項目は `src/components/nav/items.ts` にまとめてあり、両方で同じものを使います。
- 一覧が画面いっぱいのとき、幅1024px以上では1行に全部を並べ、それ未満と、本文が横にあるときは2段にします（`threads/ThreadRow.tsx` の `wide`）。幅が変わっても見ていた行を動かさないのは `threads/KeepPlace.tsx` です。
- 余白と最大幅は `src/components/Main.tsx` が付けます。メールとカレンダーだけは画面の端まで使います。
- プロフィールと管理は、左に項目、右に内容を置きます。
- ログインやパスワード再設定など、メニューのない画面は `src/components/OutsideShell.tsx` に入れます。

## 色

色は `src/app/globals.css` の `@theme` に、役目の名前で定義しています。`bg-gray-100` や `text-blue-600` のような色そのものの名前は使いません。

| 名前 | 使う所 |
|---|---|
| `panel` | 画面と部品の地の色（白） |
| `side` | メニュー、補足の枠、行に触れたときの色 |
| `soft` | 選んでいる項目、控えめな印 |
| `line` / `edge` | 区切りの線 / 入力欄やボタンの線 |
| `ink` / `ink-2` / `ink-3` | 主な文字 / 普通の文字 / 補足の文字 |
| `primary` | 主なボタン |
| `mark` | 未読、フォーカス、リンク |
| `alert` / `wait` / `ok` | 失敗や削除 / 待ちや注意 / 完了 |

`alert`・`wait`・`ok` には、薄い地の色（`-soft`）と線の色（`-line`）があります。

例外は2つです。共有メールボックスの小さな丸は、メールボックスごとに色を変えます（`threads/ThreadRow.tsx`）。攻撃分析の棒グラフは6種類の色を使います（`security/AttackAnalyticsPanel.tsx`）。グラフの色は、色の見え方が違う人にも隣どうしを見分けられる並びを選んでいるので、変えるときは確かめ直してください。

## 部品

クラス（`src/app/globals.css` の `@utility`）:

| クラス | 使う所 |
|---|---|
| `btn` + `btn-primary` / `btn-secondary` / `btn-danger` / `btn-success` / `btn-ghost` | ボタン。`btn-sm` を足すと小さくなる |
| `rows` / `row` | 線で区切った一覧と、その1行 |
| `input` / `select` / `label` | 入力欄と、その名前 |
| `badge` | 小さな印。色は `bg-ok-soft text-ok` のように足す |
| `card` | 線で囲った面。ほかと切り離して見せるときだけ使う |

コンポーネント:

| 部品 | 場所 | 使う所 |
|---|---|---|
| `Icon` | `ui/Icon.tsx`（形は `ui/icons.ts`） | アイコン。絵文字は使わない |
| `PageHeader` | `ui/PageHeader.tsx` | 画面の名前、一言の説明、主な操作 |
| `Tabs` | `ui/Tabs.tsx` | 画面の中の項目の切り替え |
| `Segmented` | `ui/Segmented.tsx` | 同じものの見方の切り替え（日／週／月） |
| `FilterPills` | `ui/FilterPills.tsx` | 一覧の絞り込み |
| `StatusMark` | `ui/StatusMark.tsx` | 状態（印の形と文字） |
| `ApplicationRow` | `ui/ApplicationRow.tsx` | 経費・出張・振込申請の1件 |
| `UserAvatar` | `UserAvatar.tsx` | アプリの利用者のプロフィール画像（Mattermostの画像。なければ頭文字）。担当者・既読の人・アカウントメニューで使う |
| `SenderAvatar` | `SenderAvatar.tsx` | 差出人のアイコン（会社のロゴや写真。なければ頭文字）。メールの一覧ではPC・スマホの両方に出す |
| `Menu` | `ui/Menu.tsx` | 「⋯」などから開くメニュー。スマホでは下からのシート、PCでは窓の外に出ない位置に開く |
| `ConfirmDialog` / `AlertDialog` | `ui/Dialog.tsx` | 実行の前の確認 / お知らせ |
| `Notice` / `Empty` | `ui/Notice.tsx` / `ui/Empty.tsx` | 結果の知らせ / 中身がないとき |
| `Modal` | `Modal.tsx` | 入力のダイアログ（スマホでは下からのシート）。下のボタンの列には `work/ui.tsx` の `modalFooter` を使う |
| `FoldCard` | `mobile/FoldCard.tsx` | 設定の1項目。PCは線で区切って並べ、スマホは見出しを押して開く |

場所は `src/components/` からの位置です。

## 直すときに確かめること

- 幅 360・768・1024・1200・1440px で、横にはみ出さないこと。
- 押す場所が、スマホで高さ40px以上あること（[27_mobile.md](27_mobile.md)）。
- キーボードだけで操作でき、フォーカスの青い枠が見えること。
- `space-y-*` の中に `fixed` の要素を直接置くと、下に余白が付いて位置がずれます。`m-0!` を付けてください（`Modal` は対応済みです）。

## テスト

`e2e/navigation.spec.ts`（左のメニュー）、`e2e/mail-split.spec.ts`（一覧と本文の横並び）、`e2e/no-tab-scrollbar.spec.ts`（タブの列にスクロールバーを出さない）、`e2e/screens.mobile.spec.ts`（スマホの各画面）。
