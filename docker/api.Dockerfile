# ============================================================================
# 後端 API 映像。以 monorepo 根目錄為 build context。
# ============================================================================

# --- 相依套件層：只複製 manifest，讓 npm ci 能有效利用快取 -------------------
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
RUN npm ci

# --- 建置層：產生 Prisma Client 與 TypeScript 編譯產物 ----------------------
FROM node:22-alpine AS build
WORKDIR /app
# 整層複製 deps 的成果：npm workspaces 會把多數套件 hoist 到根層，
# 個別 workspace 的 node_modules 不保證存在，逐一 COPY 會失敗
COPY --from=deps /app ./
COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
RUN npm run build --workspace @ams/shared \
 && npm run prisma:generate \
 && npm run build --workspace @ams/api

# --- 開發層：保留完整相依與原始碼，由 tsx 提供熱重載 ------------------------
FROM node:22-alpine AS development
WORKDIR /app
ENV NODE_ENV=development
RUN apk add --no-cache tini
COPY --from=deps /app ./
COPY . .
RUN npm run build --workspace @ams/shared \
 && npm run prisma:generate
COPY docker/api-entrypoint.sh /usr/local/bin/api-entrypoint.sh
RUN chmod +x /usr/local/bin/api-entrypoint.sh
ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/api-entrypoint.sh"]
CMD ["npm", "run", "dev", "--workspace", "@ams/api"]

# --- 正式層：僅保留執行期所需的檔案 -----------------------------------------
FROM node:22-alpine AS production
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache tini

COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
# 只安裝執行期相依；--ignore-scripts 避免觸發 prisma 的 postinstall
RUN npm ci --omit=dev --ignore-scripts

# 編譯產物與 Prisma 執行期檔案
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/prisma ./apps/api/prisma
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=build /app/node_modules/prisma ./node_modules/prisma

COPY docker/api-entrypoint.sh /usr/local/bin/api-entrypoint.sh
RUN chmod +x /usr/local/bin/api-entrypoint.sh

WORKDIR /app
EXPOSE 4000
ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/api-entrypoint.sh"]
CMD ["node", "apps/api/dist/src/server.js"]
