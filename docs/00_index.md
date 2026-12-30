# 共有メールワークスペース — ドキュメント索引

> 最終更新: 2026-12-24
> 対象リポジトリ: `webmail-app`
> 対象ブランチ: main（作成時点）

---

## 目次

| ファイル | タイトル | 内容概要 |
|---|---|---|
| [01_overview.md](./01_overview.md) | プロジェクト概要 | 目的・アーキテクチャ・技術スタック・データフロー |
| [02_directory_structure.md](./02_directory_structure.md) | ディレクトリ構成 | 主要ディレクトリの責務・配置ルール |
| [03_frontend.md](./03_frontend.md) | フロントエンド | 画面一覧・App Router構成・状態管理 |
| [04_backend.md](./04_backend.md) | バックエンド | Route Handlers構成・サーバー責務分離 |
| [05_api.md](./05_api.md) | API仕様 | 全エンドポイント一覧・リクエスト/レスポンス詳細 |
| [06_database.md](./06_database.md) | データベース | Prismaスキーマ・全モデル定義・ER図 |
| [07_auth_session_security.md](./07_auth_session_security.md) | 認証・セッション・セキュリティ | iron-webcrypto・AES-GCM・RBAC |
| [08_email_integration.md](./08_email_integration.md) | メール連携 | IMAP受信・SMTP送信・スレッド統合 |
| [09_pwa_push.md](./09_pwa_push.md) | PWA・Push通知 | Service Worker・VAPID・購読フロー |
| [10_environment_variables.md](./10_environment_variables.md) | 環境変数 | 全変数一覧・必須/任意・使用箇所 |
| [11_setup_run_deploy.md](./11_setup_run_deploy.md) | セットアップ・起動・デプロイ | ローカル起動手順・本番ビルド |
| [12_testing_and_quality.md](./12_testing_and_quality.md) | テスト・品質 | Vitest・lint・型チェック |
| [13_known_issues_and_todos.md](./13_known_issues_and_todos.md) | 既知の課題・TODO | 未実装箇所・リスク・優先度 |
| [14_change_guide.md](./14_change_guide.md) | 変更ガイド | 画面追加・API追加・DB変更時の手順 |
| [15_draft_saving.md](./15_draft_saving.md) | 下書き保存機能 | デバウンス保存の仕組み・コラボ連携・既知バグ一覧 |
| [16_spam_detection.md](./16_spam_detection.md) | 迷惑メール検出システム | 検出パイプライン・MLモデル・ブロックリスト・既知の制限 |
| [17_shared_calendar.md](./17_shared_calendar.md) | 共有カレンダー | 共有カレンダーの予定・購読・連携 |
| [18_work_management.md](./18_work_management.md) | 勤怠・給与・業務報告 | 勤怠・給与明細・業務報告・年末調整の連携 |
| [19_expenses.md](./19_expenses.md) | 経費申請・立替金の返金 | 経費申請・自家用車・交通費・承認・返金・出張との紐付け |
| [20_business_trips.md](./20_business_trips.md) | 出張申請 | 出張申請・日当/加算金・承認・経費との紐付け・APIトークン |
| [21_payments.md](./21_payments.md) | 支払・振込申請 | 取引先への振込申請・承認・支払 |
| [22_zengin_transfers.md](./22_zengin_transfers.md) | 全銀振込 | 受取口座・給与/経費/支払の一括振込・全銀データ |
| [23_org_and_evaluations.md](./23_org_and_evaluations.md) | 組織・権限・人事評価 | 部署・役職・承認者・経理/人事担当・人事評価 |
| [24_security.md](./24_security.md) | セキュリティ | 接続元・ログイン・セッション・2段階認証・攻撃分析・インシデント対応 |
| [25_todos.md](./25_todos.md) | ToDo（個人） | 個人のやること・共有メールでメンバーのToDoを見る・カレンダー表示・権限・通知 |
| [35_zero_trust.md](./35_zero_trust.md) | ゼロトラスト | 考え方・このアプリの診断・セッション切れ→ログイン・パスワードの入れ直し・権限の穴の修正・残り |
| [37_mail_importance.md](./37_mail_importance.md) | 重要度モード | メール一覧を最重要・重要・その他の3段に分ける表示・判定のルール・手での変更と差出人の記憶 |
| [38_feature_access.md](./38_feature_access.md) | アカウントごとの機能セット | 使える画面のまとまり（すべて/メールと予定表/メールのみ/カスタム）・権限との関係・画面/APIの止め方・管理画面・APIトークン |
| [39_design_system.md](./39_design_system.md) | 画面の見た目の決まり | 考え方・画面の骨格・色の名前・部品の一覧・直すときに確かめること |
| [36_api_tokens.md](./36_api_tokens.md) | APIトークン | 許可するアクセス（スコープ）を選んで発行・失効・経費と出張とメールのエンドポイント・メールの署名と送信の決まり・経費と出張の紐付け・入口での扱い |
| [40_sso.md](./40_sso.md) | 社内アプリのSSO | このアプリのアカウントで社内アプリにログインする（OpenID Connect）・登録・つなぎ方・利用できる人・ログアウトの通知 |
| [27_mobile.md](./27_mobile.md) | スマホ表示の方針 | 隠して必要なときに出す・シート・丸い「＋」・画面ごとの見え方 |
| [28_profile.md](./28_profile.md) | プロフィール | 個人情報・受取口座・セキュリティ・APIトークン・通知・メール署名を1か所に |
| [29_demo_data.md](./29_demo_data.md) | デモデータ | テストサーバー用のサンプルデータの入れ方・消し方 |
| [30_semantic_search.md](./30_semantic_search.md) | 意味検索 | Embedding を使った「意味検索」・設定・しくみ・デメリット |
| [32_admin_console.md](./32_admin_console.md) | 管理画面 | 管理の画面構成・セキュリティの4項目・DBの取り方の最適化・安全のための修正 |
| [33_freee.md](./33_freee.md) | freee連携 | 支払い済みのお金の動きをfreeeに取引として送る（設定・送信・失敗時の扱い） |
| [31_notifications.md](./31_notifications.md) | 通知 | お知らせの一覧（受信箱）・ベルの数・プッシュ設定のプロフィールへの移動 |
| [26_caching.md](./26_caching.md) | キャッシュの考え方 | Next.js 16 の Cache Components・`use cache`・何をキャッシュするか |
| [34_autoflow.md](./34_autoflow.md) | オートフロー | 固定報酬・控除・通知の自動化 |
| [33_freee.md](./33_freee.md) | freee連携 | 支払い済みのお金の動きをfreeeに取引として送る |

