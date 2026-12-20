# syntax=docker/dockerfile:1.7

# ---------------------------------------------------------------------------
# Build stage: install the pnpm workspace (scraper + providers + price store)
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS build

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true

RUN corepack enable
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/scraper/package.json apps/scraper/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/launchbox/package.json packages/launchbox/package.json
COPY packages/price-store/package.json packages/price-store/package.json
COPY packages/providers/package.json packages/providers/package.json

RUN pnpm install --frozen-lockfile --filter "@vgm/scraper..."

COPY . .
RUN rm -rf apps/api/src apps/web packages/db/src packages/launchbox/src

# ---------------------------------------------------------------------------
# Runtime stage: Chromium + Xvfb for the free PriceCharting scraper
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production \
    PRICE_QUOTES_FILE=/data/prices/quotes.json

RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium xvfb xauth fonts-liberation ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=build --chown=node:node /app /app

RUN mkdir -p /data/prices && chown -R node:node /data

USER node

VOLUME ["/data/prices"]

CMD ["/app/apps/scraper/node_modules/.bin/tsx", "/app/apps/scraper/src/index.ts"]
