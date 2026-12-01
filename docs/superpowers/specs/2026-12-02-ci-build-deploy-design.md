# GitHub Actions でビルドして本番へ送るデプロイ 設計

日付: 2026-12-02

## 目的

本番サーバー（`ssh mymail`、RAM 960MB）の上でビルドするのをやめる。

いまの問題:

- ビルドに10分ほどかかる（2026-12-01 の実行は 10分6秒）。
- ビルド中は `next build` がメモリを取り合うので、動いているアプリが重くなる。
- ビルドが途中で失敗すると、`.next/standalone` が半端な状態で残る。

新しい流れ:

- `main` に push したら、GitHub Actions でビルドする。
- できたものを tar にしてサーバーへ送る。
- サーバーは、版ごとのフォルダを切り替えて `pm2 reload` するだけにする。

## ユーザーが決めたこと

- やり方は A（Actions でビルドし、成果物を送って版を切り替える）。Docker 化はしない。
- 反映の入口は、これまでどおり `main` への push。

## 前提（2026-12-02 にサーバーで確かめた値）

| 項目 | サーバー | Actions |
|---|---|---|
| OS | Ubuntu 24.04.4 LTS | `ubuntu-24.04` |
| glibc | 2.39 | 2.39 |
| CPU | x86_64 | x86_64 |
| Node | 22.22.2 | `actions/setup-node` の `22` |

ネイティブのもの（Prisma のエンジン `debian-openssl-3.0.x`、`onnxruntime-node`、`leveldown`）は、この組み合わせならそのまま動く。

## 範囲外

- Docker 化。
- ステージング環境。
- サーバーの nginx、Postgres、pm2 の設定の変更（`ecosystem.config.cjs` の起動パスは変える）。
- Actions の上で e2e テストを流すこと。ビルドの中の型チェックだけが関門になる。

## 1. 置き場所

サーバーの `~/shared-webmail-app`（= `APP_ROOT`）の中を、次のように使う。

```
~/shared-webmail-app/
  .env                 # 唯一の設定。これまでどおり
  storage/             # 添付など。これまでどおり
  public/              # 管理画面で替えた PWA アイコンを含む。これまでどおり
  node_modules/        # Prisma CLI と y-websocket のため。これまでどおり
  prisma/ scripts/ …   # git の作業ツリー。これまでどおり
  releases/<sha>/      # 新しい: ビルド済みの版（standalone の中身）
  current -> releases/<sha>   # 新しい: 動いている版へのリンク
```

- `ecosystem.config.cjs` の `script` を `current/server.js` に変える。`cwd` は `APP_ROOT` のまま。
- `.gitignore` に `/releases/` と `/current` を足す。
- 古い版は、新しいほうから3つを残して消す。動いている版は必ず残す。

## 2. 起動フォルダに頼っている箇所を直す

standalone の `server.js` は、起動すると `process.chdir(__dirname)` を呼ぶ。Node はリンクをたどった実体のパスを `__dirname` にするので、`cwd` は `releases/<sha>` になる。

これに頼っている箇所を、どちらも `APP_ROOT`（`src/lib/app-root.ts`）を使うように直す。

| ファイル | いまの動き | 直したあと |
|---|---|---|
| `src/instrumentation.node.ts` | `cwd` が `.next/standalone` で終わるときだけ、2つ上をプロジェクトのルートとみなす | `APP_ROOT` を使う |
| `src/lib/env-file.ts` | `process.cwd()/.env` に書く（= `.next/standalone/.env`） | `APP_ROOT/.env` に書く |

後者は、いまもある不具合の修正を兼ねる。いまは管理画面で保存した値（`NEXT_PUBLIC_*` を含む）が `.next/standalone/.env` に入り、次のビルドで根の `.env` に上書きされて消える。

`src/lib/embedding-local.ts` のモデルのキャッシュ（`cwd/storage/models`）も版ごとに消えるので、`APP_ROOT` に寄せる。

## 3. Actions（`.github/workflows/deploy.yml`）

ジョブは1つで、`ubuntu-24.04` で動かす。

1. `actions/checkout` の後に、`actions/setup-node`（`node-version: 22`、`cache: npm`）を使う。
2. 既存の secrets（`DEPLOY_SSH_KEY`、`DEPLOY_HOST`、`DEPLOY_USER`、`APP_DIR`）で ssh を準備する。
3. サーバーの `.env` から `^NEXT_PUBLIC_` の行だけを読み、`$GITHUB_ENV` に入れる。
   - 値の元はサーバーの `.env` の1か所のままにする。そのため、管理画面で変えた値もビルドに届く。
   - 値は画面のコードにそのまま埋め込まれる公開の値なので、ログに出ても構わない。それでも echo はしない。
