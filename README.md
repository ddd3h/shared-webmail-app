<div align="center">

<img src="./docs/img/header.png" width="100%" alt="Shared Webmail App" />

# 📬 Shared Webmail App

**社内向け共有メール運用システム**

チームで1つのメールアカウントを共有し、

担当割り当て・ステータス管理・返信をシームレスに。

[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.4-3178C6?logo=typescript\&logoColor=white)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql\&logoColor=white)](https://www.postgresql.org/)
[![Prisma](https://img.shields.io/badge/Prisma-5-2D3748?logo=prisma)](https://www.prisma.io/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-3-06B6D4?logo=tailwindcss\&logoColor=white)](https://tailwindcss.com/)

</div>

<br />


## 概要

複数のスタッフが同一のメールアカウントを共有し、対応漏れを防ぐための社内ツールです。\
受信メールをスレッドとして管理し、担当者の割り当て・ステータス管理・返信を一元化します。

```
受信メール → スレッド自動生成 → 担当者割り当て → 返信 → クローズ
```

他にも同時編集機能やAI返信支援、Web Push通知など、チームでのメール対応を効率化する機能を多数搭載しています。

社内コミュニケーションツールMattermostとの連携や、Google連絡帳との同期も可能です。

<p align="center">
  <img src="https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/32/d7/41/32d741e2-d765-cefe-0d42-192a4f8c8505/icon.png/1200x630bb.png"
  width="10%"
  alt="Mattermost Logo"/>
  <img
    src="https://upload.wikimedia.org/wikipedia/commons/b/b7/Google_Contacts_logo.png"
    width="10%"
    alt="Google Contacts Logo"
  />
</p>


## 機能

| カテゴリ    | 機能                                            |
| ------- | --------------------------------------------- |
| **メール** | IMAP同期（差分取得）/ SMTP送信 / スレッド自動統合 / 添付ファイル      |
| **管理**  | 担当者割り当て / ステータス管理（未対応・対応中・完了） / アーカイブ         |
| **権限**  | 管理者・一般ユーザーのRBAC / メールボックスごとの閲覧・返信・担当変更権限      |
| **通知**  | Web Push通知（PWA・VAPID） / Mattermost転送（リンクプレビューはMattermost限定） |
| **認証**  | パスワード認証 / パスキー（Touch ID / Face ID / セキュリティキー） |
| **AI**  | OpenRouter経由でのAI返信文生成・校正                      |
| **その他** | 下書き自動保存 / Google連絡帳同期 / 監査ログ                  |


## デザイン

### PC版

<table>
  <tr>
    <td><img src="docs/img/pc_open.png" width="100%"></td>
    <td><img src="docs/img/pc_send.png" width="100%"></td>
  </tr>
  <tr>
    <td><img src="docs/img/pc_threads.png" width="100%"></td>
    <td><img src="docs/img/pc_compose.png" width="100%"></td>
  </tr>
</table>

### スマホ版

<table>
  <tr>
    <td align="center"><img src="docs/img/smt_home.png" width="100%"></td>
    <td align="center"><img src="docs/img/smt_mail.png" width="100%"></td>
    <td align="center"><img src="docs/img/smt_noti.jpg" width="100%"></td>
    <td align="center"><img src="docs/img/smt_prf.png" width="100%"></td>
  </tr>
</table>


## 技術スタック

```
┌─────────────────────────────────────────┐
│  Browser (PWA + Service Worker)         │
├─────────────────────────────────────────┤
│  Next.js 16  ·  React 18  ·  Tailwind   │
├─────────────────────────────────────────┤
│  Route Handlers  ·  Edge Middleware     │
├─────────────────────────────────────────┤
│  PostgreSQL 16  ·  Prisma ORM           │
├─────────────────────────────────────────┤
│  imapflow  ·  nodemailer  ·  web-push   │
└─────────────────────────────────────────┘
```

| 用途       | ライブラリ                                  |
| -------- | -------------------------------------- |
| フレームワーク  | Next.js 16 (App Router)                |
| DB / ORM | PostgreSQL 16 + Prisma 5               |
| セッション    | iron-webcrypto (AES-GCM sealed cookie) |
| IMAP受信   | imapflow                               |
| SMTP送信   | nodemailer                             |
| メール解析    | mailparser                             |
| 暗号化      | AES-256-GCM (Web Crypto API)           |
| Push通知   | web-push (VAPID)                       |
| パスキー     | @simplewebauthn                        |
| バリデーション  | zod                                    |
| テスト      | Vitest                                 |


## クイックスタート

### 前提

* Node.js 20+

* PostgreSQL 16

### 1. セットアップ

```bash
# 依存パッケージのインストール
npm install

# 環境変数の設定
cp .env.example .env
```

`.env` を編集して最低限以下を設定してください：

```env
DATABASE_URL="postgresql://your_user@localhost:5432/webmail_app?schema=public"
SESSION_SECRET="$(openssl rand -base64 48)"
ENCRYPTION_KEY_HEX="$(openssl rand -hex 32)"
```

### 2. DB初期化

```bash
# PostgreSQLにデータベースを作成
createdb webmail_app

# マイグレーション実行
npx prisma migrate dev

# 初期管理者ユーザーを作成
node prisma/seed.mjs
```

### 3. 起動

```bash
npm run dev
```

`npm run dev` は、**データベースも自動で起動**します（Docker が必要）。Ctrl+C で止めるとデータベースも止まります（データは残ります）。マイグレーションも自動で適用します。詳しくは [docs/11_setup_run_deploy.md](docs/11_setup_run_deploy.md)。

`http://localhost:3000` にアクセスし、以下でログイン：

```
Email:    admin@example.com
Password: admin1234
```


## 本番デプロイ

### 自動セットアップ（Ubuntu 22.04 / 24.04）

Node.js・PostgreSQL・Nginx・PM2・HTTPS（Let's Encrypt）まで一括で設定します。

```bash
sudo bash scripts/production-setup.sh
```

### 更新デプロイ

`main` に push すると、GitHub Actions がビルドして本番へ反映します（[docs/11_setup_run_deploy.md](docs/11_setup_run_deploy.md) の「本番デプロイ」）。

Actions が使えないときは、サーバーで次を実行します:

```bash
bash scripts/deploy.sh
# git pull → npm ci → prisma migrate deploy → npm run build → releases/ に置いて current を付け替え → pm2 reload
```


## 環境変数

| 変数名                   |  必須 | 説明                            |
| --------------------- | :-: | ----------------------------- |
| `DATABASE_URL`        |  ✅  | PostgreSQL接続URL               |
| `SESSION_SECRET`      |  ✅  | セッション暗号化キー（32文字以上）            |
| `ENCRYPTION_KEY_HEX`  |  ✅  | メールパスワード暗号化キー（64桁hex）         |
| `NEXT_PUBLIC_APP_URL` |  ✅  | アプリのURL（HTTPSならSecure Cookie） |
| `OPENROUTER_API_KEY`  |  —  | AI返信機能（管理画面でも設定可）             |
| `VAPID_PUBLIC_KEY`    |  —  | Web Push通知（管理画面で自動生成可）        |
| `MATTERMOST_BASE_URL` |  —  | Mattermost連携（管理画面でも設定可）       |
| `MATTERMOST_PREVIEW_ALLOWED_IPS` | — | MattermostのOGPプレビューを許可する送信元IP（空なら無効） |
| `CRON_SECRET`         |  —  | 定期同期エンドポイントの認証トークン            |

全変数の一覧は [`.env.example`](./.env.example) を参照してください。


## DBスキーマ変更

```bash
# 1. prisma/schema.prisma を編集
# 2. マイグレーション作成
npx prisma migrate dev --name <変更名>
# 3. クライアント再生成（migrate dev が内部で実行するが、明示的に実行することを推奨）
npx prisma generate
```

> **本番環境では必ず** **`migrate deploy`** **を使用してください。`migrate dev`** **はDBをリセットする場合があります。**


## npm スクリプト

```bash
npm run dev          # 開発サーバー（Hot Reload）。DBも自動で起動し、止めるとDBも止まる
npm run dev:nodb     # DBは自分で用意するとき（開発サーバーだけ起動）
npm run db:reset     # 開発用DBのデータをすべて消す（Docker のボリュームごと）
npm run build        # 本番ビルド
npm run start        # 本番サーバー起動
npm run test         # Vitestでテスト実行
npm run typecheck    # TypeScript型チェック
```


## ディレクトリ構成

```
webmail-app/
├── prisma/              # DBスキーマ・マイグレーション・シードデータ
├── public/              # Service Worker・PWAマニフェスト
├── scripts/
│   ├── production-setup.sh   # 本番初期セットアップ
│   └── deploy.sh             # 更新デプロイ（Actions から --release で呼ばれる）
├── src/
│   ├── app/             # Next.js App Router（画面・APIルート）
│   │   ├── (app)/       # 認証済みページ
│   │   └── api/         # Route Handlers
│   ├── components/      # 共通コンポーネント
│   └── lib/             # ビジネスロジック・ユーティリティ
│       └── mail/        # IMAP同期・SMTP送信
├── storage/
│   └── attachments/     # 添付ファイル保存先
└── docs/                # 設計ドキュメント
```

## データベースER図

![ER図](./docs/img/prisma-erd.svg)


## トラブルシューティング

**`The column 'xxx' does not exist`**

```bash
npx prisma migrate deploy  # 本番
npx prisma migrate dev     # 開発
npx prisma generate        # クライアント再生成
```

**`Can't reach database server`**

```bash
brew services start postgresql@16   # macOS
sudo systemctl start postgresql     # Linux
```

**Push通知が届かない**\
→ 管理画面 (`/admin/settings`) で VAPID鍵を生成・保存してください。

**AI返信ボタンが出ない**\
→ 管理画面でOpenRouter APIキーを設定してください。

<div align="center">

Built with Next.js · PostgreSQL · Prisma · Tailwind CSS

</div>
