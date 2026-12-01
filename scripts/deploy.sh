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
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/api/health}"   # loopback only; /login would be refused as a robot (curl) and block 127.0.0.1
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
  # (basename: a link set by hand may end in / or be absolute)
  [[ "$(basename "${CURRENT_TARGET%/}")" == "$NAME" ]] && NAME="${SHA}-$(date +%Y%m%d%H%M%S)"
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
[[ -f "releases/$NAME/.next/BUILD_ID" ]] || err "releases/$NAME/.next/BUILD_ID がありません"
BUILD_ID="$(cat "releases/$NAME/.next/BUILD_ID")"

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

# /api/health answers {"ok":true,"build":"<BUILD_ID>"} when the server is up AND reaches the DB; the build proves the new version answered
wait_healthy() {
  local want="$1" i body
  for ((i = 0; i < HEALTH_TRIES; i++)); do
    body="$(curl -s --max-time 5 "$HEALTH_URL" || true)"
    [[ "$body" == *'"ok":true'* && "$body" == *"\"build\":\"${want}\""* ]] && return 0
    sleep 2
  done
  return 1
}

PREV="$CURRENT_TARGET"
# 新しい仕組みでの最初の1回は current が無い。それまで動いていた .next/standalone を戻り先にする
[[ -z "$PREV" && -f .next/standalone/server.js && "$MODE" == release ]] && PREV=".next/standalone"

step "切り替えています..."
point_current "releases/$NAME"

# restart_app inside the condition: a failed pm2 reload must roll back too, not stop the script with current on the unchecked version
if ! restart_app || ! wait_healthy "$BUILD_ID"; then
  warn "新しい版（BUILD_ID ${BUILD_ID}）が ${HEALTH_URL} で確認できません"
  PREV="${PREV%/}"
  if [[ -n "$PREV" && -f "$PREV/server.js" ]]; then
    point_current "$PREV"
    restart_app || warn "前の版での pm2 の再起動にも失敗しました"
    # the failed version goes, so it never pushes a good one out of the kept ones nor gets picked as "the previous" by hand
    rm -rf "releases/$NAME"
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
