# ============================================================================
# 前端映像。以 monorepo 根目錄為 build context。
# ============================================================================

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
RUN npm ci

# --- 開發層：Vite dev server，含 HMR --------------------------------------
FROM node:22-alpine AS development
WORKDIR /app
ENV NODE_ENV=development
# npm workspaces 會把相依套件提升到根目錄，整個 deps 層一併複製最省事
COPY --from=deps /app ./
COPY . .
RUN npm run build --workspace @ams/shared
EXPOSE 3000
CMD ["npm", "run", "dev", "--workspace", "@ams/web", "--", "--host", "0.0.0.0"]

# --- 建置層 ----------------------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app
ARG VITE_API_BASE_URL
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
COPY --from=deps /app ./
COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/web ./apps/web
RUN npm run build --workspace @ams/shared \
 && npm run build --workspace @ams/web

# --- 正式層：nginx 提供靜態產物 --------------------------------------------
FROM nginx:1.27-alpine AS production
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD wget -q --spider http://127.0.0.1/ || exit 1
