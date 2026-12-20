# syntax=docker/dockerfile:1.7

# ---------------------------------------------------------------------------
# Build stage: install the pnpm workspace (API + shared packages + tsx)
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS build

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true

RUN corepack enable
WORKDIR /app

# Native module build fallback (better-sqlite3 normally uses prebuilt binaries).
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/launchbox/package.json packages/launchbox/package.json
COPY packages/providers/package.json packages/providers/package.json

RUN pnpm install --frozen-lockfile --filter "@vgm/api..."

COPY . .
# The API image does not need the web sources.
RUN rm -rf apps/web/src apps/web/dist apps/web/index.html apps/web/vite.config.ts

# ---------------------------------------------------------------------------
# Runtime stage
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3001 \
    DATABASE_PATH=/data/videogames.db \
    LAUNCHBOX_DB_PATH=/data/launchbox/launchbox.db \
    LAUNCHBOX_ZIP=/data/launchbox/Metadata.zip \
    LAUNCHBOX_AUTO_SYNC=1

# Chromium + Xvfb allow the free PriceCharting scraper (Cloudflare blocks headless).
RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium xvfb xauth fonts-liberation ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=build --chown=node:node /app /app

RUN mkdir -p /data/launchbox && chown -R node:node /data \
    && chmod +x /app/apps/api/docker-entrypoint.sh

USER node

EXPOSE 3001
VOLUME ["/data"]

HEALTHCHECK --interval=15s --timeout=5s --start-period=180s --retries=10 \
  CMD node -e "fetch('http://127.0.0.1:3001/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/app/apps/api/docker-entrypoint.sh"]
