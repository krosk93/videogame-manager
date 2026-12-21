# AGENTS.md — GameShelf / videogames-manager

Pnpm TypeScript monorepo for a multi-user video game shelf: Fastify API + React/Vite web,
SQLite + Drizzle, offline LaunchBox metadata, EAN/UPC + title-code lookup, public
libraries, valuations from admin CSV prices, and user/admin roles.

The repo docs and API error messages are in **Catalan**. The web UI is multilingual
(ca/es/en) via `apps/web/src/i18n.tsx`: Catalan source text is the translation key and
`locales/es.ts` + `locales/en.ts` hold the translations. Add every new UI string to both
dictionaries; API errors are translated client-side through the same key dictionary.
Code comments/types are mixed English/Catalan.

## Commands

- `pnpm install` — workspace install (`pnpm@11.5.0`, Node 22+).
- `pnpm launchbox:sync` — download `Metadata.zip` (~107 MB) and build
  `data/launchbox/launchbox.db` (~230 MB, gitignored). Needed for the full offline catalog
  and fuzzy LaunchBox index; the API still runs without it (IGDB/barcode fallback).
  `--refresh` re-downloads the ZIP.
- `pnpm dev` — API (`127.0.0.1:3001`) + Vite web (`localhost:5173`; `/api` proxied to API,
  stripping `/api`).
- `pnpm typecheck`; `pnpm test`; `pnpm build` — root-wide. Run typecheck before tests/build
  when changing shared types.
- Focused checks:
  - `pnpm --filter @vgm/api test`
  - `pnpm --filter @vgm/api exec vitest run test/search.test.ts`
  - `pnpm --filter @vgm/search test`
  - `pnpm --filter @vgm/providers test` / `pnpm --filter @vgm/launchbox test`
  - `pnpm --filter @vgm/web typecheck` / `pnpm --filter @vgm/web build`
- `docker compose config -q` — validates compose after infra/env edits.

Tests use in-memory SQLite and fake providers; no network or LaunchBox DB is required.
`apps/web` runs pure-logic Vitest tests (`pnpm --filter @vgm/web test`) and keeps
`typecheck` + `build` as production gates.

## Layout / wiring

- `apps/api/src/index.ts` — real API entrypoint: opens DB, seeds catalog, normalizes stored
  platforms, builds providers, calls `buildApp`.
- `apps/api/src/app.ts` — Fastify routes/DTOs, auth/roles, admin endpoints. **All routes are
  registered at root** (no `/api` prefix in Fastify).
- `apps/api/src/config.ts` — loads optional root `.env` with `process.loadEnvFile`; relative
  paths resolve from repo root.
- `apps/api/src/catalog.ts` — barcode/title-code lookup cache-first, single-flight, manual
  adds, metadata enrichment. `apps/api/src/pricing.ts` — CSV price import/matching/valuation.
- `apps/api/src/search.ts` — derived search index service (LaunchBox sync, canonical games,
  manual aliases, title resolution, platform cache for batch matching).
- `apps/web/src/App.tsx` — History API router backed by `apps/web/src/routes.ts` for
  `/`, `/library`, `/wishlist`, `/share`, `/admin`, plus public `/u/:slug` and
  `/register?invite=...`; unknown paths replace to `/`, and guards keep non-admin users
  away from `/admin` without calling admin endpoints. Vite dev proxies `/api`; Nginx
  production web container is **static only** and does not proxy the API.
- `apps/web/src/i18n.tsx` — `I18nProvider`/`useI18n()` (`t`, date/number/money formatters),
  browser/localStorage (`vgm.lang`) language detection, `LanguageSwitcher`, and
  `translateText` used by `api.ts` for server messages. `locales/es.ts`/`en.ts` keyed by
  Catalan source strings (with `{name}` placeholders); condition/platform display uses `t`.
  `apps/web/test/i18n.test.ts` checks every literal `t()` key exists in both dictionaries.
- `apps/web/src/styles/` — modular CSS (`tokens`, `base`, `layout`, `components`, `views`)
  imported from `styles.css`; pixel font `public/fonts/press-start-2p.woff2` + OFL license
  is local (no CDN). Only `vgm.lang` and `vgm.libraryView` (`grid`|`list`) may use
  `localStorage`; no tokens are kept client-side. `ui.tsx` owns Modal/ConfirmDialog/Toast
  primitives, `Shell.tsx` the HUD + mobile dock, `AddGame.tsx` the modal/sheet flow and
  dedicated rapid-scan view, and `Library.tsx`/`GameCards.tsx` grid+list cards.
- `packages/db` — Drizzle schema (`schema.ts`), idempotent raw SQL migrations (`migrate.ts`),
  seed, SQLite opener (`openDatabase` returns both Drizzle `db` and raw `sqlite`).
- `packages/providers` — GTIN validation, barcode/IGDB/Title Screen providers, platform
  canonicalization, title cleaning.
- `packages/launchbox` — XML→SQLite importer, offline metadata provider, catalog streaming
  for search index (`visitLaunchBoxCatalog`), platform totals.
- `packages/search` — generic `SearchIndex` interface + SQLite FTS5 trigram implementation
  (`search_documents`, `search_aliases`, `search_fts`, `title_aliases`), normalization and
  fuzzy scoring. Schema is ensured by `ensureSearchSchema`, not by `@vgm/db` migrations.

### Non-obvious code contracts

