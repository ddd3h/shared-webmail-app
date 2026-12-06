# セットアップ・起動・デプロイ

> 最終更新: 2026-04-12

---

## 前提ツール

| ツール | バージョン | 備考 |
|---|---|---|
| Node.js | 20以上（推奨） | `package.json` の `@types/node: ^20.12.7` より |
| PostgreSQL | 16 | `prisma/schema.prisma` で `postgresql` 指定 |
| npm | 付属のものを使用 | yarn / pnpm は未確認 |
| ts-node | ^10.9.2 | Worker起動に必要（devDependencies） |

---

## ローカル開発セットアップ手順

### 1. リポジトリのクローン・依存関係インストール

```bash
cd webmail-app
npm install
```

### 2. PostgreSQL を起動

```bash
# Homebrew（macOS）の場合
brew services start postgresql@16

# または直接起動
pg_ctl start
```

### 3. データベース作成

```bash
createdb webmail_app
```

### 4. 環境変数の設定

```bash
cp .env.example .env  # .env.example が存在しない場合は手動作成
```

`.env` に以下を設定（[10_environment_variables.md](./10_environment_variables.md) 参照）:

```env
DATABASE_URL="postgresql://your_user@localhost:5432/webmail_app?schema=public"
SESSION_SECRET="ランダムな32文字以上の文字列"
ENCRYPTION_KEY_HEX="64桁の16進文字列"
ENCRYPTION_KEY_VERSION="v1"
NEXT_PUBLIC_APP_URL="http://localhost:3000"
```

鍵の生成:
```bash
# SESSION_SECRET
openssl rand -base64 32

# ENCRYPTION_KEY_HEX
openssl rand -hex 32
```

### 5. DBマイグレーション実行

```bash
npx prisma migrate dev
```

### 6. 初期データ投入（管理者ユーザー作成）

```bash
node prisma/seed.mjs
# → admin@example.com / admin1234 が作成される
```

テストサーバーに、全機能の例になるデータをまとめて入れるには `npm run seed:demo`（詳しくは [29_demo_data.md](29_demo_data.md)）。

### 7. 開発サーバー起動

```bash
npm run dev
# → http://localhost:3000 でアクセス可能
```

**データベースも一緒に起動します**（`scripts/with-db.mjs`）。

1. `.env` の `DATABASE_URL` を読み、接続先が `localhost` で、まだ何も動いていなければ、`docker-compose.dev.yml` で PostgreSQL を起動します（ユーザー・パスワード・DB名・ポートは `DATABASE_URL` のとおり）。
2. 未適用のマイグレーションを適用し（`prisma migrate deploy`）、Prisma クライアントを最新にします（`prisma generate`。`git pull` のあとに「Unknown argument」と出るのを防ぎます）。
3. 開発サーバーを起動します。**Ctrl+C で止めると、起動したDBも止まります**（データは Docker のボリュームに残るので、次回は続きから）。

- すでに自分で PostgreSQL を動かしている（`localhost:5432` が応答する）ときや、接続先が別のホストのときは、何も起動せず、止めもしません。別の端末で `npm run seed:demo` を流しても、動いているDBをそのまま使い、止めません。
- Docker が使えないときは、その旨を表示して止まります。自分で PostgreSQL を用意する場合は `npm run dev:nodb`（または `DEV_DB=off npm run dev`）。
- データを全部消してやり直すには `npm run db:reset`。`DATABASE_URL` のパスワードを変えたあとは、一度これで作り直してください（既存のボリュームは最初のパスワードのままです）。
- 新しいDBは、`prisma/migrations` だけで全部の表が作られます。過去に `prisma db push` で足した表（`sessions`・`login_logs`）や列（`drafts.quote_*`）が履歴に無かったので、`20261027120000_create_sessions_if_missing` と `20261027130000_sync_missing_schema` で補っています（どちらも「無ければ作る」だけなので、既存のDBには何も起きません）。履歴が `schema.prisma` とずれていないかは、空のDBに `prisma migrate deploy` をしてから `prisma migrate diff --from-url <DB> --to-schema-datamodel prisma/schema.prisma --script` で確認できます（出るのは検索用の trgm インデックスだけが正常）。
- 本番用の `docker-compose.yml` とは別のもの（別のプロジェクト名・ボリューム）です。互いに影響しません。

