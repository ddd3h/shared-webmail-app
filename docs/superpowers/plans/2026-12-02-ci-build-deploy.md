# Actions でビルドして本番へ送るデプロイ Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `main` への push で、GitHub Actions がビルドし、できたものを本番（`ssh mymail`）へ送って版を切り替える。サーバーではビルドしない。

**Architecture:** Actions（ubuntu-24.04, Node 22）が `npm run build` し、`.next/standalone` を tar にして `APP_ROOT/releases/.incoming-<sha>.tar.gz` へ送る。サーバーの `scripts/deploy.sh --release <sha>` は次の順に動く: マイグレーション → 展開 → `public/` を上書き → `current` リンクの付け替え → `pm2 reload` → ヘルスチェック（だめなら前の版に戻す）→ 古い版の掃除。起動フォルダに頼るコードは `APP_ROOT` に寄せる。

**Tech Stack:** GitHub Actions, bash, pm2, Next.js 16（standalone）, Prisma 5, vitest

**Spec:** `docs/superpowers/specs/2026-12-02-ci-build-deploy-design.md`

## Global Constraints

- サーバー: Ubuntu 24.04.4, glibc 2.39, x86_64, Node 22.22.2。Actions は `runs-on: ubuntu-24.04` と `node-version: 22` にする。
- `APP_ROOT` はサーバーで `/home/ddd3h/shared-webmail-app`。版は `APP_ROOT/releases/<名前>/`、動いている版は `APP_ROOT/current`（相対リンク `releases/<名前>`）。
- pm2 のアプリ名は `shared-webmail-app`。`ecosystem.config.cjs` の `script` は `current/server.js`、`cwd` は `__dirname` のまま、`node_args: '--env-file-if-exists=.env'` のまま。
- 古い版は、動いている版を含めて3つ残す（`KEEP_RELEASES=3`）。
- ヘルスチェックは `http://127.0.0.1:3000/login` が 200。2秒おきに30回（最大60秒）。
- サーバーの作業ツリーで `git reset --hard` は使わない。`public/` にある管理画面のアイコンの変更を消してしまうため。
- このマシンから本番の URL へ curl しない。本番の確認は `ssh mymail` の中から行う。
- `main` への push は本番デプロイになる。ユーザーに聞かずに push しない。`scripts/deploy.sh` をサーバーで手で動かさない。
- `next upgrade` は実行しない。ローカルの `npm run build` が `SecurityFatalError`（Next の更新のすすめ）で止まったときは、同じコマンドをもう一度実行すると先へ進む。
- テストは関係するものだけを流す（`npm test` は単体テストと型チェック。e2e 全体は流さない）。
- コミットの末尾: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`

## Review Focus

1. **同じ sha をもう一度デプロイする（Actions の re-run）。** 動いている版のフォルダを消してから展開してはいけない。別の名前で展開すること。→ Task 2 のテスト「同じ sha の re-run」。
2. **新しい仕組みでの最初のデプロイで、ヘルスチェックが落ちる。** `current` がまだ無いので、前の版として `.next/standalone` に戻すこと。→ Task 2 のテスト「最初の1回で落ちたら .next/standalone に戻す」。
3. **管理画面で替えた PWA アイコンが、git の元のアイコンに戻る。** サーバーの `public/` を、展開した版へ上書きすること。→ Task 2 のテスト「切り替え」。
4. **サーバーの `.env` の値が引用符付き（`NEXT_PUBLIC_APP_URL="https://…"`）。** `$GITHUB_ENV` に引用符ごと入ると、URL が壊れる。→ Task 3 の sed と、その確認の手順。
5. **APP_ROOT が無い環境で standalone を起動する（Docker など）。** 共同編集のサーバーの場所が、これまでどおり解決できること。→ Task 1 のテスト「app-root の後ろ向き互換」。

---

### Task 1: 起動フォルダに頼るコードを APP_ROOT に寄せ、storage をビルドに入れない

**Files:**
- Modify: `src/lib/app-root.ts`
- Modify: `src/instrumentation.node.ts:175-185`
- Modify: `src/lib/env-file.ts:4`
- Modify: `src/lib/embedding-local.ts:21`
- Modify: `next.config.js`（`outputFileTracingExcludes`）
- Test: `tests/unit/app-root.test.ts`（新規）、`tests/unit/env-file.test.ts`（新規）

**Interfaces:**
- Produces: `resolveAppRoot(env: string | undefined, cwd: string): string`（`src/lib/app-root.ts` から export）。`APP_ROOT` はこれまでどおり export する。

- [ ] **Step 1: 失敗するテストを書く**

`tests/unit/app-root.test.ts`:

```ts
// @vitest-environment node
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { resolveAppRoot } from '@/lib/app-root';

