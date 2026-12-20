# GameShelf — gestor de videojocs físics i digitals

MVP d'API + client web multi-usuari per unificar la biblioteca de videojocs. Afegeix jocs
físics per EAN/UPC amb **cache-first** (catàleg global a SQLite) i deixa preparada la base
per connectar comptes digitals (Steam, GOG, Epic, consola…).

## Stack

- **Monorepo**: pnpm workspaces + TypeScript 5.9.
- **API**: Fastify 5.
- **Base de dades**: SQLite amb `better-sqlite3` + Drizzle ORM. Fitxer local, WAL,
  `cache_size = 16 MB`, `synchronous = NORMAL`. Sense contenidor ni Postgres.
- **Web**: React 19 + Vite 7. CSS propi, sense llibreria de UI.
- **Proveïdors EAN**: UPCitemdb (trial gratuït per defecte) + Barcode Report, Vault,
  EAN-Search i Barcode Lookup (opcionals amb clau).
- **Metadata (per prioritat)**:
  1. **LaunchBox offline** (obligatori al repositori local un cop sincronitzat): catàleg
     SQLite importat de `Metadata.zip`.
  2. **IGDB** via Twitch OAuth (opcional): només s'usa si LaunchBox no té el joc o si no
     s'ha importat el catàleg.

### Per què SQLite

- Un sol fitxer (`data/videogames.db`), RAM baixa i controlada.
- Multi-usuari sobre una instància API: molts lectors concurrents amb WAL i escriptures
  serialitzades (suficient per a aquesta càrrega).
- Catàleg compartit global: `games`, `products` i `lookup_cache` no són per usuari.
- Camí d'escalada si calgués: mateix dialecte a Turso/libSQL o Cloudflare D1, o migrar a
  Postgres més endavant. Drizzle manté el canvi acotat.

## Arrencar

Requisits: Node 22+ i pnpm 11+.

```bash
pnpm install
pnpm launchbox:sync   # baixa Metadata.zip (si cal) i construeix data/launchbox/launchbox.db (~230 MB)
pnpm dev
```

`pnpm launchbox:sync` triga menys d'un minut i és idempotent; `--refresh` força tornar a
baixar el ZIP. Si `data/launchbox/launchbox.db` ja existeix, l'API el detecta en arrencar
i el torna a obrir automàticament quan el fitxer canvia (no cal reiniciar si només s'ha
refet el catàleg, tot i que reiniciar és el més segur).

- Web: <http://localhost:5173>
- API: <http://127.0.0.1:3001>
- El client Vite fa proxy de `/api` cap a l'API.

Opcionalment:

```bash
cp .env.example .env
```

Altres ordres:

```bash
pnpm test        # tests de providers + API (SQLite en memòria, sense xarxa)
pnpm typecheck   # tsc --noEmit a tots els paquets
pnpm build       # typecheck + build de producció de la web
pnpm dev:api     # només API
pnpm dev:web     # només web
```

La primera arrencada crea `data/videogames.db` i carrega el catàleg inicial. Esborra el
fitxer per reiniciar-lo.

## Codis EAN/UPC inicials

El catàleg arrenca amb els codis verificats durant l'spike. Es resolen **sense cap crida
externa**:

| Codi | Format | Joc | Plataforma | Notes |
| --- | --- | --- | --- | --- |
| `5021290092723` | EAN-13 | Forspoken | PlayStation 5 | Confirmat en botigues |
| `5030917245886` | EAN-13 | Call of Duty: Black Ops 4 | Xbox One | Identificat pel propietari del projecte |
| `045496332716` | UPC-A | Donkey Kong Country: Tropical Freeze | Wii U | UPCitemdb |
| `711719637769` | UPC-A | Tekken 5 (Platinum) | PlayStation 2 | UPCitemdb + RetroLoco |
| `711719723929` | UPC-A | Gran Turismo | PlayStation | Go-UPC + Sumthings (UPCitemdb tenia una dada dolenta) |

## Com funciona el lookup per codi de barres

1. Normalitza el codi: treu espais/guions, valida el dígit de control GS1 i el converteix
   a **GTIN-14** canònic (UPC-A 12 → `00` + codi; EAN-13 13 → `0` + codi). El GTIN-14 és
   la clau global de cache.
2. Busca el producte a `products` (catàleg global). Si hi és, retorna `cached: true` i no
   truca a cap proveïdor.
3. Si no hi és, mira `lookup_cache`:
   - `not_found` vigent (TTL per defecte 7 dies) → retorna 404 sense cridar el proveïdor.
   - Errors de proveïdor (429, timeout, 5xx) **no** es guarden com a `not_found`.
4. Single-flight en memòria per GTIN: peticions concurrents del mateix codi fan una sola
   crida externa.
5. Cadena de proveïdors en ordre (Barcode Report → Vault → UPCitemdb → EAN-Search →
   Barcode Lookup) → desa `game` + `product` + `lookup_cache` en una sola escriptura.
6. Enriquiment de metadata en ordre de prioritat:
   - **LaunchBox (offline, local)**: `Metadata.zip` (~107 MB) es converteix en
     `data/launchbox/launchbox.db` (~230 MB): 194.147 jocs, 72.542 noms alternatius i
     376.591 portades. La cerca és per títol normalitzat + nom alternatiu + pista de
     plataforma; ordena primer coincidència exacta de plataforma, després títol exacte,
     després estat `Released`. Prova `cobertura LaunchBox` amb `Call of Duty: Black Ops 4`:
     el joc es diu `Call of Duty: Black Ops IIII` i es troba pel nom alternatiu.
     Les portades s'enllacen a `https://images.launchbox-app.com/{file}` (regió
     preferida configurable: `es` → `eu` → `us` → `jp`).
   - **IGDB (fallback)**: només es crida si LaunchBox no retorna cap coincidència
     (o si no hi ha catàleg local). Un cop un joc té `launchbox_id`, no es torna a
     consultar cap proveïdor de metadata; si només té `igdb_id` d'una versió anterior,
     es permet un intent d'actualitzar-lo amb LaunchBox.
   - Si tots dos fallen o no coincideixen, el lookup continua i es reintenta com a màxim
     cada 24 h.
7. Si cap proveïdor el troba, la web ofereix **alta manual**. L'alta manual crea un
   producte `source: "manual"`, `confidence: 100`, `verified: true` i sobreescriu la
   informació existent si ja n'hi havia; també s'enriqueix amb IGDB.