4. `npm ci` の後に `npx prisma generate` と `npm run build` を実行する（`postbuild` も含む）。
   - DB には繋がない。ビルドが DB を要するかは、計画の最初の作業で確かめる。要るなら、ビルドの時だけ空の Postgres をサービスとして立てる。
5. `.next/standalone` に `.env` があれば消す。サーバーの `.env` は `--env-file-if-exists` で読むので不要。
6. `.next/standalone` を `release.tar.gz` にまとめ、`scp` でサーバーの `APP_ROOT/releases/.incoming-<sha>.tar.gz` へ送る。
7. ssh で `bash scripts/deploy.sh --release <sha>` を実行する。

並行の扱い:

- `concurrency: deploy-main` を `cancel-in-progress: false` に変える。サーバーで切り替えている途中で止まると危ないため、後から来たものは待たせる。

## 4. サーバー側（`scripts/deploy.sh --release <sha>`）

順番に実行し、どこかで失敗したら止める（`set -euo pipefail`）。止まっても、`current` は前の版のまま動き続ける。

1. `git pull --ff-only origin main` でコードを合わせる。`HEAD` が `<sha>` でなければ止める。
   - `git reset --hard` は使わない。サーバーの作業ツリーには、管理画面で替えたアイコン（`public/`）の変更があるため。
2. `package-lock.json` が前回の `npm ci` より新しいときだけ、`npm ci` を実行する（いまと同じ印のファイルを使う）。
3. `npx prisma generate` と `npx prisma migrate deploy` を実行する。いまと違い、マイグレーションの失敗では止める。
4. `releases/.incoming-<sha>.tar.gz` を `releases/<sha>/` に展開する（すでにあれば消してから展開する）。
5. `APP_ROOT/public/` を `releases/<sha>/public/` へ上書きでコピーする。管理画面で替えたアイコンを残すため。
6. `current` を `releases/<sha>` に付け替える。`ln -sfn` で別名のリンクを作ってから `mv -T` で置き換え、途中の状態を作らない。
7. `pm2 reload ecosystem.config.cjs --update-env` の後に `pm2 save` を実行する。
8. `http://127.0.0.1:3000/api/health` が 200 を返すまで、最大60秒待つ（このマシンの中からの呼び出しだけに答える。`/login` は curl だとロボット扱いで 127.0.0.1 がブロックされるため）。
   - 返らなければ、`current` を前の版へ戻して reload し、失敗で終える（Actions が赤になる）。
9. 古い版を消す（§1 のとおり3つ残す）。

### 最初の1回

いまの `ecosystem.config.cjs` は `.next/standalone/server.js` を起動している。新しい `ecosystem.config.cjs` は git で届くので、手順7の reload で起動パスが `current/server.js` に変わる。

reload では起動パスの変更が反映されないことがある。そのため、pm2 の `script path` が `current/server.js` でなければ、`pm2 delete` の後に `pm2 start` を実行する。ここでは数秒止まる。最初の1回だけ起きる。

切り替えた後の `.next/` は、使わなくなる（1.5GB ほど）。ただしスクリプトでは消さない。戻すときの予備として、手で消す。

### サーバーでビルドする予備の道

`bash scripts/deploy.sh`（引数なし）は、サーバーの上でビルドする。Actions が使えないときのためで、次の順に実行する。

1. いまと同じようにビルドする。
2. `.next/standalone` を `releases/local-<日時>/` へコピーする。
3. 上の手順5〜9を実行する。

`bash scripts/deploy.sh main` の書き方も残す。

## 5. 文書

- `docs/11_setup_run_deploy.md`: デプロイの節を書き直す。中身は、流れ、置き場所、戻し方（`ln -sfn releases/<前の sha> current` の後に `pm2 reload`）、予備の道、最初の1回の注意。
- `README.md`: `deploy.sh` の説明を合わせる。
- `ecosystem.config.cjs` の冒頭のコメントを直す。

## 6. 確かめ方

ローカル:

- `npm test` と型チェック。
- `env-file` が `APP_ROOT/.env` に書くことの単体テスト。
- `bash -n scripts/deploy.sh` と `shellcheck`（入っていれば）。
- standalone を手元で `releases/x` に置き、`current` リンク経由で起動する。共同編集のサーバーが立ち上がること（`[collab]` のログ）と、`/login` が 200 を返すことを確かめる。

本番（push は、ユーザーに聞いてから行う）:

- `gh run watch` で、Actions が緑になり、時間が短くなったことを確かめる。
- サーバーで次を確かめる。
  - `readlink current` が新しい sha を指している。
  - pm2 の `script path` が `current/server.js` になっている。
  - `curl 127.0.0.1:3000/api/health` が 200 を返す。
  - `pm2 logs` に `[collab]` の起動が出ている。
  - 管理画面で替えたアイコンが、そのまま残っている。
- 本番へは、このマシンから curl しない（ボット判定でアドレスがブロックされるため）。