describe('resolveAppRoot', () => {
  it('APP_ROOT があればそれを使う', () => {
    expect(resolveAppRoot('/srv/app', '/srv/app/releases/abc')).toBe('/srv/app');
  });
  it('APP_ROOT が無く、cwd が .next/standalone なら2つ上（後ろ向き互換）', () => {
    expect(resolveAppRoot(undefined, path.join('/srv/app', '.next', 'standalone'))).toBe('/srv/app');
  });
  it('APP_ROOT が無ければ cwd（開発サーバー）', () => {
    expect(resolveAppRoot(undefined, '/home/me/app')).toBe('/home/me/app');
    expect(resolveAppRoot('', '/home/me/app')).toBe('/home/me/app');
  });
});
```

`tests/unit/env-file.test.ts`:

```ts
// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let root: string;
let elsewhere: string;
const prevRoot = process.env.APP_ROOT;
const prevCwd = process.cwd();

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'approot-'));
  elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'cwd-'));
  fs.writeFileSync(path.join(root, '.env'), 'A="1"\nNEXT_PUBLIC_APP_URL="https://old.example"\n');
  process.env.APP_ROOT = root;
  process.chdir(elsewhere); // standalone の server.js は cwd を自分のフォルダに変える
  vi.resetModules();
});
afterEach(() => {
  process.chdir(prevCwd);
  if (prevRoot === undefined) delete process.env.APP_ROOT; else process.env.APP_ROOT = prevRoot;
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(elsewhere, { recursive: true, force: true });
});

describe('writeEnvValues', () => {
  it('cwd ではなく APP_ROOT の .env を書き換える', async () => {
    const { writeEnvValues } = await import('@/lib/env-file');
    writeEnvValues({ NEXT_PUBLIC_APP_URL: 'https://new.example', B: 'x' });
    const text = fs.readFileSync(path.join(root, '.env'), 'utf8');
    expect(text).toContain('NEXT_PUBLIC_APP_URL="https://new.example"');
    expect(text).toContain('A="1"');
    expect(text).toContain('B="x"');
    expect(fs.existsSync(path.join(elsewhere, '.env'))).toBe(false);
  });
});
```

- [ ] **Step 2: 失敗を確かめる**

Run: `npx vitest run tests/unit/app-root.test.ts tests/unit/env-file.test.ts`
Expected: FAIL。`resolveAppRoot` が export されていない。`.env` が `elsewhere` に書かれる。

- [ ] **Step 3: 実装する**

`src/lib/app-root.ts` を、次の内容に置き換える:

```ts
import path from 'path';

// The project root: .env, storage/, public/ and the full node_modules live here.
// Next.js standalone's server.js calls process.chdir(__dirname) at startup, so process.cwd() is the build folder
// (releases/<sha> behind the `current` link in production, or .next/standalone) instead of the project root.
// Production sets APP_ROOT in .env, which node --env-file-if-exists loads before that chdir.
export function resolveAppRoot(env: string | undefined, cwd: string): string {
  if (env && env.trim()) return path.resolve(env);
  const standalone = path.join('.next', 'standalone');
  return cwd.endsWith(standalone) ? path.resolve(cwd, '..', '..') : cwd;
}

export const APP_ROOT = resolveAppRoot(process.env.APP_ROOT, process.cwd());
```

`src/instrumentation.node.ts` の collab の箇所（いまの `Promise.all([import('node:path'), import('@/lib/collab/embedded')])...`）を、次のように置き換える:

```ts
if (!g.__collabStarted) {
  g.__collabStarted = true;
  // The standalone build's minimal node_modules lacks y-websocket; it is resolved from the project root (APP_ROOT).
  Promise.all([import('@/lib/app-root'), import('@/lib/collab/embedded')]).then(([{ APP_ROOT }, { startEmbeddedCollab }]) => {
    startEmbeddedCollab(APP_ROOT);
  }).catch(e => console.error('[collab] failed to start:', e));
}
```

`src/lib/env-file.ts`:

```ts
import * as fs from 'fs';
import * as path from 'path';
import { APP_ROOT } from '@/lib/app-root';

// The one .env of the app, in the project root. Not process.cwd(): the standalone server runs from the build folder,
// and a .env written there is lost at the next deploy.
const ENV_PATH = path.join(APP_ROOT, '.env');
```

ファイルの残りは変えない。

`src/lib/embedding-local.ts:21`:

```ts
    tf.env.cacheDir = cfg.cacheDir || path.join(APP_ROOT, 'storage', 'models');
```

`import { APP_ROOT } from '@/lib/app-root';` を足す。`path` の import はすでにある。

`next.config.js` の `outputFileTracingExcludes` に、全部の route を対象とするキーを足す:

```js
  outputFileTracingExcludes: {
    '/api/**/*': [
      './node_modules/onnxruntime-node/bin/napi-v6/darwin/**/*',
      './node_modules/onnxruntime-node/bin/napi-v6/win32/**/*',
      './node_modules/onnxruntime-web/**/*',
    ],
    // attachments, avatars and models live in APP_ROOT/storage at run time; tracing copied all of them (1GB+) into the build
    '/*': ['./storage/**/*'],
  },
```

- [ ] **Step 4: テストを通す**

Run: `npx vitest run tests/unit/app-root.test.ts tests/unit/env-file.test.ts tests/unit/embedding-local.test.ts`
Expected: PASS

- [ ] **Step 5: ビルドに storage が入らないことを確かめる**

Run: `npm run build 2>&1 | tail -3; ls .next/standalone`（`SecurityFatalError` で止まったら、もう一度実行する）
Expected: ビルドが成功する。`.next/standalone` に `storage` が無い。

`storage` が残る場合は、キーを `'**'` に変えて同じ確認をする。どちらで通ったかを報告に書く。

- [ ] **Step 6: 全体を確かめてコミットする**

Run: `npm test`
Expected: 全部 PASS、型チェックも通る。

```bash
git add src/lib/app-root.ts src/instrumentation.node.ts src/lib/env-file.ts src/lib/embedding-local.ts next.config.js tests/unit/app-root.test.ts tests/unit/env-file.test.ts
git commit -m "起動フォルダではなく APP_ROOT を使う（共同編集・管理画面の .env 書き込み・モデルのキャッシュ）。storage をビルドに入れない

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 2: deploy.sh を「版の切り替え」にする