- **Proveïdors EAN** (cadena ordenada, només s'activen els que tenen credencials):
  1. **Barcode Report** (`BARCODE_REPORT_API_KEY`, pla gratuït 100 lookups/mes): base de
     dades general amb camps `media` orientats a jocs.
  2. **Vault** by games.directory (`VAULT_API_KEY`, pla gratuït 6/min): base de dades
     específica de videojocs físics.
  3. **UPCitemdb** (trial gratuït, 100 req/dia, sense clau; desactivable).
  4. **EAN-Search** (`EAN_SEARCH_TOKEN`, de pagament des d'€1).
  5. **Barcode Lookup v3** (`BARCODE_LOOKUP_API_KEY`).
- **IGDB** (`IGDB_CLIENT_ID` + `IGDB_CLIENT_SECRET`, Twitch OAuth client credentials):
  enriqueix els jocs amb portada, resum, gènere, dates, desenvolupador i distribuïdor;
  també ofereix `GET /igdb/search?q=…`. La cerca per títol neteja sufixos de
  plataforma (`(sp)`, `Ps2`, `Wii U`…). Els errors o l'absència de coincidència no
  trenquen el lookup; es reintenta com a màxim un cop cada 24 h. Un cop el joc té
  `igdb_id`, no es torna a cridar mai.
- Els proveïdors estan darrere la interfície `BarcodeProvider` i la cadena és fàcil
  d'estendre.

## API

Totes les rutes de l'API estan registrades **a l'arrel** (`/health`, `/auth/register`,
`/lookup/...`). La ruta pública per defecte és `/api/...`: la crea el **proxy invers**,
que ha de retallar el prefix `/api` abans de reenviar la petició a l'API (p. ex.
`/api/auth/register` → `/auth/register`). El frontend ja envia `/api/...` per defecte.

Les rutes de biblioteca, desitjos, compartició i lookup requereixen una **sessió amb
cookie HttpOnly** (`vgm_session`); no s'accepta cap token per `Authorization` ni per query
string. Les rutes públiques (`/public/...`, `/health`, `/auth/register`, `/auth/login`)
no requereixen sessió.

| Mètode | Ruta | Descripció |
| --- | --- | --- |
| GET | `/health` | Estat |
| POST | `/auth/register` | `{ email, password, name? }` → `{ user }` + `Set-Cookie` |
| POST | `/auth/login` | `{ email, password }` → `{ user }` + `Set-Cookie` |
| POST | `/auth/logout` | Tanca la sessió i esborra la cookie |
| GET | `/auth/me` | Usuari autenticat |
| GET | `/lookup/:code` | Lookup cache-first. Accepta **EAN/UPC** o **codi de títol** (`SLES-53044`, `SLES53044`, `SLUS20872`…). Retorna `kind: "barcode"` o `kind: "title_code"`. 404 `LOOKUP_NOT_FOUND` si no apareix; 503 `PROVIDER_UNAVAILABLE` si el proveïdor falla |
| GET | `/search?q=…&platform=…&limit=…` | Cerca per nom o codi de títol. Si `q` és un serial (`SLES-53044`) el resol; si no, LaunchBox offline primer (exacte/àlies/prefix/subcadena) i IGDB com a fallback. Retorna `{ results, source }` |
| GET | `/igdb/search?q=…` | Cerca candidats directament a IGDB (requereix IGDB configurat). 503 `IGDB_NOT_CONFIGURED` si no ho està |
| GET | `/library` | Llista els jocs de l'usuari (`items`) i `platformTotals` (títols únics per plataforma segons LaunchBox) |
| GET | `/library/valuation` | Valoració aproximada de la biblioteca física (`totalCents`, `valuedItems`, `pendingItems`, `updatedAt`…); posa en cua les cotitzacions que falten o caduquen |
| POST | `/library/items` | `{ code, ownership?, condition?, notes?, platform?, region? }` → resol el codi (EAN/UPC o codi de títol) i l'afegeix; si és físic, la regió per defecte surt del producte/codi de títol |
| POST | `/library/items/manual` | `{ title, code?, platform?, ownership?, region?, condition?, notes? }` → alta o correcció manual |
| POST | `/library/items/metadata` | `{ candidate, platform?, ownership?, region?, condition?, notes? }` → afegeix un joc triat d'una cerca per nom (sense producte/GTIN) |
| POST | `/wishlist/items/metadata` | `{ candidate, platform?, notes? }` → afegeix un joc triat d'una cerca per nom als desitjos |
| PATCH | `/library/items/:id` | Actualitza `title` (títol del joc), `ownership`, `status`, `region`, `condition`, `notes`, `platform`, `acquiredAt`. En editar `title` o `platform`, reinicia i repeteix la cerca de metadata (LaunchBox → IGDB). En digital la regió es buida |
| DELETE | `/library/items/:id` | Elimina un element de la biblioteca |
| GET | `/wishlist` | Llista de desitjos + `groups` per plataforma (`?platform=` per filtrar) |
| POST | `/wishlist/items` | `{ code, platform?, notes? }` → afegeix un joc als desitjos per EAN/UPC o codi de títol (409 si ja el tens o ja és a la llista) |
| POST | `/wishlist/items/manual` | `{ title, code?, platform?, notes? }` → alta manual als desitjos |
| PATCH | `/wishlist/items/:id` | Actualitza `title` (títol del joc), mou de plataforma (`platform`) o canvia `notes`; en editar `title`/`platform` repeteix la cerca de metadata |
| DELETE | `/wishlist/items/:id` | Treu un element dels desitjos |
| POST | `/wishlist/items/:id/acquire` | Passa el joc dels desitjos a la biblioteca (`ownership?`, `region?`, `condition?`, `notes?`) |
| GET | `/share` | Configuració de compartició `{ public, slug }` |
| PUT | `/share` | `{ public, slug? }` → activa/desactiva la biblioteca pública o canvia el slug |
| GET | `/public/libraries/:slug` | **Públic, sense auth.** Biblioteca pública (`items`, `platformTotals`, sense correu, notes ni desitjos) |
| GET | `/public/libraries/:slug/valuation` | **Públic, sense auth.** Valoració aproximada de la biblioteca pública |

Exemple amb cookie jar:

```bash
curl -s -c cookies.txt -X POST http://127.0.0.1:3001/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"jo@example.com","password":"password123","name":"Jo"}'

curl -s -b cookies.txt http://127.0.0.1:3001/lookup/5030917245886

curl -s -b cookies.txt -X POST http://127.0.0.1:3001/library/items \
  -H 'Content-Type: application/json' \
  -d '{"code":"5030917245886","ownership":"physical","condition":"Molt bo"}'
```

La cookie de sessió és `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age` 30 dies i
`Secure` quan `COOKIE_SECURE=1` o `NODE_ENV=production`. El token és aleatori (32 bytes)
i a SQLite només se'n desa el hash SHA-256. No apareix en cap resposta JSON, URL,
`localStorage` ni log: el logger Pino té redactats `req.headers.cookie`,
`req.headers.authorization` i `res.headers["set-cookie"]`. El client web antic que
guardava `vgm.token` a `localStorage` el neteja en carregar.

### Codis de títol (serials de disc / product code)

Suport per codis com **`SLES-53044`** (Juiced, PS2 PAL), `SLUS-20872`, `SCES-00984`,
`SLES_530.44` o variants `SLES-53044/P`. S'accepta en majúscules/minúscules, amb guions,
espais, punts o guions baixos; es normalitza a `SLES53044` i es desa la forma visible
`SLES-53044`.

- **LaunchBox no els inclou**: el catàleg offline de LaunchBox té el joc (`Juiced`, PS2,
  id 4860) però no el serial; només 18 noms alternatius tenen forma de serial. Per això
  no n'hi ha prou amb LaunchBox.
- **Font principal: Title Screen API** (`https://titlescreen.org/api/v1/lookup?serial=…`):
  gratuïta, sense clau, JSON, basada en dades comunitàries (Redump/No-Intro/TOSEC…).
  Retorna joc, plataforma, regió i any. S'usa només per a codis de títol i amb cache
  local; el seu ús recomanat és no recórrer-la massivament.
- **Cache global**: `title_codes` (codi normalitzat únic → joc, plataforma, regió, any,
  font, raw) i `title_code_misses` (404 negatius amb TTL) per no repetir crides externes.
  Un cop resolt, el joc s'enriqueix amb la cadena de metadata habitual (**LaunchBox →
  IGDB**), per tant `SLES-53044` acaba amb portada, gèneres i font LaunchBox.
