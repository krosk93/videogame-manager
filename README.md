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
pnpm test        # tests de providers, API i web (SQLite en memòria, sense xarxa)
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
string. Les rutes públiques (`/public/...`, `/health`, `/auth/registration`,
`/auth/register`, `/auth/login`) no requereixen sessió. Les rutes `/admin/...` requereixen
sessió amb rol `admin` (un usuari normal rep `403`).

| Mètode | Ruta | Descripció |
| --- | --- | --- |
| GET | `/health` | Estat |
| POST | `/auth/register` | `{ email, password, name?, invite? }` → `{ user }` + `Set-Cookie`. En mode `invite` cal `invite` (token d'invitació d'un sol ús); en mode `closed` retorna 403 `REGISTRATION_CLOSED` |
| POST | `/auth/login` | `{ email, password }` → `{ user }` + `Set-Cookie` |
| POST | `/auth/logout` | Tanca la sessió i esborra la cookie |
| GET | `/auth/me` | Usuari autenticat (`role`: `user` o `admin`) |
| GET | `/auth/registration` | **Públic.** Mode de registre actiu `{ mode }` (`open` \| `invite` \| `closed`) |
| GET | `/admin/registration` | **Admin.** Mode de registre actiu |
| PUT | `/admin/registration` | **Admin.** `{ mode }` → canvia el mode de registre (`open`, `invite`, `closed`) |
| GET | `/admin/invitations` | **Admin.** `{ mode, invitations }` (token, nota, estat, correu que l'ha fet servir) |
| POST | `/admin/invitations` | **Admin.** `{ note? }` → crea una invitació d'un sol ús `{ invitation }` |
| DELETE | `/admin/invitations/:id` | **Admin.** Revoca/elimina una invitació |
| GET | `/admin/prices` | **Admin.** Resum dels preus CSV (`count`, `platforms`, `latestPriceDate`, `lastImport`) |
| POST | `/admin/prices` | **Admin.** `{ filename?, csv }` → importa el CSV de preus; emparella cada fila amb el catàleg fuzzy i retorna `{ importedRows, skippedRows, totalRows, matchedRows, reviewRows, errors, summary }` (400 `INVALID_PRICE_CSV` si la capçalera no és vàlida) |
| DELETE | `/admin/prices` | **Admin.** Esborra tots els preus CSV i l'historial d'importacions |
| GET | `/admin/prices/matches` | **Admin.** `?status=review\|all&limit=…` → llista de coincidències de preus (`matchedTitle`, `matchStatus`, `matchScore`, `resolvedGameId`…) i comptadors per estat (`exact`, `alias`, `fuzzy`, `manual`, `unmatched`) |
| PUT | `/admin/prices/:id/match` | **Admin.** `{ documentId, saveAlias? }` → reassigna manualment una fila de preus a un document de cerca (`launchbox:<id>` o `game:<uuid>`) i desa l'àlies per a futures importacions |
| GET | `/lookup/:code` | Lookup cache-first. Accepta **EAN/UPC** o **codi de títol** (`SLES-53044`, `SLES53044`, `SLUS20872`…). Retorna `kind: "barcode"` o `kind: "title_code"`. 404 `LOOKUP_NOT_FOUND` si no apareix; 503 `PROVIDER_UNAVAILABLE` si el proveïdor falla |
| GET | `/search?q=…&platform=…&limit=…` | Cerca per nom o codi de títol. Si `q` és un serial (`SLES-53044`) el resol; si no, cerca fuzzy sobre l'índex SQLite FTS5 derivat (LaunchBox + catàleg local), amb IGDB com a fallback. Retorna `{ results, source }` |
| GET | `/igdb/search?q=…` | Cerca candidats directament a IGDB (requereix IGDB configurat). 503 `IGDB_NOT_CONFIGURED` si no ho està |
| GET | `/library` | Llista els jocs de l'usuari (`items`) i `platformTotals` (títols únics per plataforma segons LaunchBox) |
| GET | `/library/valuation` | Valoració aproximada de la biblioteca física a partir dels preus CSV importats (`configured`, `source: "csv" \| null`, `currency`, `totalCents`, `totalPhysicalItems`, `valuedItems`, `unvaluedItems`, `updatedAt`) |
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
`req.headers.authorization` i `res.headers["set-cookie"]`. El client web no desa cap token a `localStorage`; la sessió viu només a la cookie HttpOnly.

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

## Rols i control de registre

- Rols `user` i `admin` a `users.role`. Els correus indicats a `ADMIN_EMAILS`
  (separats per comes) es promocionen automàticament a `admin` en arrencar l'API i en
  registrar-se; la resta de comptes són `user`.
- El panell **Admin** de la web (només visible per a administradors) permet controlar el
  registre i gestionar els preus:
  - **Mode de registre**: `open` (per defecte, qualsevol es pot registrar), `invite`
    (només amb un enllaç d'invitació) o `closed` (ningú no es pot registrar).
  - **Invitacions**: generar enllaços d'un sol ús (`/register?invite=<token>`), copiar-los,
    veure'n l'estat (activa o utilitzada i per quin correu) i revocar-los/eliminar-los.
    Cada token només permet crear un compte; un cop consumit no es pot reutilitzar. Els
    enllaços només són necessaris en mode `invite`.
  - **Preus CSV**: pujar, consultar el resum i esborrar el fitxer de preus.
- El registre des de la pantalla d'accés s'adapta al mode actiu: amaga/desactiva la
  pestanya de registre en mode `closed`, demana el codi d'invitació en mode `invite` i
  llegeix el token de la URL `/register?invite=...`.

### Cerca fuzzy i emparellament de títols

Els títols de les diferents fonts (LaunchBox, catàleg local/proveïdors de codi de barres i
CSV de preus) no coincideixen literalment. En lloc d'OpenSearch, s'usa un índex derivat a
**SQLite FTS5 amb tokenitzador `trigram`** dins de la mateixa base de dades:

- `packages/search` defineix la interfície genèrica `SearchIndex`
  (`upsertDocuments`, `deleteDocuments`, `getDocument`, `search`, `clear`) i
  l'adaptador `createSqliteSearchIndex`. La mateixa interfície permetria canviar a
  OpenSearch més endavant sense tocar la capa de negoci.
- Taules derivades: `search_documents` (títol, normalized/compact key, plataforma, any,
  font), `search_aliases` (àlies de títol indexats) i `search_fts` (taula virtual FTS5
  `title, aliases`). Els àlies manuals es guarden a `title_aliases` i sobreviuen als
  reindexats.
- `apps/api/src/search.ts` (`createSearchService`) sincronitza:
  1. **LaunchBox** (en arrencar l'API o quan canvia el fitxer, segons `mtime`/mida) amb
     títols i noms alternatius.
  2. **Catàleg canònic** (`games`) amb els títols dels productes de codi de barres com a
     àlies.
- La puntuació combina normalització (accents, puntuació, `&`, espais), coincidència
  exacta/àlies, Levenshtein, Jaro-Winkler i cobertura de tokens. Els números de saga
  (`FIFA 23` vs `FIFA 24`) i numerals romans (`Final Fantasy VII` vs `VIII`) es penalitzen
  fort per evitar falsos positius, i la plataforma filtra els candidats.
- **Importació de preus**: cada fila es neteja (tags entre claudàtors com `[5 Screw]` o
  `[Homebrew]`) i es resol contra l'índex (exacte → àlies → fuzzy) abans de desar-se a
  `price_entries`, juntament amb `match_status`, `match_score`, `matched_title`,
  `resolved_source`, `resolved_external_id` i `resolved_game_id`. Per lot, la resolució
  usa una caché per plataforma perquè 2.700 files es processin en pocs segons.
- La valoració busca primer per `resolved_game_id` i per `launchbox_id`, i manté la
  concordança per títol normalitzat com a fallback per a dades antigues.
- Les coincidències `fuzzy` o `unmatched` apareixen al panell Admin per revisar-les;
  en assignar un joc es desa un àlies manual que s'aplicarà a les properes importacions.

### Valoració aproximada amb CSV de preus

No hi ha scraper ni servei extern de cotitzacions: els preus s'importen manualment com a
CSV des del panell Admin o amb `POST /admin/prices`.

- **Format admès** (com el fitxer d'exemple `game_prices.csv`):
  `game,console,loose_val,complete_val,new_val,date(D/M/Y)`. El parser CSV suporta camps
  entre cometes (noms amb comes), `N/A` o vals buits, i dates `D/M/Y` o ISO. Les consoles
  `nes`, `super-nintendo` i `nintendo-64` (i també el nom canònic de la plataforma) es
  mapen a les plataformes canòniques.
- Les files sense cap preu se salten; les files invàlides no aturen la importació i es
  retornen a `errors` amb la línia i el motiu. Reimportar un mateix títol+plataforma
  actualitza les tarifes (upsert a `price_entries`).
- **Càlcul**: només entren els jocs **físics**; els digitals no es valoren. Per condició:
  `Nou` → `new_val`; `Com nou`/`Molt bo`/`Bo` o sense condició → `complete_val`;
  `Acceptable` → `loose_val`, amb fallback a les altres tarifes si falta valor. Els
  imports són en **USD** (els valors del CSV s'interpreten com a dòlars i es guarden en
  centaus). La data mostrada surt de `date(D/M/Y)` (o de la data d'importació si falta).
- La concordança de títol normalitza accents, puntuació i majúscules; `GET
  /library/valuation` i `GET /public/libraries/:slug/valuation` retornen
  `{ configured, source, currency, totalCents, totalPhysicalItems, valuedItems,
  unvaluedItems, updatedAt }`. Sense cap preu importat, `configured` és `false` i la
  targeta de la biblioteca pública no es mostra.

## Estructura

```
apps/
  api/                 Fastify API
    src/app.ts         Rutes HTTP i DTOs
    src/auth.ts        scrypt + cookie HttpOnly; hash SHA-256 del token a la BD
    src/catalog.ts     Lookup cache-first, single-flight, alta manual
    src/pricing.ts     Parser CSV de preus, emparellament fuzzy i valoració
    src/search.ts      Índex derivat LaunchBox/jocs, àlies manuals i resolució de títols
    src/config.ts      Configuració i càrrega opcional de .env
  web/                 React + Vite
    src/components/    AuthScreen, Dashboard, AddGame, Scanner, Library, AdminPanel…
packages/
  db/                  Schema Drizzle, SQL de migració, seed, obertura SQLite
  launchbox/           Importador XML→SQLite, provider offline i CLI de sincronització
  providers/           Normalització GTIN, proveïdors EAN, IGDB, tipus de metadata
  search/              Interfície SearchIndex + adaptador SQLite FTS5 trigram i puntuació
```

### Esquema de dades

- `users`, `sessions` (`users` inclou `role`, `share_slug` i `library_public`)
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
- `app_settings` (clau/valor; inclou `registration_mode`)
- `invitations` (tokens d'invitació d'un sol ús, notes, creador i usuari que l'ha consumit)
- `price_entries` (preus CSV per títol normalitzat + plataforma: loose/complete/new, data
  i resolució fuzzy: estat, puntuació, títol coincident, `resolved_game_id`, font externa)
  i `price_imports` (historial d'importacions amb nom de fitxer i comptadors)
- `search_documents` (índex derivat de LaunchBox i jocs), `search_aliases` i `search_fts`
  (FTS5 trigram), i `title_aliases` (àlies manuals persistents)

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
| `ADMIN_EMAILS` | buit | Correus separats per comes promocionats automàticament a `admin` |
| `BARCODE_REPORT_API_KEY` | — | Barcode Report v2 (opcional; 100 lookups/mes gratis) |
| `VAULT_API_KEY` | — | Vault / games.directory (opcional; 6/min gratis) |
| `EAN_SEARCH_TOKEN` | — | EAN-Search (opcional; de pagament) |
| `BARCODE_LOOKUP_API_KEY` | — | Barcode Lookup v3 (opcional) |
| `IGDB_CLIENT_ID` | — | Twitch App Client ID (opcional) |
| `IGDB_CLIENT_SECRET` | — | Twitch App Client Secret (opcional) |
| `LAUNCHBOX_DB_PATH` | `data/launchbox/launchbox.db` | Catàleg offline importat |
| `LAUNCHBOX_COVER_REGION` | `es` | Preferència de regió de portada: `es`, `eu`, `us`, `jp` |

## Web

La interfície de `apps/web` fa servir una identitat **neo-retro arcade (variant arcade
modern)** amb base fosca, tipografia pixel local OFL (WOFF2 a `public/fonts`, només en
títols de pàgina/secció, logo i HUD), cos en sans del sistema i accents jeràrquics:
**cian** per a CTA/focus/actiu, **magenta** per a selecció/secundari i **groc** per a
highlights/avisos; perill en vermell/coral i èxit en verd. Els efectes CRT/scanline són
estàtics i subtils, només decoratius (HUD, vores i estats buits), mai sobre contingut, i
respecten `prefers-reduced-motion`. Els estils són modulars a `apps/web/src/styles/`
(`tokens`, `base`, `layout`, `components`, `views`). La tipografia pixel local és
**Press Start 2P** (Google Fonts, SIL Open Font License 1.1), amb el WOFF2 i la llicència
`OFL.txt` a `apps/web/public/fonts/`.

- **Rutes reals amb History API** (`src/routes.ts`): `/` (Inici amb resum de la
  col·lecció), `/library` (Biblioteca), `/wishlist` (Desitjos), `/share` (Compartir) i
  `/admin` (només admin; un usuari normal és redirigit a `/` sense cridar endpoints
  admin). `/register?invite=...` i `/u/:slug` es mantenen, i qualsevol path desconegut
  redirigeix a `/`. Suport de `popstate`, recàrrega directa i focus al títol principal en
  canviar de secció.
- **Shell autenticat**: HUD superior a escriptori (≥768 px) amb logo, navegació primària,
  CTA **Afegir joc** i menú d'usuari (idioma i tancar sessió; Admin també al menú a
  mòbil). A mòbil (<768 px), HUD mínim amb logo i menú d'usuari + **dock inferior fix**
  (Inici, Biblioteca, CTA central Afegir, Desitjos, Compartir) amb `safe-area-inset` i
  `padding-bottom` per no tapar contingut.
- **Inici**: resum de la col·lecció (total, títols únics, físics i digitals), valoració
  aproximada, resum de Desitjos amb vista prèvia breu i accessos a Biblioteca, Desitjos,
  Compartir i Admin (si escau). Col·lecció buida → estat d'acollida amb CTA Afegir joc.
  Errors parcials de valoració o desitjos no amaguen la resta d'Inici.
- **Biblioteca**: cerca immediata (títol, títol de producte, plataforma, regió, condició,
  notes i GTIN), filtre per plataforma amb comptadors i cobertura LaunchBox, filtre per
  propietat (Tots/Físic/Digital), ordenació (nom, plataforma, condició; asc/desc),
  resum compacte de resultats i **graella de portades per defecte + llista compacta**
  amb preferència `localStorage['vgm.libraryView']` (només `grid` | `list`; invàlid o
  bloquejat → `grid`). La cerca, filtres, ordenació i vista es conserven en canviar de
  secció. `VirtualGrid` virtualitza (>40 elements) en ambdós modes; portades amb aspecte
  reservat, `loading='lazy'`, `decoding='async'`, hosts permesos i placeholder local
  determinista amb inicials.
- **Targetes i accions**: informació primària (portada, títol, plataforma, format,
  condició, estat si no és `owned`, valor si existeix) i secundària discreta (font de
  metadata LaunchBox/IGDB/Cap sempre visible, fins a 2 gèneres, regió/edició, GTIN, notes).
  **Editar i eliminar sempre visibles** a graella i llista com a botons d'icona amb
  `aria-label` i tooltip; eliminar passa sempre per un diàleg de confirmació accessible
  (mai `window.confirm`).
- **Alta de joc unificada** (`AddGameFlow` des del HUD/dock o del context de
  Biblioteca/Desitjos): diàleg modal centrat a escriptori, full-screen sheet a mòbil, amb
  focus atrapat/restaurat, bloqueig de scroll i tancament amb Esc/backdrop/botó si no és
  busy. Modes **Codi** (entrada manual + escàner), **Nom** (cerca) i **Manual**, amb
  previsualització abans de confirmar; codi no trobat o cerca sense resultats obre Manual
  precarregat. Després d'afegir es tanca (excepte mode ràpid) i un toast anuncia el nom.
- **Escàner i mode ràpid**: `BarcodeDetector` natiu amb fallback ZXing carregat amb
  `import()` dinàmic (chunk separat), EAN-13/EAN-8/UPC-A/UPC-E, beep, cooldown de 700 ms i
  finestra de duplicat de 3 s. La càmera només s'activa per acció explícita, s'atura en
  tancar/desmuntar i mostra errors clars (permís denegat, context no segur, càmera no
  disponible) amb alternativa manual. El mode ràpid obre una **vista dedicada a pantalla
  completa** dins del flux amb càmera, feed pendent/afegit/no trobat/error, comptadors,
  **Manual**, **Netejar** (desactivat mentre hi ha feina pendent) i tornada a l'alta.
- **Desitjos**: agrupats per plataforma amb xips i comptadors, edició, eliminació amb
  confirmació, moviment de plataforma i **Ja el tinc** amb estats busy i errors traduïts
  (`ALREADY_WISHLISTED`, `ALREADY_OWNED`); reutilitza les mateixes targetes/primitives.
- **Edició**: `EditItemModal` és un diàleg amb focus atrapat/restaurat, camps etiquetats,
  ajuda i errors inline; en desar es torna a cercar el títol a LaunchBox i després a IGDB.
- **Compartir**: estat públic, slug amb prefix `/u/`, estat brut/desat, validació existent
  (3–40 caràcters; generació automàtica si buit), enllaç actiu amb còpia i confirmació
  accessible, obertura en pestanya nova (`rel="noopener noreferrer"`), explicació de
  privadesa i errors visibles.
- **Biblioteca pública** (`/u/:slug`): només lectura, nom del propietari, cerca, filtre
  per plataforma, ordenació, estadístiques, valoració i targetes amb la mateixa identitat;
  sense correu, notes, desitjos, dades d'adquisició ni accions d'edició. 404 amable per
  slug inexistent/no públic, selector d'idioma i enllaç discret a GameShelf.
- **Valoració aproximada**: compacta a Biblioteca i pública, amb estats de càrrega, no
  configurada i error; imports amb `formatMoney` i dates amb `formatDate`; no mostra zeros
  enganyosos sense preus CSV.
- **Administració** (densa, dins la mateixa identitat): subseccions **Registre i
  invitacions**, **Preus CSV** i **Revisió de coincidències**; totes les operacions
  existents (mode de registre, crear/copiar/revocar invitacions, pujar/esborrar CSV amb
  resum i errors per línia, cerca i assignació de coincidències desant àlies) amb
  confirmació pròpia per a accions destructives i targetes/llistes llegibles a mòbil.
- **Multilingüe (ca/es/en)**: tots els textos, `aria-label`, títols, placeholders i
  missatges passen per `t()` amb claus a `locales/es.ts` i `locales/en.ts`; interpolació
  per variables, `document.documentElement.lang` actualitzat, dates/nombres/imports amb
  `Intl` i valors canònics de BD sense traduir. El to desenfadat (humor gamer lleuger)
  només apareix en estats buits, èxits i errors no crítics; formularis, navegació,
  confirmacions destructives, privadesa, seguretat i Admin són funcionals i neutres.
- **Mòbil i accessibilitat**: suport 320–1920+ px, sense scroll horitzontal involuntari,
  objectius tàctils ≥44 px, inputs a 16 px, `safe-area-inset`, landmarks semàntics, skip
  link, focus visible/atrapat/restaurat, `aria-current='page'`, `aria-pressed`, `aria-live`,
  `aria-busy`, contrast ≥4.5:1 i suport de `prefers-reduced-motion`/`prefers-contrast`.
- **Seguretat**: només es fan servir `localStorage['vgm.lang']` i
  `localStorage['vgm.libraryView']`; cap token a JavaScript, `Authorization`, URL o
  emmagatzematge; imatges només dels hosts permesos per la CSP o placeholders locals;
  tipografia local sense CDN; cap `dangerouslySetInnerHTML`.

### Seguretat de sessions i tokens

- **Eliminat `localStorage`**: la sessió viu en una cookie `HttpOnly` que JavaScript no
  pot llegir; el codi web només fa `fetch` amb `credentials: "include"`.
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

- `apps/web`: 25 tests de lògica pura amb Vitest 3.2.7 (`pnpm --filter @vgm/web test`):
  parseig i guards de rutes, destí de retorn segur, resum d'Inici, filtres/resum de
  Biblioteca, preferència `vgm.libraryView`, cobertura de claus i18n a es/en amb
  interpolació, `platformStats` i selecció de portada/placeholder. Els gates de la web són
  `pnpm --filter @vgm/web typecheck`, `test` i `build`.
- `packages/providers`: 30 tests (normalització GTIN, dígit de control, inferència i
  unificació de plataformes, neteja de títols, codis de títol/Title Screen, UPCitemdb,
  Barcode Report, Vault, EAN-Search, Barcode Lookup i IGDB amb `fetch` mockejat).
- `packages/launchbox`: 5 tests (importació XML→SQLite, noms alternatius, preferència de
  plataforma, Stripping d'edició, cerca parcial per prefix/subcadena, tria de portada per
  regió, DB absent i recompte de títols per plataforma canònica).
- `packages/search`: 5 tests (normalització de títols, puntuació fuzzy i rebuig de sagues
  diferents, FTS5 trigram amb exacte/àlies/typos, filtre de plataforma, actualitzacions,
  esborrats i `clear` per font).
- `packages/search` + `packages/providers` + `packages/launchbox` + `apps/api`: **84 tests**
  en total.
- `apps/api`: 44 tests (33 d'integració + 7 de preus + 4 de cerca): auth amb cookie HttpOnly i rebuig de Bearer/query
  token, multi-usuari, cache-first, cache negativa, alta manual, prioritat LaunchBox →
  IGDB, fallback IGDB, IGDB caigut, cerca IGDB, cerca per nom amb prioritat/fallback,
  alta per metadata a biblioteca i desitjos, edició de títol amb recerca de metadata
  LaunchBox/IGDB/Cap, lookup/cache/cerca/alta de codis de títol (SLES-53044) i alta
  manual de serials, normalització de plataformes i migració de valors antics, regió dels
  jocs físics (alta, edició i rebuig en digital), `platformTotals` de LaunchBox,
  rols i promoció automàtica d'admin, control de registre obert/invitació/tancat i
  invitacions d'un sol ús, pujada/esborrat de CSV de preus i errors per línia,
  emparellament fuzzy de títols amb typos i revisió manual que desa àlies,
  valoració només de jocs físics a partir del CSV, desitjos
  agrupats/moguts/duplicats/convertits, compartició pública i privadesa).
- Verificat manualment: `pnpm launchbox:sync` (194.147 jocs / 72.542 àlies / 376.591
  portades), consultes reals de LaunchBox per als 5 codis seed, portades 200 al CDN,
  lookup de `5030917245886` amb enriquiment LaunchBox, i flux real de desitjos +
  biblioteca pública via `pnpm dev` (incloent `/u/:slug`).

## Docker i producció

Hi ha dos imatges publicades a GHCR pel workflow de GitHub Actions:

- `ghcr.io/krosk93/videogame-manager-api` (API Fastify; rutes a l'arrel; usuari `node`,
  healthcheck `/health`, porta interna 3001; dades a `/data`).
- `ghcr.io/krosk93/videogame-manager-web` (Nginx només estàtic: build de Vite + fallback
  SPA per `/u/:slug` i `/register`, porta interna 8080). **No fa proxy de l'API.**

Arrencada amb `docker-compose.yml`:

```bash
cp .env.production.example .env   # ajusta PUBLIC_URL, COOKIE_SECURE, ADMIN_EMAILS, claus opcionals…
docker compose pull
docker compose up -d
```

- El contenidor `web` escolta a `127.0.0.1:${WEB_PORT:-8080}` i només serveix la SPA.
- L'API escolta a `127.0.0.1:${API_PORT:-3001}` (publicada a loopback perquè el proxy
  invers hi arribi). El proxy invers ha de fer:
  - `/api/*` → `http://127.0.0.1:3001/*` **retallant `/api`** (la API no té prefix).
  - `/*` → `http://127.0.0.1:8080` (estàtic).
- Dades persistents al volum `app-data` muntat a `/data`: `videogames.db` (que inclou
  usuaris, invitacions, preus CSV i la resta de taules), `launchbox/launchbox.db` i
  `launchbox/Metadata.zip`.
- Tots dos contenidors comparteixen la xarxa `app-net`. No hi ha contenidors de scraper,
  FlareSolverr ni volums de preus compartits: el CSV de preus s'importa per l'API i es
  guarda a SQLite.
- **Primer arrencada**: l'entrypoint de l'API descarrega `Metadata.zip` (~107 MB) i
  importa el catàleg LaunchBox dins el volum (~1–2 min). És best-effort: si falla,
  l'API arrenca igualment. Posa `LAUNCHBOX_AUTO_SYNC=0` per saltar-ho; per refrescar el
  catàleg més tard: `docker compose run --rm api /app/apps/api/node_modules/.bin/tsx /app/packages/launchbox/src/sync.ts --refresh`.
  En arrencar, l'API construeix/actualitza l'índex FTS5 derivat de LaunchBox (~10 s el
  primer cop; després el reutilitza si el fitxer no ha canviat).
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
- Salut: `docker compose ps` mostra `healthy`; logs: `docker compose logs -f api web`.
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
`pull_request` i manualment. Matriu amb `api` i `web`:

1. `docker/setup-buildx-action`
2. `docker/login-action` a `ghcr.io` (només fora de PRs; `GITHUB_TOKEN` amb
   `packages: write`)
3. `docker/metadata-action`: tags `latest` (branca per defecte), branca, `sha-<short>`,
   i semver per tags git
4. `docker/build-push-action`: build i push (push desactivat en PRs), cache GHA per
   servei

### Notificació post-publicació (webhook)

**Opció A — recomanada: job `notify` del mateix workflow.** Quan la matriu
`build-and-push` (API + web) acaba correctament i no és una PR, el job `notify` fa un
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
    { "name": "web", "image": "ghcr.io/krosk93/videogame-manager-web:latest", "sha_image": "ghcr.io/krosk93/videogame-manager-web:sha-<7-chars>" }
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