- `buildApp` requires both `db` and raw `sqlite` (`buildApp({ db, sqlite, ... })`); search
  uses raw `better-sqlite3` FTS5. Any new test/caller must pass both. `buildApp` synchronously
  refreshes the canonical-game index and syncs LaunchBox if `launchboxDbPath` is given
  (~10–20 s on first sync of the full catalog; later skipped by file signature in
  `app_settings`).
- DB migrations have no CLI: edits go in `packages/db/src/migrate.ts` (`CREATE TABLE IF NOT
  EXISTS` + `ensureColumn` for existing DBs) and must stay aligned with `schema.ts`.
  `price_entries` resolution columns and search tables are part of this schema contract.
- `onGameChanged` in `catalog.ts` hooks call `search.refreshGames()`; keep index updates
  wired if adding direct writes to `games`/`products`.
- Platform names must go through `canonicalizePlatform` (`packages/providers/src/platforms.ts`).
  API startup rewrites legacy values; don't introduce aliases/variants elsewhere.
- Metadata order is **LaunchBox offline → IGDB**; barcode lookup is cache-first and
  single-flight; serial/title codes (e.g. `SLES-53044`) use Title Screen separately.

## Search, pricing and valuation (current architecture)

- **No scraper, FlareSolverr, PriceCharting provider, or price-store package.** Prices come
  only from admin-uploaded CSV via `POST /admin/prices` (JSON `{ filename?, csv }`).
- Search is SQLite FTS5 **trigram**, not OpenSearch. Exact/alias match short-circuits; fuzzy
  path scores Levenshtein/Jaro-Winkler/token coverage and heavily penalizes mismatched
  sequel numbers/roman numerals. Platform filtering is mandatory for LaunchBox docs.
- `search.resolveTitle` cleans bracket tags (`[5 Screw]`, `[Homebrew]`) before matching, then
  resolves exact → alias → fuzzy; fuzzy threshold ~0.72. Batch price imports use a per-
  platform in-memory cache (max ~12k docs) and fall back to FTS above that.
- `price_entries` stores `match_status`, `match_score`, `matched_title`, `resolved_source`,
  `resolved_external_id`, `resolved_game_id`. Valuation matches by `resolved_game_id` /
  `launchbox_id` first, then normalized-title fallback; only **physical** library items are
  valued, in **USD cents**. Condition mapping: `Nou`→new, `Acceptable`→loose, else complete
  with fallbacks.
- `game_prices.csv` is a tracked sample of the CSV format
  (`game,console,loose_val,complete_val,new_val,date(D/M/Y)`); console slugs
  `nes`/`super-nintendo`/`nintendo-64` map to canonical platforms in `pricing.ts`.
- Admin review endpoints: `GET /admin/prices/matches` and `PUT /admin/prices/:id/match`
  accept `documentId` like `launchbox:<id>` or `game:<uuid>`; assigning saves a persistent
  `title_aliases` alias. `POST /admin/prices` returns `matchedRows`/`reviewRows`.

## Auth, roles and privacy

- Sessions are **HttpOnly cookie `vgm_session`** only. Raw tokens in `Authorization` or query
  strings are rejected; tests enforce this. Logger redacts cookies/auth and strips query
  strings from request logs.
- Roles: `user` and `admin`. `ADMIN_EMAILS` (comma-separated, fallback `ADMIN_EMAIL`) is
  lowercased; matching existing users are promoted on API startup and new registrations get
  `admin`. Restart the API after changing env. `/admin/*` requires `requireAdmin` (403 for
  normal users).
- Registration mode lives in `app_settings` key `registration_mode` (`open|invite|closed`),
  controlled by admin PUT `/admin/registration`. Invitations are single-use tokens; invite
  registration consumes atomically. Mode is exposed publicly at `GET /auth/registration`.
- CSRF defense rejects state-changing requests with a disallowed `Origin` based on
  `WEB_ORIGIN`/`corsOrigins`.

## Web / API routing gotchas

- Dev Vite proxy strips `/api`; production reverse proxy must strip `/api` before forwarding
  to API at `/`. The web Nginx intentionally returns 404 for `/api/*` instead of proxying.
- `/search` tries fuzzy LaunchBox index first, then metadata providers (IGDB), then local
  canonical `game` docs. `GameMetadataProvider` optionally implements `getGamesByIds` for
  mapping LaunchBox index hits to full metadata.
- Nginx SPA fallback serves `index.html` for direct links; `App.tsx`/`routes.ts` handle
  `/u/:slug` and `/register?invite=...` alongside the authenticated History routes.

## Docker / deploy

- Two GHCR images only (`videogame-manager-api`, `videogame-manager-web`). CI
  (`.github/workflows/docker-publish.yml`) builds/pushes images on push to `main`/tags; it
  does **not** run `pnpm test`, so run checks locally.
- Both Dockerfiles explicitly COPY every workspace `package.json` before
  `pnpm install --frozen-lockfile`; when adding a workspace package (e.g. `packages/search`),
  add its `package.json` there too and refresh `pnpm-lock.yaml`.
- Compose has `api` (internal 3001, volume `app-data:/data`) and `web` (internal 8080;
  `API_BASE_URL` runtime config injected into `/config.js` + CSP by
  `apps/web/docker-entrypoint.d/40-vgm-config.sh`). No scraper/FlareSolverr/price volume
  network exists anymore.
- API entrypoint syncs LaunchBox on first boot inside `/data` if missing
  (`LAUNCHBOX_AUTO_SYNC=1`, best-effort); production env needs `PUBLIC_URL`,
  `COOKIE_SECURE=1`, `ADMIN_EMAILS`, optional provider keys. Persistent data is
  `/data/videogames.db` + `/data/launchbox/*`.