**Files:**
- Modify: `scripts/deploy.sh`（全体を置き換える）
- Modify: `ecosystem.config.cjs`
- Modify: `.gitignore`
- Test: `tests/unit/deploy-script.test.ts`（新規）

**Interfaces:**
- Produces: `bash scripts/deploy.sh --release <40桁の sha>`。呼ぶ前に、作業ツリーの `HEAD` が `<sha>` で、`releases/.incoming-<sha>.tar.gz` があること。終了コードは、成功が 0、失敗が 0 以外。
- Produces: 環境変数 `KEEP_RELEASES`、`HEALTH_URL`、`HEALTH_TRIES`（テストと手動の調整用）。

- [ ] **Step 1: 失敗するテストを書く**

`tests/unit/deploy-script.test.ts`:

```ts
// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// scripts/deploy.sh を一時フォルダで動かす。git / npx / npm / pm2 / curl / sleep は PATH の先頭に置いた偽物で、呼ばれた引数を calls.log に残す。
const SCRIPT = path.resolve(__dirname, '../../scripts/deploy.sh');
const SHA = 'a'.repeat(40);
let dir: string;
let bin: string;
let log: string;

const stub = (name: string, body: string) => {
  const p = path.join(bin, name);
  fs.writeFileSync(p, `#!/usr/bin/env bash\necho "${name} $*" >> "${log}"\n${body}\n`);
  fs.chmodSync(p, 0o755);
};
const jlist = (execPath: string) => JSON.stringify([{ name: 'shared-webmail-app', pm2_env: { pm_exec_path: execPath } }]);
const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');
const link = () => fs.readlinkSync(path.join(dir, 'current'));

