#!/bin/sh
# ============================================================================
# pgAdmin 啟動前置作業。
#
# 依環境變數產生 servers.json 與 pgpass，讓連線設定與 .env 保持單一來源，
# 使用者變更 POSTGRES_* 後不需要另外同步設定檔。
# ============================================================================
set -e

DB_HOST="${PG_TARGET_HOST:-db}"
DB_PORT="${PG_TARGET_PORT:-5432}"
DB_NAME="${PG_TARGET_DB:-ams}"
DB_USER="${PG_TARGET_USER:-ams}"
DB_PASSWORD="${PG_TARGET_PASSWORD:-}"

# 容器以非 root 執行，/pgadmin4 唯讀；改寫到 /tmp 並以 PGADMIN_SERVER_JSON_FILE 指定
SERVERS_FILE=/tmp/servers.json
cat > "$SERVERS_FILE" <<JSON
{
  "Servers": {
    "1": {
      "Name": "AMS (Docker)",
      "Group": "出缺勤管理系統",
      "Host": "${DB_HOST}",
      "Port": ${DB_PORT},
      "MaintenanceDB": "${DB_NAME}",
      "Username": "${DB_USER}",
      "PassFile": "/tmp/pgpass",
      "SSLMode": "prefer",
      "Comment": "由 docker-compose 預先註冊的連線，登入後即可直接瀏覽資料表。"
    }
  }
}
JSON

printf '%s:%s:%s:%s:%s\n' "$DB_HOST" "$DB_PORT" "$DB_NAME" "$DB_USER" "$DB_PASSWORD" > /tmp/pgpass
chmod 600 /tmp/pgpass
chown pgadmin:root /tmp/pgpass 2>/dev/null || true

export PGADMIN_SERVER_JSON_FILE="$SERVERS_FILE"

echo "[pgadmin] 已預先註冊伺服器 ${DB_USER}@${DB_HOST}:${DB_PORT}/${DB_NAME}"
exec /entrypoint.sh
