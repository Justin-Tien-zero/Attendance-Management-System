# ============================================================================
# 單一服務映像：同一個容器供應 API 與前端。
#
# 為什麼合併而不是前後端各一個容器：認證憑證走 httpOnly cookie 且為
# sameSite=lax，跨站請求不會帶上它。拆成兩個網域就得改用 sameSite=none 的
# 第三方 cookie，而那正是各家瀏覽器的隱私設定逐步封鎖的東西。同源之後
# CORS 與 cookie 都不必為了部署而讓步。
#
# build context 為 monorepo 根目錄。本機開發仍走 docker-compose 的
# docker/api.Dockerfile 與 docker/web.Dockerfile，兩者不互相影響。
# ============================================================================

# --- 相依套件層：只複製 manifest，讓 npm ci 能有效利用快取 -------------------
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
RUN npm ci

# --- 建置層：前端、後端與 Prisma Client 一次做完 ----------------------------
FROM node:22-alpine AS build
WORKDIR /app
# 整層複製 deps 的成果：npm workspaces 會把多數套件 hoist 到根層，
# 個別 workspace 的 node_modules 不保證存在，逐一 COPY 會失敗
COPY --from=deps /app ./
COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
COPY apps/web ./apps/web

# VITE_API_BASE_URL 刻意不設。Vite 在建置時把它烘進產物，設了就等於把網址寫死；
# 留空時 api/client.ts 退回相對路徑，前端打的是自己所在的來源——正是單一服務要的。
# .env 已在 .dockerignore 排除，所以本機那份 localhost:4000 不會混進映像。
RUN npm run build --workspace @ams/shared \
 && npm run prisma:generate \
 && npm run build --workspace @ams/api \
 && npm run build --workspace @ams/web

# --- 正式層：只留執行期需要的東西 -------------------------------------------
FROM node:22-alpine AS production
WORKDIR /app
ENV NODE_ENV=production
# tini 負責轉送訊號並回收孤兒行程，否則容器收到 SIGTERM 不會優雅關閉
RUN apk add --no-cache tini

COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
# 只安裝執行期相依。限定 @ams/api 這個 workspace：前端的 react/antd/recharts
# 都已打包進 dist，執行期一個也用不到，整包裝進來只是讓映像白白變大一倍。
# --ignore-scripts 避免觸發 prisma 的 postinstall
RUN npm ci --omit=dev --ignore-scripts --workspace @ams/api --include-workspace-root

# 編譯產物與 Prisma 執行期檔案
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/prisma ./apps/api/prisma
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/node_modules/@prisma ./node_modules/@prisma
# prisma CLI 是 devDependency，但啟動時要用它跑 migrate deploy，必須留著
COPY --from=build /app/node_modules/prisma ./node_modules/prisma

COPY docker/api-entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

# 前端產物的位置。設了這個變數，Express 才會一併供應前端
ENV WEB_DIST_DIR=/app/apps/web/dist
# 附件存放處。平台的檔案系統是暫時性的，要保留附件必須在此路徑掛載永久磁碟
ENV UPLOAD_DIR=/app/uploads
RUN mkdir -p /app/uploads

ENV API_PORT=8080
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=40s --retries=3 \
  CMD wget -q --spider "http://127.0.0.1:${API_PORT}/api/health" || exit 1

ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["node", "apps/api/dist/src/server.js"]