function release(name: string, marker = name) {
  const d = path.join(dir, 'releases', name);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'server.js'), `// ${marker}\n`);
  return d;
}
function tarball(sha: string, marker: string) {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'rel-'));
  fs.writeFileSync(path.join(src, 'server.js'), `// ${marker}\n`);
  fs.mkdirSync(path.join(src, 'public'));
  fs.writeFileSync(path.join(src, 'public', 'icon-192.png'), 'git-icon');
  fs.writeFileSync(path.join(src, 'public', 'sw.js'), 'new-sw');
  execFileSync('tar', ['-czf', path.join(dir, 'releases', `.incoming-${sha}.tar.gz`), '-C', src, '.']);
  fs.rmSync(src, { recursive: true, force: true });
}
function run(args: string[], env: Record<string, string> = {}) {
  return spawnSync('bash', [path.join(dir, 'scripts', 'deploy.sh'), ...args], {
    cwd: dir, encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_PM2_JLIST: jlist(`${dir}/current/server.js`), ...env },
  });
}

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-')));
  bin = path.join(dir, '.stubs');
  log = path.join(dir, 'calls.log');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.copyFileSync(SCRIPT, path.join(dir, 'scripts', 'deploy.sh'));
  fs.writeFileSync(path.join(dir, '.env'), 'X=1\n');
  fs.writeFileSync(path.join(dir, 'package-lock.json'), '{}');
  fs.mkdirSync(path.join(dir, 'node_modules'));
  const stamp = path.join(dir, 'node_modules', '.install_stamp');
  fs.writeFileSync(stamp, '');
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(stamp, later, later);
  fs.mkdirSync(path.join(dir, 'public'));
  fs.writeFileSync(path.join(dir, 'public', 'icon-192.png'), 'admin-icon');
  fs.mkdirSync(path.join(dir, 'releases'));
  stub('git', `[[ "$1" == rev-parse ]] && echo "\${STUB_HEAD:-${SHA}}"; exit 0`);
  stub('npx', `[[ "$*" == *"migrate deploy"* && -n "\${STUB_MIGRATE_FAIL:-}" ]] && exit 1; exit 0`);
  stub('npm', 'exit 0');
  stub('pm2', `[[ "$1" == jlist ]] && echo "\${STUB_PM2_JLIST}"; exit 0`);
  stub('curl', `printf '%s' "\${STUB_HEALTH:-200}"`);
  stub('sleep', 'exit 0');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('deploy.sh --release', () => {
  it('切り替え: 展開し、管理画面のアイコンを残し、current を付け替えて reload する', () => {
    release('old');
    fs.symlinkSync('releases/old', path.join(dir, 'current'));
    tarball(SHA, 'new');
    const r = run(['--release', SHA]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(link()).toBe(`releases/${SHA}`);
    expect(fs.readFileSync(path.join(dir, 'current', 'server.js'), 'utf8')).toContain('new');
    expect(fs.readFileSync(path.join(dir, 'current', 'public', 'icon-192.png'), 'utf8')).toBe('admin-icon');
    expect(fs.readFileSync(path.join(dir, 'current', 'public', 'sw.js'), 'utf8')).toBe('new-sw');
    expect(fs.existsSync(path.join(dir, 'releases', `.incoming-${SHA}.tar.gz`))).toBe(false);
    const c = calls();
    expect(c).toContain('npx prisma generate');
    expect(c).toContain('npx prisma migrate deploy');
    expect(c).toContain('pm2 reload ecosystem.config.cjs --update-env');
    expect(c).toContain('pm2 save');
    expect(c).not.toContain('pm2 delete');
    expect(c).not.toContain('npm run build');
    expect(c).not.toContain('npm ci');
  });

  it('pm2 が古い起動パス（.next/standalone）なら作り直す', () => {
    tarball(SHA, 'new');
    const r = run(['--release', SHA], { STUB_PM2_JLIST: jlist(`${dir}/.next/standalone/server.js`) });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const c = calls();
    expect(c).toContain('pm2 delete shared-webmail-app');
    expect(c.indexOf('pm2 delete')).toBeLessThan(c.indexOf('pm2 start ecosystem.config.cjs'));
    expect(c).not.toContain('pm2 reload');
  });

  it('pm2 にまだアプリが無ければ start する', () => {
    tarball(SHA, 'new');
    const r = run(['--release', SHA], { STUB_PM2_JLIST: '[]' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(calls()).toContain('pm2 start ecosystem.config.cjs');
    expect(calls()).not.toContain('pm2 delete');
  });

  it('ヘルスチェックが通らなければ前の版に戻して失敗する', () => {
    release('old');
    fs.symlinkSync('releases/old', path.join(dir, 'current'));
    tarball(SHA, 'new');
    const r = run(['--release', SHA], { STUB_HEALTH: '502' });
    expect(r.status).not.toBe(0);
    expect(link()).toBe('releases/old');
    expect(calls().match(/pm2 reload/g)?.length).toBe(2);
    expect(calls()).not.toContain('pm2 save');
  });

  it('最初の1回で落ちたら .next/standalone に戻す', () => {
    fs.mkdirSync(path.join(dir, '.next', 'standalone'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.next', 'standalone', 'server.js'), '// before\n');
    tarball(SHA, 'new');
    const r = run(['--release', SHA], { STUB_HEALTH: '502', STUB_PM2_JLIST: jlist(`${dir}/.next/standalone/server.js`) });
    expect(r.status).not.toBe(0);
    expect(link()).toBe('.next/standalone');
  });

  it('マイグレーションが失敗したら切り替えない', () => {
    release('old');
    fs.symlinkSync('releases/old', path.join(dir, 'current'));
    tarball(SHA, 'new');
    const r = run(['--release', SHA], { STUB_MIGRATE_FAIL: '1' });
    expect(r.status).not.toBe(0);
    expect(link()).toBe('releases/old');
    expect(calls()).not.toContain('pm2 reload');
  });

  it('作業ツリーの HEAD が違えば何もしない', () => {
    tarball(SHA, 'new');
    const r = run(['--release', SHA], { STUB_HEAD: 'b'.repeat(40) });
    expect(r.status).not.toBe(0);
    expect(fs.existsSync(path.join(dir, 'releases', SHA))).toBe(false);
    expect(calls()).not.toContain('prisma');
  });

  it('sha の形が違えば止める', () => {
    const r = run(['--release', 'abc']);
    expect(r.status).not.toBe(0);
    expect(calls()).toBe('');
  });

  it('同じ sha の re-run: 動いている版を消さず、別の名前で展開する', () => {
    release(SHA, 'running');
    fs.symlinkSync(`releases/${SHA}`, path.join(dir, 'current'));
    tarball(SHA, 'again');
    const r = run(['--release', SHA]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(link()).not.toBe(`releases/${SHA}`);
    expect(link().startsWith(`releases/${SHA}-`)).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'current', 'server.js'), 'utf8')).toContain('again');
  });

  it('古い版は、動いている版を含めて3つ残す', () => {
    const base = Date.now() / 1000 - 1000;
    for (let i = 1; i <= 5; i++) {
      const d = release(`r${i}`);
      fs.utimesSync(d, base + i, base + i);
    }
    fs.symlinkSync('releases/r1', path.join(dir, 'current'));
    tarball(SHA, 'new');
    const r = run(['--release', SHA]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const left = fs.readdirSync(path.join(dir, 'releases')).filter(n => !n.startsWith('.')).sort();
    expect(left).toEqual([SHA, 'r4', 'r5'].sort());
  });

  it('package-lock.json が新しいときだけ npm ci する', () => {
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(path.join(dir, 'node_modules', '.install_stamp'), old, old);
    tarball(SHA, 'new');
    const r = run(['--release', SHA]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(calls()).toContain('npm ci');
  });
});
```

- [ ] **Step 2: 失敗を確かめる**

Run: `npx vitest run tests/unit/deploy-script.test.ts`
Expected: FAIL。いまの deploy.sh は `--release` を知らない。

- [ ] **Step 3: `scripts/deploy.sh` を置き換える**

```bash
#!/usr/bin/env bash
# =============================================================================
#  Shared Mail Workspace — デプロイ・更新スクリプト
#
#  使い方:
#    bash scripts/deploy.sh --release <sha>   # GitHub Actions がビルドして送った版に切り替える（ふだんの道）
#    bash scripts/deploy.sh                   # このサーバーでビルドして切り替える（Actions が使えないときの予備）
#    bash scripts/deploy.sh main              # ブランチを切り替えてから、このサーバーでビルドする
#
#  版は releases/<名前>/ に置き、current がいま動いている版を指す（pm2 は current/server.js を起動する）。
#  手で戻す: ln -sfn releases/<前の版> current && pm2 reload ecosystem.config.cjs --update-env
# =============================================================================

set -euo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
BLUE='\033[0;34m'; CYAN='\033[0;36m'; BOLD='\033[1m'; RESET='\033[0m'

ok()   { echo -e "${GREEN}✔${RESET}  $*"; }
info() { echo -e "${BLUE}ℹ${RESET}  $*"; }
warn() { echo -e "${YELLOW}⚠${RESET}  $*"; }
err()  { echo -e "${RED}✘${RESET}  $*" >&2; exit 1; }
step() { echo -e "\n${BOLD}${CYAN}▸ $*${RESET}"; }
hr()   { echo -e "${CYAN}$(printf '─%.0s' {1..60})${RESET}"; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(dirname "$SCRIPT_DIR")"
APP_NAME=shared-webmail-app
KEEP_RELEASES="${KEEP_RELEASES:-3}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/login}"
HEALTH_TRIES="${HEALTH_TRIES:-30}"   # 2秒おき

MODE=local
SHA=""
BRANCH=""
case "${1:-}" in
  --release)
    MODE=release
    SHA="${2:-}"
    [[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || err "--release には40桁の commit sha を渡してください（受け取った値: '${SHA}'）"
    ;;
  "") ;;
  -*) err "知らない引数です: $1" ;;
  *) BRANCH="$1" ;;
esac

hr
echo -e "${BOLD}  Shared Mail Workspace — デプロイ（${MODE}）${RESET}"
echo "  $(date '+%Y-%m-%d %H:%M:%S')"
hr

cd "$APP_DIR"
[[ -f .env ]] || err ".env が見つかりません。先に production-setup.sh を実行してください"
mkdir -p releases

# ── コード ───────────────────────────────────────────────────────────────────
step "コードを確かめています..."
if [[ "$MODE" == release ]]; then
  HEAD_SHA="$(git rev-parse HEAD)"
  [[ "$HEAD_SHA" == "$SHA" ]] || err "作業ツリーが ${SHA} ではありません（いまは ${HEAD_SHA}）。先に git merge --ff-only ${SHA} を実行してください"
  ok "コードは ${SHA}"
elif [[ -n "$BRANCH" ]]; then
  git fetch origin
  git checkout "$BRANCH"
  git pull --ff-only origin "$BRANCH"
  ok "ブランチ「${BRANCH}」に切り替えて pull しました"
else
  git pull --ff-only origin "$(git branch --show-current)"
  ok "pull しました"
fi

# ── 依存パッケージ（Prisma CLI と y-websocket のため。アプリ本体は版の中の node_modules を使う）──
step "npm パッケージを確かめています..."
if [[ ! -d node_modules || package-lock.json -nt node_modules/.install_stamp ]]; then
  npm ci
  touch node_modules/.install_stamp
  ok "npm ci 完了"
else
  ok "パッケージは最新です（スキップ）"
fi

# ── Prisma ───────────────────────────────────────────────────────────────────
step "Prisma クライアントとマイグレーション..."
npx prisma generate
npx prisma migrate deploy || err "マイグレーションに失敗しました。切り替えずに止めます（動いている版はそのまま）。手で確かめる: npx prisma migrate status"
ok "マイグレーション完了"

# ── 版を用意する ─────────────────────────────────────────────────────────────
CURRENT_TARGET="$(readlink current 2>/dev/null || true)"
if [[ "$MODE" == release ]]; then
  step "送られてきた版を展開しています..."
  NAME="$SHA"
  # 同じ sha の re-run: 動いている版のフォルダは消さず、別の名前で展開する
  [[ "$CURRENT_TARGET" == "releases/$NAME" ]] && NAME="${SHA}-$(date +%Y%m%d%H%M%S)"
  TARBALL="releases/.incoming-${SHA}.tar.gz"
  [[ -f "$TARBALL" ]] || err "${TARBALL} がありません（Actions の送信が失敗しています）"
  rm -rf "releases/$NAME"
  mkdir -p "releases/$NAME"
  tar -xzf "$TARBALL" -C "releases/$NAME"
  rm -f releases/.incoming-*.tar.gz
else
  step "このサーバーでビルドしています..."
  START_TIME=$(date +%s)
  npm run build
  ok "ビルド完了 ($(( $(date +%s) - START_TIME ))秒)"
  NAME="local-$(date +%Y%m%d%H%M%S)"
  cp -a .next/standalone "releases/$NAME"
fi
[[ -f "releases/$NAME/server.js" ]] || err "releases/$NAME/server.js がありません"

# 管理画面で替えた PWA アイコンなどは、サーバーの public/ にしか無い
mkdir -p "releases/$NAME/public"
cp -a public/. "releases/$NAME/public/"
ok "版 releases/$NAME を用意しました"

# ── 切り替え ─────────────────────────────────────────────────────────────────
point_current() {
  ln -sfn "$1" current.next
  mv -Tf current.next current
}

pm2_exec_path() {
  pm2 jlist 2>/dev/null | node -e '
    let s = ""; process.stdin.on("data", d => (s += d)).on("end", () => {
      try {
        const list = JSON.parse(s.slice(s.indexOf("[")));
        const app = list.find(p => p.name === process.argv[1]);
        process.stdout.write(app ? app.pm2_env.pm_exec_path : "");
      } catch { process.stdout.write(""); }
    });' "$APP_NAME" || true
}

restart_app() {
  local exec_path
  exec_path="$(pm2_exec_path)"
  if [[ -z "$exec_path" ]]; then
    pm2 start ecosystem.config.cjs
  elif [[ "$exec_path" == "$APP_DIR/current/server.js" ]]; then
    pm2 reload ecosystem.config.cjs --update-env
  else
    # 起動パスが current/server.js ではない（新しい仕組みでの最初の1回）。reload では起動パスが変わらないので作り直す
    info "pm2 の起動パスを ${exec_path} から current/server.js に変えます（数秒止まります）"
    pm2 delete "$APP_NAME"
    pm2 start ecosystem.config.cjs
  fi
}

wait_healthy() {
  local i code
  for ((i = 0; i < HEALTH_TRIES; i++)); do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$HEALTH_URL" || true)"
    [[ "$code" == 200 ]] && return 0
    sleep 2
  done
  return 1
}

PREV="$CURRENT_TARGET"
# 新しい仕組みでの最初の1回は current が無い。それまで動いていた .next/standalone を戻り先にする
[[ -z "$PREV" && -f .next/standalone/server.js && "$MODE" == release ]] && PREV=".next/standalone"

step "切り替えています..."
point_current "releases/$NAME"
restart_app

if ! wait_healthy; then
  warn "${HEALTH_URL} が 200 を返しません"
  if [[ -n "$PREV" && -f "$PREV/server.js" ]]; then
    point_current "$PREV"
    restart_app
    err "前の版 ${PREV} に戻しました。pm2 logs ${APP_NAME} --lines 100 を確かめてください"
  fi
  err "戻す版がありません。pm2 logs ${APP_NAME} --lines 100 を確かめてください"
fi
pm2 save
ok "releases/$NAME で動いています"

# ── 古い版の掃除（動いている版を含めて KEEP_RELEASES 個残す）──────────────────
prune() {
  local cur kept=1 r
  cur="$(basename "$(readlink current)")"
  while IFS= read -r r; do
    [[ "$r" == "$cur" ]] && continue
    if (( kept < KEEP_RELEASES )); then
      kept=$((kept + 1))
      continue
    fi
    rm -rf "releases/$r"
    info "古い版 releases/$r を消しました"
  done < <(ls -1t releases)
}
prune

hr
echo -e "${GREEN}${BOLD}  ✔ デプロイ完了！${RESET}"
pm2 list | grep "$APP_NAME" || true
echo -e "  ログ確認: ${BOLD}pm2 logs ${APP_NAME} --lines 50${RESET}"
hr
```

`ecosystem.config.cjs`: `script` を `'current/server.js'` に変える。冒頭のコメントの Usage を次のように直す:

```js
// Usage (values come from ./.env, no manual env needed):
//   Production deploys come from GitHub Actions: it builds, sends releases/<sha>/ and runs
//   `bash scripts/deploy.sh --release <sha>`, which points ./current at the new build and reloads pm2.
//   By hand on the server (fallback): bash scripts/deploy.sh
//   pm2 save && pm2 startup       # survive reboots
```

`.gitignore` の `# Next.js build output` の節に、次を足す:

```
/releases/
/current
/current.next
```

- [ ] **Step 4: テストを通す**

Run: `npx vitest run tests/unit/deploy-script.test.ts`
Expected: PASS（11件）

Run: `bash -n scripts/deploy.sh`
Expected: 何も出ない

- [ ] **Step 5: 全体を確かめてコミットする**

Run: `npm test`
Expected: 全部 PASS

```bash
git add scripts/deploy.sh ecosystem.config.cjs .gitignore tests/unit/deploy-script.test.ts
git commit -m "deploy.sh: 送られてきた版を releases/ に展開し、current を付け替えて reload する。だめなら前の版に戻す

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Actions でビルドして送る

**Files:**
- Modify: `.github/workflows/deploy.yml`（全体を置き換える）

**Interfaces:**
- Consumes: Task 2 の `bash scripts/deploy.sh --release <sha>`。
- Consumes: 既存の secrets `DEPLOY_SSH_KEY`、`DEPLOY_HOST`、`DEPLOY_USER`、`APP_DIR`。

- [ ] **Step 1: `.github/workflows/deploy.yml` を置き換える**

```yaml
name: Deploy

# Build on GitHub's machine and send only the result: the server (1GB RAM) took 10 minutes to build and slowed the
# running app. The server runs scripts/deploy.sh --release <sha>, which switches releases/<sha> in and reloads pm2.
on:
  push:
    branches:
      - main
  workflow_dispatch:

# A deploy that is switching versions on the server must not be cut off; later pushes wait their turn.
concurrency:
  group: deploy-main
  cancel-in-progress: false

jobs:
  deploy:
    runs-on: ubuntu-24.04
    timeout-minutes: 30

    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm

      - name: Setup SSH
        run: |
          mkdir -p ~/.ssh
          echo "${{ secrets.DEPLOY_SSH_KEY }}" > ~/.ssh/deploy_key
          chmod 600 ~/.ssh/deploy_key
          ssh-keyscan -H "${{ secrets.DEPLOY_HOST }}" >> ~/.ssh/known_hosts
          printf 'Host prod\n  HostName %s\n  User %s\n  IdentityFile ~/.ssh/deploy_key\n' \
            "${{ secrets.DEPLOY_HOST }}" "${{ secrets.DEPLOY_USER }}" > ~/.ssh/config

      # NEXT_PUBLIC_* are written into the browser code at build time. Their one source is the server's .env (the admin
      # settings screen edits it), so they are read from there for every build.
      - name: Read the public settings from the server .env
        run: |
          ssh prod "grep -E '^NEXT_PUBLIC_[A-Z0-9_]+=' '${{ secrets.APP_DIR }}/.env' || true" \
            | sed -E "s/^([A-Z0-9_]+)=([\"']?)(.*)\2[[:space:]]*$/\1=\3/" > public.env
          grep -q '^NEXT_PUBLIC_APP_URL=.' public.env || { echo "::error::NEXT_PUBLIC_APP_URL is missing in the server .env"; exit 1; }
          echo "Settings read: $(cut -d= -f1 public.env | tr '\n' ' ')"
          cat public.env >> "$GITHUB_ENV"
          rm public.env

      - run: npm ci
      - run: npx prisma generate
      - name: Build
        run: npm run build
        env:
          NEXT_TELEMETRY_DISABLED: '1'

      - name: Pack
        run: |
          test -f .next/standalone/server.js
          rm -f .next/standalone/.env .next/standalone/.env.*
          tar -czf release.tar.gz -C .next/standalone .
          ls -lh release.tar.gz

      - name: Move the server's work tree to this commit
        run: |
          ssh prod "cd '${{ secrets.APP_DIR }}' && git fetch -q origin main && git merge --ff-only ${{ github.sha }} && mkdir -p releases"

      - name: Send
        run: scp release.tar.gz "prod:${{ secrets.APP_DIR }}/releases/.incoming-${{ github.sha }}.tar.gz"

      - name: Switch
        run: ssh prod "cd '${{ secrets.APP_DIR }}' && bash ./scripts/deploy.sh --release ${{ github.sha }}"
```

- [ ] **Step 2: 引用符を外す sed を確かめる**

Run:

```bash
printf 'NEXT_PUBLIC_APP_URL="https://a.example"\nNEXT_PUBLIC_DEFAULT_IMAP_PORT=993\nNEXT_PUBLIC_X='"'"'q'"'"'\n' \
  | sed -E "s/^([A-Z0-9_]+)=([\"']?)(.*)\2[[:space:]]*$/\1=\3/"
```

Expected:

```
NEXT_PUBLIC_APP_URL=https://a.example
NEXT_PUBLIC_DEFAULT_IMAP_PORT=993
NEXT_PUBLIC_X=q
```

- [ ] **Step 3: Actions と同じ条件（.env も DB も無い、きれいな checkout）でビルドできることを確かめる**

Run（作業用のフォルダは scratchpad を使う。`$S` はその絶対パス）:

```bash
git worktree add "$S/wt" HEAD
cd "$S/wt" && npm ci && npx prisma generate
env -i HOME="$HOME" PATH="$PATH" NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_APP_URL=https://example.invalid npm run build 2>&1 | tail -5
ls .next/standalone; du -sh .next/standalone
```

`SecurityFatalError` で止まったら、同じ `env -i … npm run build` をもう一度実行する。

Expected: ビルドが成功する。`.next/standalone` に `server.js` があり、`storage` も `.env` も無い。大きさは 300MB 以下。

確かめ終わったら tar を作る: `tar -czf "$S/release.tar.gz" -C .next/standalone .`（Task 4 で使う）。その後に `cd` で元へ戻り、`git worktree remove --force "$S/wt"` を実行する。

- [ ] **Step 4: YAML の形を確かめる**

Run: `node -e "require('yaml')" 2>/dev/null && node -e "console.log(Object.keys(require('yaml').parse(require('fs').readFileSync('.github/workflows/deploy.yml','utf8')).jobs.deploy))" || python3 -c "import yaml,sys;print(yaml.safe_load(open('.github/workflows/deploy.yml'))['jobs']['deploy'].keys())"`
Expected: `runs-on`、`timeout-minutes`、`steps` が出る。

- [ ] **Step 5: コミットする**

```bash
git add .github/workflows/deploy.yml
git commit -m "Actions でビルドし、できたものを本番へ送って deploy.sh --release で切り替える

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: current リンク経由で起動できることを手元で確かめ、文書を直す

**Files:**
- Modify: `docs/11_setup_run_deploy.md`（「本番ビルド・起動」の節）
- Modify: `README.md`（「更新デプロイ」の節と、ファイル一覧の `deploy.sh` の行）

- [ ] **Step 1: 手元で起動を確かめる**

Task 3 の `$S/release.tar.gz` を使う。DB は e2e 用の Postgres（`docker start e2e-tmp-pg`、5440番、スキーマは過去の e2e で作成済み）を使う。接続文字列は `e2e/helpers/constants.ts` の `DATABASE_URL`。

```bash
cd /home/ddd3h/shared-webmail-app
mkdir -p releases/smoke && tar -xzf "$S/release.tar.gz" -C releases/smoke && ln -sfn releases/smoke current
docker start e2e-tmp-pg
APP_ROOT="$PWD" PORT=3998 HOSTNAME=127.0.0.1 COLLAB_PORT=12399 NODE_ENV=production \
  DATABASE_URL='<constants の DATABASE_URL>' SESSION_SECRET='smoke-session-secret-at-least-32-characters' \
  ENCRYPTION_KEY_HEX='<constants の ENCRYPTION_KEY_HEX>' ENCRYPTION_KEY_VERSION=v1 \
  node current/server.js > "$S/smoke.log" 2>&1 &
```

（バックグラウンドで実行する。準備ができるまで待つ。）

Expected:

- `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3998/login` が `200`。
- `$S/smoke.log` に `[collab]` の起動の行があり、`failed to start` は無い。
- 共同編集の port が開いている: `ss -ltn | grep 12399`

終わったら、サーバーを止める。`rm -rf releases current` を実行する。`docker stop e2e-tmp-pg` を実行する。

`[collab]` が起動しなければ、ここで止めて報告する（Task 1 の APP_ROOT の直しに戻る）。

- [ ] **Step 2: `docs/11_setup_run_deploy.md` を直す**

「本番ビルド・起動」の節にある「それでも足りないほど小さいサーバー（RAM 1GB 以下）では、…」の行を、次の行に置き換える:

```markdown
- 本番サーバー（RAM 1GB）ではビルドしません。GitHub Actions がビルドして送ります（下の「本番デプロイ」）。
```

その節の直後（`本番環境では以下も別途起動が必要:` の前）に、次の節を足す:

````markdown
## 本番デプロイ

`main` に push すると、GitHub Actions（`.github/workflows/deploy.yml`）が次のとおりに反映します。かかるのは数分です。

1. サーバーの `.env` から `NEXT_PUBLIC_*` の行だけを読みます。画面に埋め込む値は、サーバーの `.env` の1か所で決まります。管理画面で変えた値も、次のデプロイで画面に届きます。
2. GitHub のマシン（Ubuntu 24.04、Node 22。サーバーと同じ組み合わせ）で `npm run build` を実行します。
3. `.next/standalone` を tar にしてサーバーへ送ります。サーバーの作業ツリーは、`git merge --ff-only` でその commit に合わせます。
4. サーバーで `bash scripts/deploy.sh --release <sha>` を実行します。順番は次のとおりです。
   1. `prisma migrate deploy` を実行します。失敗したら、ここで止まります。
   2. 送られた版を `releases/<sha>/` に展開し、サーバーの `public/`（管理画面で替えたアイコンを含む）を上書きします。
   3. `current` を `releases/<sha>` に付け替えて、`pm2 reload` します。
   4. `http://127.0.0.1:3000/login` が 200 を返すまで、最大60秒待ちます。返らなければ、前の版に戻して失敗します（Actions が赤になります）。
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
````

- [ ] **Step 3: `README.md` を直す**

「更新デプロイ」の節:

````markdown
### 更新デプロイ

`main` に push すると、GitHub Actions がビルドして本番へ反映します（[docs/11_setup_run_deploy.md](docs/11_setup_run_deploy.md) の「本番デプロイ」）。

Actions が使えないときは、サーバーで次を実行します:

```bash
bash scripts/deploy.sh
# git pull → npm ci → prisma migrate deploy → npm run build → releases/ に置いて current を付け替え → pm2 reload
```
````

ファイル一覧の `deploy.sh` の行の説明は、`# 更新デプロイ（Actions から --release で呼ばれる）` に変える。

- [ ] **Step 4: コミットする**

```bash
git add docs/11_setup_run_deploy.md README.md
git commit -m "本番デプロイの文書: Actions でビルドして送る流れ、置き場所、戻し方

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 5（ユーザーの許可を得てから）: 本番へ出して確かめる

ここは controller が行う。subagent には渡さない。

- [ ] `main` へ push してよいかを、ユーザーに聞く。
- [ ] push する。その後に `gh run watch <id> --exit-status` で待つ。かかった時間を記録する。
- [ ] `ssh mymail` で、次を確かめる。
  - `readlink ~/shared-webmail-app/current` が `releases/<sha>`。
  - `pm2 describe shared-webmail-app` の `script path` が `…/current/server.js`。2回目以降のデプロイで reload になるかは、`pm_exec_path` がリンクの名前のまま保存されているかで決まる。`releases/` の実体のパスになっていたら報告する。
  - `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/login` が `200`。
  - `pm2 logs shared-webmail-app --lines 80 --nostream` に `[collab]` の起動があり、エラーが無い。
  - `cmp ~/shared-webmail-app/public/icon-192.png ~/shared-webmail-app/current/public/icon-192.png` が一致する。
