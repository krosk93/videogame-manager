# syntax=docker/dockerfile:1.7

# ---------------------------------------------------------------------------
# Build stage: compile the React/Vite client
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

RUN pnpm install --frozen-lockfile --filter "@vgm/web..."

COPY packages/providers packages/providers
COPY apps/web apps/web
RUN pnpm --filter @vgm/web build

# ---------------------------------------------------------------------------
# Runtime stage: static files + reverse proxy for /api
# ---------------------------------------------------------------------------
FROM nginx:1.27-alpine AS runtime

RUN rm -f /etc/nginx/conf.d/default.conf \
    && mkdir -p /etc/nginx/snippets

COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY apps/web/nginx-security-headers.conf /etc/nginx/snippets/vgm-security-headers.conf
COPY apps/web/docker-entrypoint.d/40-vgm-config.sh /docker-entrypoint.d/40-vgm-config.sh
RUN chmod +x /docker-entrypoint.d/40-vgm-config.sh
COPY --from=build /app/apps/web/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/ >/dev/null || exit 1

# Nginx stays in the foreground.
CMD ["nginx", "-g", "daemon off;"]
