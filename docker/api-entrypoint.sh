#!/bin/sh
# ============================================================================
# API 容器啟動腳本。
#
# 依序執行：套用資料庫結構 → 建立初始資料 → 啟動伺服器。
# set -e 讓任一步驟失敗時立即以非零狀態結束，容器不會以半初始化狀態對外服務。
# ============================================================================
set -e

cd /app

# 多數 PaaS（Zeabur、Railway、Render…）以 PORT 告知該監聽哪個連接埠，
# 而本專案的契約是 API_PORT。在邊界做一次轉譯，應用程式不必認得平台慣例。
# 本機 docker-compose 不會設 PORT，因此這一行在開發環境是無作用的。
if [ -n "$PORT" ]; then
  export API_PORT="$PORT"
  echo "[entrypoint] 採用平台指定的連接埠 PORT=$PORT"
fi

echo "[entrypoint] 套用資料庫結構 (prisma migrate deploy)..."
if ! npx --no-install prisma migrate deploy --schema apps/api/prisma/schema.prisma; then
  echo "[entrypoint] 錯誤：資料庫結構套用失敗，服務不會啟動。" >&2
  exit 1
fi
echo "[entrypoint] 資料庫結構已是最新版本。"

echo "[entrypoint] 建立初始資料 (seed)..."
if [ -f apps/api/dist/prisma/seed.js ]; then
  SEED_CMD="node apps/api/dist/prisma/seed.js"
else
  SEED_CMD="npx --no-install tsx apps/api/prisma/seed.ts"
fi
if ! $SEED_CMD; then
  echo "[entrypoint] 錯誤：初始資料建立失敗，服務不會啟動。" >&2
  exit 1
fi
echo "[entrypoint] 初始資料就緒。"

echo "[entrypoint] 啟動伺服器：$*"
exec "$@"