### 8. 動作確認

1. `http://localhost:3000` にアクセス
2. `admin@example.com` / `admin1234` でログイン
3. `/admin/settings` からメールアカウントを設定
4. 接続テストを実行
5. 手動同期を実行してメールを取得

---

## npm スクリプト一覧

| スクリプト | コマンド | 説明 |
|---|---|---|
| 開発サーバー | `npm run dev` | Hot reload付き開発サーバー |
| 本番ビルド | `npm run build` | Next.jsの本番ビルド |
| 本番起動 | `npm run start` | ビルド済みアプリを起動 |
| IMAP同期Worker | `npm run worker:sync` | IMAP同期バックグラウンドプロセス |
| SMTP送信Worker | `npm run worker:send` | SMTP送信バックグラウンドプロセス |
| Mattermostスタブ | `npm run worker:mattermost` | スタブ（未実装） |
| Pushスタブ | `npm run worker:push` | スタブ（未実装） |
| テスト | `npm run test` | Vitest（1回実行） |
| テスト監視 | `npm run test:watch` | Vitest（ウォッチモード） |
| Prisma generate | `npm run prisma:generate` | Prismaクライアント再生成 |
| Prisma migrate | `npm run prisma:migrate` | DBマイグレーション（dev） |

---

## 本番ビルド・起動

```bash
# 1. ビルド
npm run build

# 2. 起動
npm run start
```

- `npm run build` は `scripts/build.mjs` を通して、Node のメモリ上限を 1536MB にして `next build` を実行します。型チェック（`Running TypeScript ...`）に約800MBが要り、メモリの小さいサーバーでは Node の標準の上限（約490MB）を超えて `JavaScript heap out of memory` / `Failed to type check` で止まるためです。別の上限にしたいときは `NODE_OPTIONS=--max-old-space-size=2048 npm run build` のように指定します（指定があればそれを使います）。
- 本番サーバー（RAM 1GB）ではビルドしません。GitHub Actions がビルドして送ります（下の「本番デプロイ」）。

## 本番デプロイ

`main` に push すると、GitHub Actions（`.github/workflows/deploy.yml`）が次のとおりに反映します。かかるのは数分です。

1. サーバーの `.env` から `NEXT_PUBLIC_*` の行だけを読みます。画面に埋め込む値は、サーバーの `.env` の1か所で決まります。管理画面で変えた値も、次のデプロイで画面に届きます。
2. GitHub のマシン（Ubuntu 24.04、Node 22。サーバーと同じ組み合わせ）で `npm run build` を実行します。
3. `.next/standalone` を tar にしてサーバーへ送ります。サーバーの作業ツリーは、`git merge --ff-only` でその commit に合わせます。GitHub 側で履歴が書き換わっていて fast-forward できないときは、`public/`（管理画面で替えたアイコン）だけ退避し、残りを作業ツリーごとその commit に合わせます。
4. サーバーで `bash scripts/deploy.sh --release <sha>` を実行します。順番は次のとおりです。
   1. `prisma migrate deploy` を実行します。失敗したら、ここで止まります。
   2. 送られた版を `releases/<sha>/` に展開し、サーバーの `public/`（管理画面で替えたアイコンを含む）を上書きします。
   3. `current` を `releases/<sha>` に付け替えて、`pm2 reload` します。
   4. `http://127.0.0.1:3000/api/health` が 200 を返すまで、最大60秒待ちます（このマシンの中からの呼び出しだけに答えます）。返らなければ、前の版に戻して失敗します（Actions が赤になります）。
   5. 古い版を消します。動いている版を含めて3つ残します。

置き場所（`APP_ROOT` の中）:

| 場所 | 中身 |
|---|---|
| `current` | いま動いている版へのリンク。pm2 は `current/server.js` を起動します |
| `releases/<sha>/` | ビルド済みの版 |
| `.env`、`storage/`、`public/` | これまでどおり。版をまたいで使います |
| `node_modules/` | Prisma CLI と共同編集（y-websocket）のため。`package-lock.json` が変わったときだけ `npm ci` します |

前の版に戻すとき（サーバーで）:

```bash
cd ~/shared-webmail-app
ls -t releases                       # 新しい順
ln -sfn releases/<前の版> current
pm2 reload ecosystem.config.cjs --update-env
```

DB のマイグレーションは戻りません。戻す版が新しい列を知らなくても困らないかを確かめてから戻してください。

Actions が使えないとき（サーバーでビルドする予備の道）:

```bash
cd ~/shared-webmail-app && bash scripts/deploy.sh
```

ビルドに10分ほどかかり、その間はアプリが重くなります。

- 新しい仕組みでの最初のデプロイでは、pm2 の起動パスが `.next/standalone/server.js` から `current/server.js` に変わるため、プロセスを作り直します（数秒止まります）。
- 最初のデプロイが済んだ後、`.next/` は使わなくなります（1.5GB ほど）。戻す予備として残してあるので、落ち着いたら手で消してください。

本番環境では以下も別途起動が必要:
```bash
# IMAP同期（バックグラウンド）
npm run worker:sync &

# SMTP送信（バックグラウンド）
npm run worker:send &
```

> **注意**: `src/instrumentation.node.ts` により、Next.jsサーバー起動時にもIMAPバックグラウンドループが起動する。Worker と重複するため、本番では Worker を使い instrumentation 側を無効化することを検討すること。

---

## Cronジョブ設定

定期同期を外部Cronで行う場合:

```bash
# crontab（5分おき）
*/5 * * * * curl -H "Authorization: Bearer your-secret" http://localhost:3000/api/cron/sync
```

Vercel の場合（`vercel.json`）:
```json
{
  "crons": [{ "path": "/api/cron/sync", "schedule": "*/5 * * * *" }]
}
```

---

## Docker / Compose

**現時点ではDocker/docker-compose.ymlが存在しない**（コード上で確認不可）。コンテナ化が必要な場合は以下を参考に作成すること:

- Node.js 20ベースのイメージ
- PostgreSQL 16コンテナ
- `storage/attachments/` をボリュームマウント
- 環境変数はシークレット管理ツールから注入

---

## DBスキーマ変更時の手順

```bash
# 1. prisma/schema.prisma を編集

# 2. migrationを作成・適用
npx prisma migrate dev --name <変更名>

# 3. Prismaクライアントを再生成
npx prisma generate

# 4. 開発サーバーを再起動（古いクライアントがメモリキャッシュされるため）
```

本番環境での migration:
```bash
npx prisma migrate deploy  # productionではdevではなくdeployを使用
```

---

## よくある起動失敗ポイント

### PostgreSQL接続エラー

```
PrismaClientInitializationError: Can't reach database server
```

→ `brew services start postgresql@16` でPostgreSQLを起動する。`DATABASE_URL` のユーザー名・DB名を確認する。

### Prismaクライアントが古い

```
Unknown field 'xxx' in select
```

→ `npx prisma generate` を実行してから開発サーバーを再起動する。

### セッションが機能しない

→ `SESSION_SECRET` が設定されているか確認する。

### メールパスワード復号エラー

```
ENCRYPTION_KEY_HEX must be 32 bytes hex
```

→ `ENCRYPTION_KEY_HEX` が64桁の16進文字列（`openssl rand -hex 32` で生成）であることを確認する。

### Push通知が届かない

→ `app_settings` テーブルに VAPID鍵が設定されているか確認する。管理画面から生成・保存すること。

---

## 更新時チェック項目

- Node.js や PostgreSQL のバージョン要件が変わった場合は「前提ツール」テーブルを更新すること
- スクリプトが追加された場合は `npm スクリプト一覧` テーブルを更新すること
- Docker 設定が追加された場合は「Docker/Compose」節を更新すること