### 付録

| ファイル | 内容 |
|---|---|
| [appendix_routes_inventory.md](./appendix_routes_inventory.md) | 全APIルートとファイルパス対照表 |
| [appendix_schema_reference.md](./appendix_schema_reference.md) | Prismaモデル詳細リファレンス |
| [appendix_dependencies.md](./appendix_dependencies.md) | 依存パッケージ一覧・用途 |

---

## 実装の入口

- `docs/01_overview.md`: システム全体像
- `docs/05_api.md`: API一覧
- `docs/06_database.md`: データベース
- `docs/24_security.md`: セキュリティ
- `docs/36_api_tokens.md`: APIトークン（スコープ・エンドポイント・監査・エラー）

---

## 最初に読むべき順番

1. **[01_overview.md](./01_overview.md)** — システム全体像の把握（必読）
2. **[02_directory_structure.md](./02_directory_structure.md)** — コード配置の理解
3. **[06_database.md](./06_database.md)** — データモデルの把握（改修前必読）
4. **[07_auth_session_security.md](./07_auth_session_security.md)** — 認証・権限の理解
5. **[05_api.md](./05_api.md)** — 実装済みAPIの全量把握
6. **[08_email_integration.md](./08_email_integration.md)** — メール処理の詳細
7. **[11_setup_run_deploy.md](./11_setup_run_deploy.md)** — ローカル環境の構築

---

## 変更時に更新すべきドキュメント一覧

| 変更内容 | 更新すべきドキュメント |
|---|---|
| 新規API追加 | 05_api.md、appendix_routes_inventory.md |
| DBスキーマ変更 | 06_database.md、appendix_schema_reference.md |
| 新規画面追加 | 03_frontend.md |
| プロフィール画面・プロフィールAPI変更 | 28_profile.md、03_frontend.md、24_security.md（セキュリティ項目）、05_api.md |
| APIトークン・スコープ追加変更 | 36_api_tokens.md、28_profile.md、05_api.md、appendix_routes_inventory.md、`src/lib/api-docs.ts` |
| 経費・出張・経費と出張の紐付け変更 | 19_expenses.md、20_business_trips.md、36_api_tokens.md（トークンAPI） |
| 認証・権限ロジック変更 | 07_auth_session_security.md、24_security.md |
| 環境変数追加 | 10_environment_variables.md |
| メール処理変更 | 08_email_integration.md |
| Push通知変更 | 09_pwa_push.md |
| デプロイ手順変更 | 11_setup_run_deploy.md |
| 依存パッケージ追加/変更 | appendix_dependencies.md |
| スマホ表示の方針変更 | 27_mobile.md |
| 色・部品・画面の骨格の変更 | 39_design_system.md、03_frontend.md |

---

## 更新時チェック項目

- 各 `.md` の先頭に最終更新日を記載すること
- 実装と乖離したドキュメントが生まれた場合は「要確認」または「2026-XX-XX 時点では未更新」と明記すること
- 推測で内容を埋めないこと