- **Alta manual**: si el codi no existeix a Title Screen, es pot donar d'alta manualment
  amb el títol i el serial; es desa a `title_codes` amb `source: "manual"` i el lookup
  posterior ja el resol localment.
- **Altres fonts explorades**: SerialStation (`api.serialstation.com/v1`, IDs/serials
  PlayStation), PSX PAL Database (dataset obert CC BY 4.0 de variants PAL de PS1 amb
  serial + EAN), Redump, PCSX2 Wiki i PSX DataCenter. Title Screen és la més pràctica
  perquè és una API JSON sense clau i cobreix 62 plataformes.

### Cotització aproximada de la biblioteca (PriceCharting)

Investigació de fonts (desembre 2026):

- **PriceCharting** és la referència de preus de videojocs físics. La seva **API oficial**
  requereix subscripció *Legendary* (~49 $/mes), token de 40 caràcters, límit de **1
  petició/segon** i retorna preus actuals (no historial) en centaus de **USD**:
  `loose-price`, `cib-price` i `new-price`.
- La web està darrere de Cloudflare: un `curl` o Chrome headless reben `403` / repte
  «Just a moment». El projecte comunitari
  [markfoster314/Pricecharting-Scraper](https://github.com/markfoster314/Pricecharting-Scraper)
  ho resol amb **Selenium + Chrome real** (finestra no-headless) scrapejant les taules de
  `/console/...`. Altres vies (eBay Marketplace Insights, APIs agregadores) són de
  pagament o no cobreixen jocs físics.
- S'ha implementat un scraper doble:
  - **FlareSolverr** (contenidor sidecar al `docker-compose.yml`, imatge extern
    `ghcr.io/flaresolverr/flaresolverr:latest`): és la tècnica que funciona dins Docker
    en aquesta màquina. FlareSolverr fa servir **Selenium + undetected-chromedriver** amb
    una sessió de navegador persistent; el client Node crea una sessió, reutilitza les
    cookies de `cf_clearance` i demana cada pàgina amb `request.get`. El repte Cloudflare
    es resol en ~11 s la primera vegada i després les consultes són ràpides.
  - **Fallback local sense Docker**: Node llança Chrome/Chromium real fora de pantalla
    (amb `xvfb-run` si cal), es connecta pel **Chrome DevTools Protocol** i llegeix la
    mateixa taula de resultats. Serveix per desenvolupament al macOS amfitrió quan no hi
    ha FlareSolverr.
- El scraper llegeix `/search-products?q=<títol>+<plataforma>&type=prices`, que ja inclou
  títol, consola i preus loose/CIB/new; el client Node parseja l'HTML retornat per
  FlareSolverr amb `cheerio` i puntua els candidats per títol + plataforma + regió
  (`PAL`/`JP`/`US`).

Arquitectura separada (contenidor `scraper` + volum compartit):

- **Contenidor `scraper`** (`apps/scraper`, imatge GHCR
  `videogame-manager-scraper`): Node lleuger (sense Chromium). Cada 30 s (configurable)
  demana a l'API la llista de jocs físics objectiu, comprova quines cotitzacions falten o
  tenen més de **7 dies** i actualitza només aquestes. Escriu el snapshot de forma atòmica
  (fitxer temporal + `rename`) després de cada joc. Els errors del proveïdor fan backoff
  (60 min per defecte) i no sobreescriuen la cotització anterior. Amb `FLARESOLVERR_URL`
  configurat delega la resolució de Cloudflare al sidecar `flaresolverr`; sense aquesta
  variable (local) fa servir Chrome CDP.
- **Contenidor `flaresolverr`**: servei extern sense port publicat (`expose: 8191`),
  només accessible des de la xarxa de Compose. El `scraper` hi envia `sessions.create`,
  `request.get` i `sessions.destroy`.
- **Volum compartit `price-data`**: muntat a `/data/prices` com a **`:ro` a l'API** i
  **lectura/escriptura al `scraper`**. El fitxer és `/data/prices/quotes.json`
  (`{ version, updatedAt, configured, source, quotes }`). L'API només el llegeix; el
  scraper és l'únic escriptor.
- **API de lectura**: `GET /internal/price-targets` (protegit amb
  `Authorization: Bearer ${PRICE_INTERNAL_TOKEN}`) retorna els objectius únics de jocs
  físics (títol, plataforma, regió, `regionKey`, UPC si n'hi ha). Els endpoints
  `GET /library/valuation` i `GET /public/libraries/:slug/valuation` llegeixen el snapshot
  compartit i retornen `{ configured, source, currency, totalCents, totalPhysicalItems,
  valuedItems, unvaluedItems, pendingItems, updatedAt }`. Si el snapshot no existeix o el
  scraper està aturat, retornen `configured: false` (la web privada ho indica i la pública
  no mostra la targeta).
- **Local sense Docker**: executa l'API (`pnpm dev:api`) i el scraper
  (`pnpm --filter @vgm/scraper start`) amb el mateix `PRICE_QUOTES_FILE` (per defecte
  `./data/prices/quotes.json`) i `PRICE_INTERNAL_TOKEN`.

Com es calcula la valoració:

- **Només jocs físics**: els digitals no entren al càlcul. Cada joc es busca per títol +
  plataforma + regió (`PAL`/`JP`/`US`), prioritzant la variant regional de PriceCharting.
- **Aproximació per condició**: `Nou` → `new-price`; `Com nou`/`Molt bo`/`Bo` o sense
  condició → `cib-price`; `Acceptable` → `loose-price`, amb fallback a les altres
  tarifes. Els imports es mostren en **USD** tal com els retorna PriceCharting.
- **Cache i refresc setmanal**: cada cotització (i els `not_found`) porta `fetchedAt` i
  `expiresAt` a 7 dies dins `quotes.json`; el scraper només refresca les caducades.
- **Proveïdor** (`PRICE_SOURCE=auto` per defecte dins del scraper): si hi ha
  `PRICECHARTING_TOKEN` usa l'API oficial; si no, el scraper gratuït (FlareSolverr si
  `FLARESOLVERR_URL` està definit; si no, Chrome CDP local). Valors:
  `auto | scraper | api | off`.

Limitacions del scraper: depèn de les classes HTML de PriceCharting (`td.title`,
`td.console`, `td.used_price`, `td.cib_price`, `td.new_price`); si la web canvia el layout
caldrà ajustar-les. FlareSolverr és un contenidor extern (no es construeix al workflow) i
el primer repte pot trigar ~10-15 s; la resta de peticions de la sessió són ràpides. En
proves amb Docker Desktop en aquesta màquina, FlareSolverr ha resolt el repte i el
`scraper` ha escrit la cotització correctament. Respecta els termes d'ús de PriceCharting
i fes-ne un ús personal/raonable (una cerca per joc i refresc setmanal).

## Estructura

```
apps/
  api/                 Fastify API
    src/app.ts         Rutes HTTP i DTOs
    src/auth.ts        scrypt + cookie HttpOnly; hash SHA-256 del token a la BD
    src/catalog.ts     Lookup cache-first, single-flight, alta manual
    src/pricing.ts     Lectura del snapshot compartit, valoració i objectius
    src/config.ts      Configuració i càrrega opcional de .env
  scraper/             Servei de cotitzacions (Node lleuger + volum compartit)
    src/index.ts       Bucle de polling a l'API i escriptura del snapshot
    src/worker.ts      Cicle de refresc, TTL 7 dies, not-found i backoff
    src/flaresolverrScraper.ts   Client FlareSolverr + parser HTML (cheerio)
    src/pricechartingScraper.ts  Fallback local via Chrome CDP
    src/providers.ts   auto (API amb token o scraper) | scraper | api | off
  web/                 React + Vite
    src/components/    AuthScreen, Dashboard, AddGame, Scanner, Library
packages/
  price-store/         Format i lectura/escriptura atòmica de quotes.json
  db/                  Schema Drizzle, SQL de migració, seed, obertura SQLite
  launchbox/           Importador XML→SQLite, provider offline i CLI de sincronització
  providers/           Normalització GTIN, proveïdors EAN, IGDB, tipus de metadata
```

### Esquema de dades

- `users`, `sessions` (`users` inclou `share_slug` i `library_public`)
- `games` (joc canònic: nom, resum, portada, `igdb_id`, `launchbox_id`,
  `metadata_source`, desenvolupador, distribuïdor, gèneres, data de llançament, ESRB,
  `enrichment_attempted_at`)
- `products` (release/edició identificada per GTIN: títol, plataforma, regió, edició,
  font, confiança, verificat, payload cru)
- `library_items` (per usuari: joc, producte opcional, plataforma, físic/digital, estat,
  regió, condició, notes)
- `wishlist_items` (per usuari: joc, producte opcional, plataforma, notes; sense estat
  de propietat)
- `title_codes` (codi de títol normalitzat → joc, plataforma, regió, font) i `title_code_misses`
  (cache negativa de codis de títol)
- `lookup_cache` (resultats positius i negatius per GTIN)
- `external_accounts` (preparada per Steam/GOG/Epic/consola; encara sense OAuth)

## Configuració

Variables de `.env` (opcional; els valors per defecte funcionen):

| Variable | Defecte | Notes |
| --- | --- | --- |
| `PORT` | `3001` | Port de l'API |
| `HOST` | `127.0.0.1` | Interfície d'escolta |
| `DATABASE_PATH` | `data/videogames.db` | Relatiu a l'arrel del projecte o absolut |
| `WEB_ORIGIN` | `http://localhost:5173` | Origen permès a CORS |
| `COOKIE_SECURE` | `1` si `NODE_ENV=production`, si no `0` | Força `Secure` a la cookie de sessió (cal HTTPS) |
| `NEGATIVE_CACHE_TTL_DAYS` | `7` | TTL dels `not_found` |
| `UPCITEMDB_ENABLED` | `1` | `0` per desactivar el proveïdor extern |
| `TITLESCREEN_ENABLED` | `1` | `0` per desactivar la resolució de codis de títol amb Title Screen |
| `PRICE_QUOTES_FILE` | `./data/prices/quotes.json` (local) / `/data/prices/quotes.json` (Docker) | Snapshot compartit: l'API el llegeix i el scraper l'escriu |
| `PRICE_INTERNAL_TOKEN` | `local-price-scraper` | Secret Bearer entre l'API i el scraper; canvia'l en producció |
| `API_BASE_URL` | `http://127.0.0.1:3001` (scraper) / `http://api:3001` (compose) | URL interna on el scraper demana `/internal/price-targets` |
| `FLARESOLVERR_URL` | buit (local) / `http://flaresolverr:8191/v1` (compose) | Endpoint de FlareSolverr per resoldre Cloudflare; si és buit s'usa Chrome CDP local |
| `FLARESOLVERR_SESSION` | `vgm-scraper` | Nom de la sessió persistent de FlareSolverr |
| `PRICE_SOURCE` | `auto` | `auto` (API si hi ha token, si no scraper) \| `scraper` \| `api` \| `off` |
| `PRICECHARTING_TOKEN` | buit | Opcional: token de l'API oficial de PriceCharting; no cal per al scraper |
| `PRICE_SCRAPER_CHROME_PATH` | auto | Ruta a Chrome/Chromium (`CHROME_PATH` també s'accepta) |
| `PRICE_SCRAPER_HEADLESS` | `0` | `1` per headless (Cloudflare sovint el bloqueja); `0` = Chrome real fora de pantalla |
| `PRICE_SCRAPER_TIMEOUT_MS` | `45000` | Temps màxim d'espera del repte Cloudflare/càrrega |
| `PRICE_SCRAPER_MIN_INTERVAL_MS` | `2500` | Pausa mínima entre cerques |
| `PRICE_SCRAPER_POLL_SECONDS` | `30` | Cada quant el scraper consulta objectius nous/caducats a l'API |
| `PRICE_SCRAPER_FAILURE_BACKOFF_MINUTES` | `60` | Espera després d'un error del proveïdor per a un joc |
| `PRICE_REFRESH_DAYS` | `7` | Caducitat de les cotitzacions (refresc setmanal) |
| `BARCODE_REPORT_API_KEY` | — | Barcode Report v2 (opcional; 100 lookups/mes gratis) |
| `VAULT_API_KEY` | — | Vault / games.directory (opcional; 6/min gratis) |
| `EAN_SEARCH_TOKEN` | — | EAN-Search (opcional; de pagament) |
| `BARCODE_LOOKUP_API_KEY` | — | Barcode Lookup v3 (opcional) |
| `IGDB_CLIENT_ID` | — | Twitch App Client ID (opcional) |
| `IGDB_CLIENT_SECRET` | — | Twitch App Client Secret (opcional) |
| `LAUNCHBOX_DB_PATH` | `data/launchbox/launchbox.db` | Catàleg offline importat |
| `LAUNCHBOX_COVER_REGION` | `es` | Preferència de regió de portada: `es`, `eu`, `us`, `jp` |

## Web

- Pestanyes **Biblioteca**, **Desitjos** i **Compartir** a la barra superior (amb comptadors).
- Biblioteca amb estadístiques (jocs, títols, físics, digitals), filtre i eliminació.
- Biblioteca privada i pública: filtre per text, **filtre/vista per plataforma** amb
  comptador `títols teus / total LaunchBox`, barra de cobertura de la plataforma
  seleccionada i ordenació per nom, plataforma o condició (ascendent/descendent).
- **Regió dels jocs físics**: camp editable amb suggeriments (`PAL ES`, `PAL UK`,
  `NTSC US`…) a l'alta per codi, per nom, manual i a l'edició; es mostra a les targetes
  privades i públiques. Si no s'indica, s'hereda la regió del producte o del codi de títol.
- **Valoració aproximada**: targeta amb el valor estimat de la biblioteca física
  (PriceCharting, USD), jocs valorats/pendents i data de l'última actualització, tant a
  la biblioteca privada com a la pública.
- Plataformes amb noms canònics unificats a totes les vistes, formularis i desitjos.
- Afegir per **codi de barres / codi de títol**, per **nom** o manualment, tant a la
  biblioteca com a la llista de desitjos. El camp de codi accepta EAN/UPC o serials com
  `SLES-53044` (`SLES53044`, `SLES-53044/P`…); la previsualització mostra el codi de
  títol, la plataforma i la regió resolts, i la cerca per nom també admet serials.
  - Pestanya **Per nom**: cerca per títol (i plataforma opcional); resultats de LaunchBox
    offline primer i IGDB com a fallback; selecció del candidat, tria de plataforma
    (qualsevol de la llista canònica, no només les de la metadata), format/condició/notes
    i alta sense GTIN. Si no
    hi ha cap coincidència, s'obre l'alta manual amb el nom cercat precarregat i editable
    (i la plataforma del filtre, si n'hi ha).
- **Llista de desitjos**:
  - Agrupada per plataformes, amb xips de filtre per plataforma i comptadors.
  - Permet moure un joc d'una plataforma a una altra des del mateix desitjos.
  - Comprova duplicats (`ALREADY_WISHLISTED`) i que no tinguis ja el joc en aquella
    plataforma (`ALREADY_OWNED`).
  - Botó **Ja el tinc** per passar-lo a la biblioteca (esborra el desig i crea l'item).
- **Compartir**:
  - Activa/desactiva la biblioteca pública, amb slug personalitzable (`/u/:slug`),
    generació automàtica (`nom-xxxxxx`) si es deixa buit, enllaç per copiar i obertura en
    pestanya nova.
  - La pàgina pública `/u/:slug` té vista de només lectura amb cerca, estadístiques i
    targetes; no mostra correu, notes personals, desitjos ni dades d'adquisició.
- Escàner de càmera:
  - Usa `BarcodeDetector` natiu quan existeix (Chrome/Android).
  - **Fallback ZXing** (`@zxing/browser`, càrrega diferida) per a iPhone/Safari i navegadors
    sense `BarcodeDetector`; llegeix EAN-13, EAN-8, UPC-A i UPC-E.
  - Requereix HTTPS (o `localhost`) i permís de càmera; la CSP/Permissions-Policy ja
    permeten `camera=(self)`. Si tot falla, queda l'entrada manual.
- Si el codi no es troba, formulari d'alta manual amb el codi precarregat; si no es troba
  cap joc per nom, amb el títol precarregat i editable.
- **Editar joc**: botó ✎ a cada targeta de biblioteca i desitjos. Obre un diàleg per
  editar títol, plataforma, format/estat/condició (biblioteca) i notes. En desar es
  torna a cercar el títol a LaunchBox i, si no hi és, a IGDB; si no es troba a cap de les
  dues, la metadata es buida i la font passa a **Cap**.
- **Indicador de font de metadata**: cada targeta mostra una etiqueta **LaunchBox**,
  **IGDB** o **Cap** segons d'on s'han obtingut les dades del joc (també a la pàgina
  pública i al diàleg d'edició).
- **Escaneig ràpid** (per a col·leccions grans):
  - Casella **Escaneig ràpid** dins del mode “Codi de barres”; tria el format per defecte
    (Físic/Digital).
  - La càmera queda oberta i el lector encadena un codi rere un altre; cada lectura
    s’afegeix sola a la biblioteca o als desitjos.
  - Cua seqüencial en segon pla: la càmera no s’espera a la resposta de l’API; el
    processament es fa un per un per no saturar el proveïdor.
  - Feed en directe amb pendents / afegits / no trobats / errors, comptador de sessió,
    botó **Manual** per als codis no trobats i botó **Netejar** en acabar.
  - Beep de confirmació/error (Web Audio) i cooldown de 700 ms; el mateix codi s’ignora
    durant 3 s per evitar dobles lectures.
- **Mòbil**:
  - Breakpoints a 1080/900/680/380 px: graella a una columna, barra superior amb
    pestanyes a la segona línia, targetes a amplada completa en pantalles molt petites.
  - Inputs i selects a 16 px per evitar el zoom automàtic d'iOS; botons i icon-buttons
    amb objectiu tàctil de 40–44 px.
  - Xips de plataforma amb scroll horitzontal i `safe-area-inset` a la barra superior i
    al peu.
  - `overflow-x: clip` per evitar desbordaments horitzontals.

### Seguretat de sessions i tokens

- **Eliminat `localStorage`**: la sessió viu en una cookie `HttpOnly` que JavaScript no
  pot llegir; el codi web només fa `fetch` amb `credentials: "same-origin"`.
- **Cap token a la resposta**: `register`/`login` retornen només `{ user }`; el token
  viatja només dins el `Set-Cookie`. Es rebutgen `Authorization: Bearer` i `?token=`.
- **CSRF**: `SameSite=Lax` + CORS restringit als orígens configurats + bloqueig (`403`)
  de peticions `POST`/`PUT`/`PATCH`/`DELETE` amb un `Origin` no permès.
- **Logs**: Pino redacta capçaleres de cookie, `Authorization` i `Set-Cookie`; els
  endpoints no posen mai tokens a la URL.
- **Producció**: servir sobre HTTPS, `NODE_ENV=production` o `COOKIE_SECURE=1`, i mantenir
  web i API al mateix origen (o afegir l'origen exacte a `WEB_ORIGIN`/CORS).

## LaunchBox GamesDB (font offline prioritària)

- **Sense API pública oficial.** La web té endpoints interns no documentats i limitats;
  no es fan servir. La via oficial és `https://gamesdb.launchbox-app.com/Metadata.zip`
  (~107 MB; conté `Metadata.xml`, `Platforms.xml`, `Files.xml`, `Mame.xml`).
- `pnpm launchbox:sync` descarrega el ZIP si falta, extreu `Metadata.xml` en streaming
  (SAX) i construeix `data/launchbox/launchbox.db` amb transacció massiva:
  - `games`: 194.147 files (títol normalitzat, plataforma, data, overview, gèneres, ESRB,
    etc.).
  - `alternate_names`: 72.542 files.
  - `covers`: 376.591 files (només `Box - Front`, `Box - Front - Reconstructed`,
    `Fanart - Box - Front`, `Box - 3D`).
- El proveïdor `LaunchBox` obre el SQLite en només lectura, detecta canvis de `mtime` i
  no fa cap crida de xarxa per cercar; només la URL de portada apunta al CDN de LaunchBox.
- Llicència de les dades: no explícita; `robots.txt` permet `/` amb `use=reference`.
  Per a ús personal és raonable; abans de redistribuir o comercialitzar caldria confirmar-ho
  amb LaunchBox.
- **Plataformes unificades**: LaunchBox (`Sony Playstation 5`, `Microsoft Xbox One`…),
  IGDB (`PC (Microsoft Windows)`…), Title Screen (`ps2`…) i l'entrada manual es
  normalitzen a una llista canònica (`PlayStation 5`, `Xbox One`, `PC`, `PlayStation 2`…)
  definida a `packages/providers/src/platforms.ts` i compartida amb la web. Els valors
  antics de `products`, `title_codes`, `library_items` i `wishlist_items` es reescriuen
  automàticament en arrencar l'API.
- **Cobertura per plataforma**: els totals de títols únics per plataforma surten del
  SQLite offline de LaunchBox (`games` agrupats per plataforma canònica, calculat amb
  cache per `mtime`). L'API els retorna com a `platformTotals` a `/library` i a la
  biblioteca pública, i la web els combina amb els títols únics de l'usuari per mostrar
  `teus / total` i el percentatge de cobertura.

## Proves i verificació

- `packages/providers`: 33 tests (normalització GTIN, dígit de control, inferència i
  unificació de plataformes, neteja de títols, codis de títol/Title Screen, UPCitemdb,
  Barcode Report, Vault, EAN-Search, Barcode Lookup, IGDB i PriceCharting amb `fetch`
  mockejat).
- `packages/launchbox`: 5 tests (importació XML→SQLite, noms alternatius, preferència de
  plataforma, Stripping d'edició, cerca parcial per prefix/subcadena, tria de portada per
  regió, DB absent i recompte de títols per plataforma canònica).
- `apps/scraper`: 7 tests (parser de preus, cicle de refresc TTL 7 dies, not-found, backoff, snapshot atòmic i client/parser de FlareSolverr).
- `apps/scraper` + `packages/providers` + `packages/launchbox` + `apps/api`: **80 tests** en total.
- `apps/api`: 35 tests (31 d'integració + 4 de preus): auth amb cookie HttpOnly i rebuig de Bearer/query
  token, multi-usuari, cache-first, cache negativa, alta manual, prioritat LaunchBox →
  IGDB, fallback IGDB, IGDB caigut, cerca IGDB, cerca per nom amb prioritat/fallback,
  alta per metadata a biblioteca i desitjos, edició de títol amb recerca de metadata
  LaunchBox/IGDB/Cap, lookup/cache/cerca/alta de codis de títol (SLES-53044) i alta
  manual de serials, normalització de plataformes i migració de valors antics, regió dels
  jocs físics (alta, edició i rebuig en digital), `platformTotals` de LaunchBox,
  valoració de només lectura des del snapshot compartit, objectius interns del scraper,
  desitjos agrupats/moguts/duplicats/convertits, compartició pública i privadesa).
- Verificat manualment: `pnpm launchbox:sync` (194.147 jocs / 72.542 àlies / 376.591
  portades), consultes reals de LaunchBox per als 5 codis seed, portades 200 al CDN,
  lookup de `5030917245886` amb enriquiment LaunchBox, i flux real de desitjos +
  biblioteca pública via `pnpm dev` (incloent `/u/:slug`). Scraper PriceCharting provat
  en directe amb Chrome real: Forspoken PS5 PAL, Tekken 5 PS2 PAL i Gran Turismo PS PAL.

## Docker i producció

Hi ha tres imatges publicades a GHCR pel workflow de GitHub Actions:

- `ghcr.io/krosk93/videogame-manager-api` (API Fastify; rutes a l'arrel; usuari `node`,
  healthcheck `/health`, porta interna 3001; munta `price-data` en **només lectura**).
- `ghcr.io/krosk93/videogame-manager-scraper` (Node lleuger; demana els objectius a
  l'API, scrapeja PriceCharting via FlareSolverr i escriu `quotes.json` al volum
  `price-data`).
- `ghcr.io/krosk93/videogame-manager-web` (Nginx només estàtic: build de Vite + fallback
  SPA per `/u/:slug`, porta interna 8080). **No fa proxy de l'API.**

Arrencada amb `docker-compose.yml`:

```bash
cp .env.production.example .env   # ajusta PUBLIC_URL, COOKIE_SECURE, claus opcionals…
docker compose pull
docker compose up -d
```

- El contenidor `web` escolta a `127.0.0.1:${WEB_PORT:-8080}` i només serveix la SPA.
- L'API escolta a `127.0.0.1:${API_PORT:-3001}` (publicada a loopback perquè el proxy
  invers hi arribi). El proxy invers ha de fer:
  - `/api/*` → `http://127.0.0.1:3001/*` **retallant `/api`** (la API no té prefix).
  - `/*` → `http://127.0.0.1:8080` (estàtic).
- Dades persistents al volum `app-data` muntat a `/data`: `videogames.db`,
  `launchbox/launchbox.db` i `launchbox/Metadata.zip`.
- Volum compartit `price-data` muntat a `/data/prices`: **`:ro` al contenidor `api`** i
  lectura/escriptura al contenidor `scraper` (`/data/prices/quotes.json`). El `scraper`
  espera que l'API estigui `healthy` i li demana els objectius cada 30 s amb
  `PRICE_INTERNAL_TOKEN`; l'API només llegeix el snapshot per calcular les valoracions.
- El servei extern **`flaresolverr`** (`ghcr.io/flaresolverr/flaresolverr:latest`) resol
  el repte Cloudflare amb Selenium + undetected-chromedriver. El `scraper` li envia
  `sessions.create` / `request.get` / `sessions.destroy`.
- **Xarxes separades**: `app-net` (exposada al proxy invers: `api` + `web`) i `price-net`
  (privada: `api` + `scraper` + `flaresolverr`). El `scraper` i `flaresolverr` **no són a
  `app-net`** ni publiquen ports, així que el proxy invers no els pot veure. `price-net`
  no és `internal: true` perquè `flaresolverr` necessita sortir a Internet per resoldre
  el repte de PriceCharting; la privadesa ve donada per no publicar ports ni compartir
  xarxa amb el proxy. Si el teu proxy invers fa servir una xarxa externa (p. ex. `npm`),
  posa-hi només `api` i `web`, i crea una segona xarxa per a `api`, `scraper` i
  `flaresolverr`.
- **Primer arrencada**: l'entrypoint de l'API descarrega `Metadata.zip` (~107 MB) i
  importa el catàleg LaunchBox dins el volum (~1–2 min). És best-effort: si falla,
  l'API arrenca igualment. Posa `LAUNCHBOX_AUTO_SYNC=0` per saltar-ho; per refrescar el
  catàleg més tard: `docker compose run --rm api /app/apps/api/node_modules/.bin/tsx /app/packages/launchbox/src/sync.ts --refresh`.
- **HTTPS**: el proxy invers (Caddy, Traefik, Nginx…) acaba TLS i fa les dues rutes
  anteriors. Configura `PUBLIC_URL=https://el-teu-domini` i `COOKIE_SECURE=1`; cal
  mantenir el `Host` original (`Host $host`/`X-Forwarded-Host`).
  Exemple Caddy:
  ```caddyfile
  games.example.com {
      handle_path /api/* {
          reverse_proxy 127.0.0.1:3001
      }
      handle {
          reverse_proxy 127.0.0.1:8080
      }
  }
  ```
  `handle_path` retalla `/api` automàticament; l'API rep `/auth/register`, `/lookup/...`.
  Exemple Nginx (la barra final de `proxy_pass` és la que retalla `/api/`):
  ```nginx
  location /api/ {
      proxy_pass http://127.0.0.1:3001/;
      proxy_set_header Host $host;
      proxy_set_header X-Forwarded-Proto $scheme;
  }
  location / {
      proxy_pass http://127.0.0.1:8080;
      proxy_set_header Host $host;
      proxy_set_header X-Forwarded-Proto $scheme;
  }
  ```
- Si el proxy escolta en un altre host/container, publica els ports amb `API_BIND=0.0.0.0`
  i `WEB_BIND=0.0.0.0` (millor fer-ho només a la xarxa interna de Docker).
- **Sense baixar imatges de GHCR** (desenvolupament o servidor amb codi): `docker compose up -d --build`.
- `docker compose up -d` amb imatges locals existents no torna a construir; usa
  `docker compose pull` per actualitzar o `IMAGE_TAG=<tag>` per fixar una versió.
- Salut: `docker compose ps` mostra `healthy`; logs: `docker compose logs -f api scraper web`.
- Seguretat de la imatge web: Nginx amb `server_tokens off`, CSP (només imatges de
  LaunchBox/IGDB i estils inline necessaris), `X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy` i `Permissions-Policy` (càmera per a l'escàner). L'API corre com a
  usuari `node` amb `no-new-privileges`.
- Arquitectura publicada: `linux/amd64`. Per afegir `linux/arm64`, amplia la matriu de
  `platforms` del workflow (cal `docker/setup-qemu-action`).

### URI de l'API des del frontend

El frontend no porta cap URL d'API compilada: `apps/web/src/runtimeConfig.ts` llegeix
`window.__VGM_CONFIG__.apiBaseUrl` del fitxer `/config.js`, que es carrega abans del
bundle. Per defecte és **`/api`**, o sigui que les peticions són `/api/auth/login`,
`/api/library`, etc. El proxy invers retalla `/api` abans d'enviar-les a l'API.

- **Desenvolupament**: `apps/web/public/config.js` té `apiBaseUrl: "/api"`; el proxy de
  Vite (`vite.config.ts`) retalla `/api` cap a `http://127.0.0.1:3001`. No cal tocar res.
- **Docker**: el script `apps/web/docker-entrypoint.d/40-vgm-config.sh` s'executa a
  l'arrencada del contenidor `web`, genera `/usr/share/nginx/html/config.js` a partir de
  `API_BASE_URL` i ajusta la CSP (`connect-src`) si la URL és absoluta. No cal
  reconstruir la imatge: reinicia el contenidor `web`.
  Valors acceptats: ruta relativa (`/api`, per defecte; `/` o buit = arrel de l'origen) o
  URL absoluta (`https://api.example.com/api` o `https://api.example.com`).

**Cas A — mateix origen amb el proxy retallant `/api` (per defecte):**
- `.env`: `API_BASE_URL=/api`, `PUBLIC_URL=https://games.example.com`,
  `COOKIE_SECURE=1`, `API_BIND=127.0.0.1`, `API_PORT=3001`, `WEB_BIND=127.0.0.1`,
  `WEB_PORT=8080`.
- El proxy fa `/api/*` → `127.0.0.1:3001/*` (sense `/api`) i `/*` → `127.0.0.1:8080`.
- La cookie `vgm_session` és first-party (`Secure; HttpOnly; SameSite=Lax`); l'`Origin`
  permès és `PUBLIC_URL`.
- Validació: `curl https://games.example.com/config.js` ha de retornar
  `{ apiBaseUrl: "/api" }`; `curl https://games.example.com/api/health` → `{"ok":true}`.

**Cas B — API en un altre origen (p. ex. subdomini):**
- `.env`: `API_BASE_URL=https://api.example.com/api` (o `https://api.example.com` si
  l'API és a l'arrel d'aquell host), `PUBLIC_URL=https://app.example.com`,
  `COOKIE_SECURE=1`.
- El proxy ha de retallar `/api` també en aquest host (`https://api.example.com/api/*` →
  API `/*`).
- El frontend crida la URL absoluta amb `credentials: "include"` i la CSP afegeix
  automàticament l'origen de l'API a `connect-src`.
- L'API ha de rebre l'origen `https://app.example.com` (`PUBLIC_URL`) i respondre CORS
  amb `Access-Control-Allow-Credentials: true`. La cookie és host-only de
  `api.example.com`: perquè el navegador l'enviï amb `SameSite=Lax`, tots dos hostnames
  han de compartir domini registrable (`app.example.com` + `api.example.com`). Un domini
  completament diferent requeriria `SameSite=None`.

### GitHub Actions

`.github/workflows/docker-publish.yml` s'executa en `push` a `main`, tags `v*`,
`pull_request` i manualment. Matriu amb `api`, `scraper` i `web`:

1. `docker/setup-buildx-action`
2. `docker/login-action` a `ghcr.io` (només fora de PRs; `GITHUB_TOKEN` amb
   `packages: write`)
3. `docker/metadata-action`: tags `latest` (branca per defecte), branca, `sha-<short>`,
   i semver per tags git
4. `docker/build-push-action`: build i push (push desactivat en PRs), cache GHA per
   servei

### Notificació post-publicació (webhook)

**Opció A — recomanada: job `notify` del mateix workflow.** Quan la matriu
`build-and-push` (API + scraper + web) acaba correctament i no és una PR, el job `notify` fa un
`POST` JSON a la URL indicada amb els tags publicats. Si la variable no existeix,
s'omet sense fallar.

Configura els secrets del repositori (Settings → Secrets and variables → Actions, o CLI):

```bash
gh secret set DEPLOY_WEBHOOK_URL --repo krosk93/videogame-manager --body 'https://deploy.example.com/hooks/images'
# Opcionals:
gh secret set DEPLOY_WEBHOOK_TOKEN --repo krosk93/videogame-manager --body '<token>'
gh secret set DEPLOY_WEBHOOK_SECRET --repo krosk93/videogame-manager --body '<hmac-secret>'
```

Payload:
```json
{
  "event": "images_published",
  "repository": "krosk93/videogame-manager",
  "sha": "<full-sha>",
  "short_sha": "<7-chars>",
  "ref": "main",
  "run_url": "https://github.com/krosk93/videogame-manager/actions/runs/<id>",
  "tag": "latest",
  "images": [
    { "name": "api", "image": "ghcr.io/krosk93/videogame-manager-api:latest", "sha_image": "ghcr.io/krosk93/videogame-manager-api:sha-<7-chars>" },
    { "name": "web", "image": "ghcr.io/krosk93/videogame-manager-web:latest", "sha_image": "ghcr.io/krosk93/videogame-manager-web:sha-<7-chars>" },
    { "name": "scraper", "image": "ghcr.io/krosk93/videogame-manager-scraper:latest", "sha_image": "ghcr.io/krosk93/videogame-manager-scraper:sha-<7-chars>" }
  ]
}
```

Capçaleres: `Content-Type: application/json`, `X-GitHub-Event: images_published`,
`X-GitHub-Delivery: <run_id>-<attempt>`, i opcionalment `Authorization: Bearer <token>`
(si `DEPLOY_WEBHOOK_TOKEN`) i `X-Hub-Signature-256: sha256=<hmac>` (si
`DEPLOY_WEBHOOK_SECRET`). El job reintenta 3 cops amb `curl --fail-with-body`; el receptor
ha de respondre `2xx` ràpidament i fer la desplegada en segon pla. Fes-lo idempotent per
`X-GitHub-Delivery`/`sha`.

**Opció B — webhook natiu del repositori (Workflow runs).** Settings → Webhooks → Add
webhook:
- Payload URL: `https://deploy.example.com/hooks/github`
- Content type: `application/json`
- Secret: un secret HMAC
- Events: *Let me select individual events* → **Workflow runs** (`workflow_run`)

O via API:
```bash
cat > /tmp/hook.json <<'JSON'
{
  "name": "deploy",
  "active": true,
  "events": ["workflow_run"],
  "config": {
    "url": "https://deploy.example.com/hooks/github",
    "content_type": "json",
    "secret": "el-teu-secret"
  }
}
JSON
gh api repos/krosk93/videogame-manager/hooks --input /tmp/hook.json
```

El payload és el de `workflow_run` (arriba per `requested`, `in_progress` i `completed`):
cal filtrar `action === "completed"`, `workflow_run.conclusion === "success"`,
`workflow_run.name === "Build and publish Docker images"`, `workflow_run.event !== "pull_request"`
i comprovar `X-Hub-Signature-256` sobre el cos cru abans d'actuar. Exemple de verificació
(Python):
```python
import hashlib, hmac
expected = "sha256=" + hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
assert hmac.compare_digest(expected, headers.get("X-Hub-Signature-256", ""))
```
GHCR no envia un webhook de repositori directe per “paquet publicat”; el senyal fiable és
`workflow_run` (opció B) o el job `notify` (opció A), que només s'executa si totes dues
imatges s'han construït i pujat correctament.

## Limitacions conegudes i següents passos

- **Comptes digitals**: encara no hi ha OAuth ni sincronització. Ordre recomanat:
  Steam (OpenID + `GetOwnedGames`), després GOG; Epic/Xbox/PlayStation/Nintendo tenen
  APIs no oficials o inexistents i s'han de tractar com a adaptadors opcionals amb risc.
- **IGDB a la UI**: l'enriquiment és automàtic i la web ja mostra portades i gèneres;
  falta un selector de candidats IGDB al formulari manual (l'endpoint ja existeix).
- **Proveïdors EAN**: per activar Barcode Report / Vault / EAN-Search / Barcode Lookup
  calen claus al `.env`. La cadena i la cache global ja estan preparades; els límits de
  cada pla són els del proveïdor.
- **Edició**: el títol editat és el del joc canònic (compartit entre usuaris i
  productes); els camps d'ítem (format, condició, notes, plataforma) són per usuari.
- **Producció**: TLS, cookies/headers de seguretat, rate limiting, còpia de seguretat del
  fitxer SQLite (Litestream o similar) i migració a Turso/Postgres si es necessiten
  diverses instàncies de l'API. En servir la web build estàtica cal fallback SPA cap a
  `index.html` perquè `/u/:slug` funcioni en recàrregues (Vite dev ja ho fa).
- **Compartició**: el slug és l'únic identificador públic; no hi ha contrasenya ni
  caducitat. Es pot desactivar o canviar en qualsevol moment.
