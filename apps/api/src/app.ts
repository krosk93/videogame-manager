import { randomBytes, randomUUID } from "node:crypto";
import Fastify, {
  type FastifyError,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { PlatformCatalog } from "@vgm/launchbox";
import {
  appSettings,
  games,
  invitations,
  libraryItems,
  products,
  sessions,
  users,
  wishlistItems,
  type Db,
  type GameRow,
  type InvitationRow,
  type LibraryItemRow,
  type ProductRow,
  type TitleCodeRow,
  type UserRow,
  type WishlistItemRow,
  type SqliteDatabase,
} from "@vgm/db";
import {
  InvalidBarcodeError,
  InvalidTitleCodeError,
  ProviderUnavailableError,
  canonicalizePlatform,
  canonicalizePlatforms,
  formatTitleCode,
  isTitleCode,
  type BarcodeProvider,
  type GameMetadata,
  type GameMetadataProvider,
  type TitleCodeProvider,
} from "@vgm/providers";
import {
  clearSessionCookie,
  createSession,
  getSessionToken,
  getUserFromRequest,
  hashPassword,
  hashToken,
  publicUser,
  setSessionCookie,
  verifyPassword,
} from "./auth";
import { PriceCsvError, createPricingService } from "./pricing";
import { createSearchService } from "./search";
import {
  createCatalogService,
  type LookupOutcome,
  type LookupSuccess,
  type ManualProductResult,
  type TitleCodeLookupSuccess,
} from "./catalog";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const RESERVED_SLUGS = new Set([
  "api",
  "u",
  "admin",
  "login",
  "register",
  "share",
  "library",
  "wishlist",
  "public",
]);
const OWNERSHIPS = ["physical", "digital"] as const;
const ITEM_STATUSES = ["owned", "playing", "completed", "wishlist"] as const;
const REGISTRATION_MODES = ["open", "invite", "closed"] as const;

type Ownership = (typeof OWNERSHIPS)[number];
type ItemStatus = (typeof ITEM_STATUSES)[number];
type RegistrationMode = (typeof REGISTRATION_MODES)[number];

export interface BuildAppOptions {
  db: Db;
  sqlite: SqliteDatabase;
  providers: BarcodeProvider[];
  /** Metadata providers in priority order (LaunchBox offline first, IGDB fallback). */
  metadataProviders?: GameMetadataProvider[];
  /** LaunchBox distinct-title totals per canonical platform. */
  platformCatalog?: PlatformCatalog;
  /** LaunchBox SQLite path used to populate the derived fuzzy search index. */
  launchboxDbPath?: string;
  /** Emails automatically promoted to the admin role. */
  adminEmails?: string[];
  titleCodeProvider?: TitleCodeProvider;
  logger?: FastifyServerOptions["logger"];
  negativeCacheTtlMs?: number;
  enrichmentRetryMs?: number;
  corsOrigins?: string[];
  cookieSecure?: boolean;
}

function asText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

function parsePlatform(value: unknown): string | null {
  const text = asText(value, 80);
  return text ? canonicalizePlatform(text) : null;
}

function platformOrFallback(value: string | null | undefined, fallback = "Other"): string {
  return canonicalizePlatform(value) ?? fallback;
}

function normalizeMetadataCandidate(candidate: GameMetadata): GameMetadata {
  return { ...candidate, platforms: canonicalizePlatforms(candidate.platforms) };
}

function parseOwnership(value: unknown, fallback: Ownership | null): Ownership | null {
  if (value === undefined) return fallback;
  return value === "physical" || value === "digital" ? value : null;
}

function parseStatus(value: unknown, fallback: ItemStatus | null): ItemStatus | null {
  if (value === undefined) return fallback;
  return (ITEM_STATUSES as readonly string[]).includes(String(value)) ? (value as ItemStatus) : null;
}

function parseMetadataCandidate(value: unknown): GameMetadata | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const source = asText(raw.source, 40);
  const externalId = asText(raw.externalId, 80);
  const name = asText(raw.name, 200);
  if (!source || !externalId || !name) return null;

  const cover = asText(raw.coverUrl, 1000);
  const coverUrl = cover && /^https?:\/\//i.test(cover) ? cover : null;
  const genres = Array.isArray(raw.genres)
    ? raw.genres
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 20)
    : [];
  const platforms = canonicalizePlatforms(
    Array.isArray(raw.platforms)
      ? raw.platforms
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter(Boolean)
          .slice(0, 20)
      : [],
  );

  return {
    source,
    externalId,
    name,
    summary: asText(raw.summary, 5000),
    coverUrl,
    releaseDate: asText(raw.releaseDate, 40),
    developer: asText(raw.developer, 120),
    publisher: asText(raw.publisher, 120),
    genres,
    platforms,
    esrb: asText(raw.esrb, 40),
  };
}

function sendCatalogError(error: unknown, reply: FastifyReply): boolean {
  if (error instanceof InvalidBarcodeError || error instanceof InvalidTitleCodeError) {
    reply.code(400).send({ error: "INVALID_CODE", message: error.message });
    return true;
  }
  if (error instanceof ProviderUnavailableError) {
    reply.code(503).send({ error: "PROVIDER_UNAVAILABLE", message: error.message });
    return true;
  }
  return false;
}

function productDto(product: ProductRow) {
  return {
    id: product.id,
    gtin: product.gtin,
    code: product.code,
    format: product.codeFormat,
    title: product.title,
    platform: canonicalizePlatform(product.platform),
    region: product.region,
    edition: product.edition,
    source: product.source,
    confidence: product.confidence,
    verified: product.verified,
  };
}

function parseGenres(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function gameDto(game: GameRow) {
  return {
    id: game.id,
    name: game.name,
    summary: game.summary,
    coverUrl: game.coverUrl,
    igdbId: game.igdbId,
    launchboxId: game.launchboxId,
    metadataSource: game.metadataSource,
    developer: game.developer,
    publisher: game.publisher,
    genres: parseGenres(game.genres),
    releaseDate: game.releaseDate,
    esrb: game.esrb,
  };
}

function titleCodeDto(row: TitleCodeRow) {
  return {
    code: row.displayCode,
    normalizedCode: row.code,
    platform: canonicalizePlatform(row.platform),
    region: row.region,
    releaseYear: row.releaseYear,
    source: row.source,
    gameId: row.gameId,
  };
}

function lookupTitleCodeDto(outcome: TitleCodeLookupSuccess) {
  return {
    found: true as const,
    kind: "title_code" as const,
    code: outcome.titleCode.displayCode,
    normalizedCode: outcome.normalizedCode,
    gtin: null,
    format: "title_code",
    cached: outcome.cached,
    source: outcome.titleCode.source,
    confidence: outcome.titleCode.source === "manual" ? 100 : 80,
    verified: outcome.titleCode.source === "manual",
    product: null,
    game: gameDto(outcome.game),
    titleCode: titleCodeDto(outcome.titleCode),
  };
}

function lookupDto(outcome: LookupSuccess) {
  const { normalized, cached, product, game } = outcome;
  return {
    found: true as const,
    kind: "barcode" as const,
    code: normalized.code,
    gtin: normalized.gtin,
    format: normalized.format,
    cached,
    source: product.source,
    confidence: product.confidence,
    verified: product.verified,
    product: productDto(product),
    game: gameDto(game),
    titleCode: null,
  };
}

function wishlistItemDto(row: {
  item: WishlistItemRow;
  game: GameRow;
  product: ProductRow | null;
}) {
  const { item, game, product } = row;
  return {
    id: item.id,
    platform: platformOrFallback(item.platform),
    notes: item.notes,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    game: gameDto(game),
    product: product ? productDto(product) : null,
  };
}

type WishlistDto = ReturnType<typeof wishlistItemDto>;

function groupWishlistItems(items: WishlistDto[]) {
  const groups = new Map<string, WishlistDto[]>();
  for (const item of items) {
    const bucket = groups.get(item.platform);
    if (bucket) bucket.push(item);
    else groups.set(item.platform, [item]);
  }
  return [...groups.entries()]
    .map(([platform, groupItems]) => ({ platform, items: groupItems }))
    .sort((a, b) => a.platform.localeCompare(b.platform, "ca"));
}

/** Public projection: no notes, acquisition data or private account fields. */
function publicItemDto(
  row: { item: LibraryItemRow; game: GameRow; product: ProductRow | null },
  estimatedValueCents: number | null = null,
) {
  const dto = itemDto(row, estimatedValueCents);
  return {
    id: dto.id,
    platform: dto.platform,
    ownership: dto.ownership,
    status: dto.status,
    region: dto.region,
    condition: dto.condition,
    createdAt: dto.createdAt,
    estimatedValueCents: dto.estimatedValueCents,
    game: dto.game,
    product: dto.product
      ? {
          id: dto.product.id,
          gtin: dto.product.gtin,
          code: dto.product.code,
          format: dto.product.format,
          title: dto.product.title,
          platform: dto.product.platform,
          region: dto.product.region,
          edition: dto.product.edition,
          verified: dto.product.verified,
        }
      : null,
  };
}

function slugifyName(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return base.length >= 2 ? base : "user";
}

function itemDto(
  row: { item: LibraryItemRow; game: GameRow; product: ProductRow | null },
  estimatedValueCents: number | null = null,
) {
  const { item, game, product } = row;
  return {
    id: item.id,
    platform: platformOrFallback(item.platform),
    ownership: item.ownership,
    status: item.status,
    region: item.ownership === "physical" ? (item.region ?? product?.region ?? null) : null,
    condition: item.condition,
    notes: item.notes,
    acquiredAt: item.acquiredAt,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    estimatedValueCents,
    game: gameDto(game),
    product: product ? productDto(product) : null,
  };
}

export function buildApp(options: BuildAppOptions) {
  const { db, sqlite } = options;
  const cookieSecure = options.cookieSecure ?? false;
  const app = Fastify({ logger: options.logger ?? false });
  const allowedOrigins = options.corsOrigins ?? [];
  const adminEmails = new Set(
    (options.adminEmails ?? []).map((email) => email.trim().toLowerCase()).filter(Boolean),
  );
  for (const email of adminEmails) {
    db.update(users).set({ role: "admin" }).where(eq(users.email, email)).run();
  }
  const search = createSearchService({
    db,
    sqlite,
    launchboxDbPath: options.launchboxDbPath,
  });
  search.refreshGames();
  search.syncLaunchBoxIfNeeded();

  const catalog = createCatalogService({
    db,
    providers: options.providers,
    metadataProviders: options.metadataProviders,
    titleCodeProvider: options.titleCodeProvider,
    negativeCacheTtlMs: options.negativeCacheTtlMs,
    enrichmentRetryMs: options.enrichmentRetryMs,
    onGameChanged: (gameId) => search.refreshGames(gameId),
  });

  function readPlatformTotals(): Record<string, number> {
    try {
      return options.platformCatalog?.totals() ?? {};
    } catch {
      return {};
    }
  }

  const pricing = createPricingService({ db, search });

  function itemDtoForUser(
    userId: string,
    row: { item: LibraryItemRow; game: GameRow; product: ProductRow | null },
  ) {
    const values = pricing.getItemValuations(userId);
    return itemDto(row, values[row.item.id] ?? null);
  }

  function getRegistrationMode(): RegistrationMode {
    const row = db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, "registration_mode"))
      .get();
    const value = row?.value;
    return value === "invite" || value === "closed" ? value : "open";
  }

  function setRegistrationMode(mode: RegistrationMode): void {
    const updatedAt = new Date().toISOString();
    db.insert(appSettings)
      .values({ key: "registration_mode", value: mode, updatedAt })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: mode, updatedAt },
      })
      .run();
  }

  function invitationDto(row: { invitation: InvitationRow; usedByEmail: string | null }) {
    const { invitation } = row;
    return {
      id: invitation.id,
      token: invitation.token,
      note: invitation.note,
      createdAt: invitation.createdAt,
      usedAt: invitation.usedAt,
      usedByEmail: row.usedByEmail,
      status: invitation.usedAt ? ("used" as const) : ("active" as const),
    };
  }

  function findPublicLibraryOwner(slug: string) {
    return (
      db
        .select()
        .from(users)
        .where(and(eq(users.shareSlug, slug), eq(users.libraryPublic, true)))
        .get() ?? null
    );
  }

  app.register(cookie);
  app.register(cors, {
    origin: allowedOrigins,
    credentials: true,
  });

  // Defense in depth against cross-site state-changing requests (on top of
  // SameSite=Lax cookies): reject browser requests whose Origin is not allowed.
  app.addHook("onRequest", async (request, reply) => {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) return;
    const origin = request.headers.origin;
    if (origin && allowedOrigins.length > 0 && !allowedOrigins.includes(origin)) {
      return reply
        .code(403)
        .send({ error: "FORBIDDEN_ORIGIN", message: "Origen no permès" });
    }
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const statusCode = error.statusCode ?? 500;
    if (statusCode >= 500) {
      request.log.error(error);
      return reply.code(500).send({ error: "INTERNAL_ERROR", message: "Error intern del servidor" });
    }
    return reply.code(statusCode).send({ error: "BAD_REQUEST", message: error.message });
  });

  async function requireUser(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply | void> {
    const user = getUserFromRequest(db, request);
    if (!user) {
      return reply.code(401).send({ error: "UNAUTHORIZED", message: "Cal iniciar sessió" });
    }
    request.user = user;
  }

  async function requireAdmin(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply | void> {
    const user = getUserFromRequest(db, request);
    if (!user) {
      return reply.code(401).send({ error: "UNAUTHORIZED", message: "Cal iniciar sessió" });
    }
    if (user.role !== "admin") {
      return reply
        .code(403)
        .send({ error: "FORBIDDEN", message: "Cal ser administrador per a aquesta acció" });
    }
    request.user = user;
  }

  function loadLibraryItem(userId: string, id: string) {
    return (
      db
        .select({ item: libraryItems, game: games, product: products })
        .from(libraryItems)
        .innerJoin(games, eq(libraryItems.gameId, games.id))
        .leftJoin(products, eq(libraryItems.productId, products.id))
        .where(and(eq(libraryItems.id, id), eq(libraryItems.userId, userId)))
        .get() ?? null
    );
  }

  function loadWishlistItem(userId: string, id: string) {
    return (
      db
        .select({ item: wishlistItems, game: games, product: products })
        .from(wishlistItems)
        .innerJoin(games, eq(wishlistItems.gameId, games.id))
        .leftJoin(products, eq(wishlistItems.productId, products.id))
        .where(and(eq(wishlistItems.id, id), eq(wishlistItems.userId, userId)))
        .get() ?? null
    );
  }

  function loadWishlistRows(userId: string) {
    return db
      .select({ item: wishlistItems, game: games, product: products })
      .from(wishlistItems)
      .innerJoin(games, eq(wishlistItems.gameId, games.id))
      .leftJoin(products, eq(wishlistItems.productId, products.id))
      .where(eq(wishlistItems.userId, userId))
      .orderBy(desc(wishlistItems.createdAt))
      .all();
  }

  function samePlatform(a: string, b: string): boolean {
    const left = (canonicalizePlatform(a) ?? a.trim()).toLowerCase();
    const right = (canonicalizePlatform(b) ?? b.trim()).toLowerCase();
    return left === right;
  }

  function ownsGameOnPlatform(userId: string, gameId: string, platform: string): boolean {
    return db
      .select()
      .from(libraryItems)
      .where(and(eq(libraryItems.userId, userId), eq(libraryItems.gameId, gameId)))
      .all()
      .some((row) => samePlatform(row.platform, platform));
  }

  function hasWishlistDuplicate(userId: string, gameId: string, platform: string): boolean {
    return db
      .select()
      .from(wishlistItems)
      .where(and(eq(wishlistItems.userId, userId), eq(wishlistItems.gameId, gameId)))
      .all()
      .some((row) => samePlatform(row.platform, platform));
  }

  function insertWishlistItem(
    user: UserRow,
    game: GameRow,
    product: ProductRow | null,
    platform: string,
    notes: string | null,
    reply: FastifyReply,
  ) {
    const platformName = platformOrFallback(platform);
    if (ownsGameOnPlatform(user.id, game.id, platformName)) {
      reply.code(409).send({
        error: "ALREADY_OWNED",
        message: "Ja tens aquest joc en aquesta plataforma a la biblioteca",
      });
      return null;
    }
    if (hasWishlistDuplicate(user.id, game.id, platformName)) {
      reply.code(409).send({
        error: "ALREADY_WISHLISTED",
        message: "Aquest joc ja és a la teva llista de desitjos per a aquesta plataforma",
      });
      return null;
    }

    const nowIso = new Date().toISOString();
    const item: WishlistItemRow = {
      id: randomUUID(),
      userId: user.id,
      gameId: game.id,
      productId: product?.id ?? null,
      platform: platformName,
      notes,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.insert(wishlistItems).values(item).run();
    return wishlistItemDto({ item, game, product });
  }

  function slugTaken(slug: string, exceptUserId: string): boolean {
    const existing = db.select().from(users).where(eq(users.shareSlug, slug)).get();
    return Boolean(existing && existing.id !== exceptUserId);
  }

  app.get("/health", async () => ({ ok: true }));

  // ---------------------------------------------------------------------------
  // Auth
  // ---------------------------------------------------------------------------

  app.get("/auth/registration", async () => {
    return { mode: getRegistrationMode() };
  });

  app.post<{ Body: Record<string, unknown> }>("/auth/register", async (request, reply) => {
    const body = request.body ?? {};
    const email = (asText(body.email, 254) ?? "").toLowerCase();
    const password = typeof body.password === "string" ? body.password : "";
    const rawName = asText(body.name, 80);

    if (!EMAIL_RE.test(email)) {
      return reply.code(400).send({ error: "INVALID_EMAIL", message: "Correu electrònic no vàlid" });
    }
    if (password.length < 8 || password.length > 200) {
      return reply
        .code(400)
        .send({ error: "WEAK_PASSWORD", message: "La contrasenya ha de tenir entre 8 i 200 caràcters" });
    }

    const registrationMode = getRegistrationMode();
    if (registrationMode === "closed") {
      return reply
        .code(403)
        .send({ error: "REGISTRATION_CLOSED", message: "El registre de nous comptes està tancat" });
    }

    let invitation: InvitationRow | null = null;
    if (registrationMode === "invite") {
      const inviteToken = asText(body.invite, 200);
      if (!inviteToken) {
        return reply.code(403).send({
          error: "INVITATION_REQUIRED",
          message: "El registre és només per invitació: cal un enllaç d'invitació",
        });
      }
      invitation =
        db.select().from(invitations).where(eq(invitations.token, inviteToken)).get() ?? null;
      if (!invitation || invitation.usedAt) {
        return reply.code(400).send({
          error: "INVALID_INVITATION",
          message: "Aquest enllaç d'invitació no és vàlid o ja s'ha utilitzat",
        });
      }
    }

    const existing = db.select().from(users).where(eq(users.email, email)).get();
    if (existing) {
      return reply.code(409).send({ error: "EMAIL_TAKEN", message: "Aquest correu ja està registrat" });
    }

    const nowIso = new Date().toISOString();
    const user: UserRow = {
      id: randomUUID(),
      email,
      name: rawName ?? email.split("@")[0] ?? "Jugador",
      passwordHash: hashPassword(password),
      role: adminEmails.has(email) ? "admin" : "user",
      shareSlug: null,
      libraryPublic: false,
      createdAt: nowIso,
    };
    db.insert(users).values(user).run();

    if (invitation) {
      const consumed = db
        .update(invitations)
        .set({ usedAt: nowIso, usedBy: user.id })
        .where(and(eq(invitations.id, invitation.id), isNull(invitations.usedAt)))
        .run();
      if (consumed.changes !== 1) {
        db.delete(users).where(eq(users.id, user.id)).run();
        return reply.code(409).send({
          error: "INVITATION_USED",
          message: "Aquest enllaç d'invitació ja s'ha utilitzat",
        });
      }
    }

    const { token } = createSession(db, user.id);
    setSessionCookie(reply, token, cookieSecure);
    return reply.code(201).send({ user: publicUser(user) });
  });

  app.post<{ Body: Record<string, unknown> }>("/auth/login", async (request, reply) => {
    const body = request.body ?? {};
    const email = (asText(body.email, 254) ?? "").toLowerCase();
    const password = typeof body.password === "string" ? body.password : "";

    const user = db.select().from(users).where(eq(users.email, email)).get();
    if (!user || !verifyPassword(password, user.passwordHash)) {
      return reply
        .code(401)
        .send({ error: "INVALID_CREDENTIALS", message: "Correu o contrasenya incorrectes" });
    }

    const { token } = createSession(db, user.id);
    setSessionCookie(reply, token, cookieSecure);
    return { user: publicUser(user) };
  });

  app.post("/auth/logout", { preHandler: requireUser }, async (request, reply) => {
    const token = getSessionToken(request);
    if (token) db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token))).run();
    clearSessionCookie(reply, cookieSecure);
    return { ok: true };
  });

  app.get("/auth/me", { preHandler: requireUser }, async (request) => {
    return { user: publicUser(request.user!) };
  });

  // ---------------------------------------------------------------------------
  // Admin: registration control, invitations and CSV pricing
  // ---------------------------------------------------------------------------

  function listInvitationDtos() {
    const rows = db.select().from(invitations).orderBy(desc(invitations.createdAt)).all();
    const usedByIds = [
      ...new Set(
        rows
          .map((row) => row.usedBy)
          .filter((value): value is string => typeof value === "string" && value.length > 0),
      ),
    ];
    const emailById = new Map<string, string>();
    for (const id of usedByIds) {
      const user = db.select({ email: users.email }).from(users).where(eq(users.id, id)).get();
      if (user) emailById.set(id, user.email);
    }
    return rows.map((invitation) =>
      invitationDto({
        invitation,
        usedByEmail: invitation.usedBy ? (emailById.get(invitation.usedBy) ?? null) : null,
      }),
    );
  }

  app.get("/admin/registration", { preHandler: requireAdmin }, async () => {
    return { mode: getRegistrationMode() };
  });

  app.put<{ Body: Record<string, unknown> }>(
    "/admin/registration",
    { preHandler: requireAdmin },
    async (request, reply) => {
      const mode = request.body?.mode;
      if (
        typeof mode !== "string" ||
        !(REGISTRATION_MODES as readonly string[]).includes(mode)
      ) {
        return reply.code(400).send({
          error: "INVALID_REGISTRATION_MODE",
          message: "El mode de registre ha de ser open, invite o closed",
        });
      }
      setRegistrationMode(mode as RegistrationMode);
      return { mode };
    },
  );

  app.get("/admin/invitations", { preHandler: requireAdmin }, async () => {
    return { mode: getRegistrationMode(), invitations: listInvitationDtos() };
  });

  app.post<{ Body: Record<string, unknown> }>(
    "/admin/invitations",
    { preHandler: requireAdmin },
    async (request, reply) => {
      const body = request.body ?? {};
      const nowIso = new Date().toISOString();
      const invitation: InvitationRow = {
        id: randomUUID(),
        token: randomBytes(24).toString("base64url"),
        note: asText(body.note, 120),
        createdBy: request.user!.id,
        usedBy: null,
        createdAt: nowIso,
        usedAt: null,
      };
      db.insert(invitations).values(invitation).run();
      return reply
        .code(201)
        .send({ invitation: invitationDto({ invitation, usedByEmail: null }) });
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/admin/invitations/:id",
    { preHandler: requireAdmin },
    async (request, reply) => {
      const invitation = db
        .select()
        .from(invitations)
        .where(eq(invitations.id, request.params.id))
        .get();
      if (!invitation) {
        return reply
          .code(404)
          .send({ error: "INVITATION_NOT_FOUND", message: "La invitació no existeix" });
      }
      db.delete(invitations).where(eq(invitations.id, invitation.id)).run();
      return { ok: true };
    },
  );

  app.get("/admin/prices", { preHandler: requireAdmin }, async () => {
    return { summary: pricing.getSummary() };
  });

  app.post<{ Body: Record<string, unknown> }>(
    "/admin/prices",
    { preHandler: requireAdmin, bodyLimit: 25 * 1024 * 1024 },
    async (request, reply) => {
      const body = request.body ?? {};
      const csv = typeof body.csv === "string" ? body.csv : null;
      if (!csv || !csv.trim()) {
        return reply
          .code(400)
          .send({ error: "INVALID_PRICE_CSV", message: "El fitxer CSV és buit" });
      }
      const filename = asText(body.filename, 200) ?? "preus.csv";
      try {
        return pricing.importCsv(csv, filename);
      } catch (error) {
        if (error instanceof PriceCsvError) {
          return reply
            .code(400)
            .send({ error: "INVALID_PRICE_CSV", message: error.message });
        }
        throw error;
      }
    },
  );

  app.delete("/admin/prices", { preHandler: requireAdmin }, async () => {
    return { summary: pricing.clearPrices() };
  });

  app.get<{ Querystring: { status?: string; limit?: string } }>(
    "/admin/prices/matches",
    { preHandler: requireAdmin },
    async (request) => {
      const status = request.query?.status === "all" ? "all" : "review";
      const parsedLimit = Number.parseInt(String(request.query?.limit ?? "100"), 10);
      const limit = Number.isFinite(parsedLimit) ? parsedLimit : 100;
      return pricing.listMatches({ status, limit });
    },
  );

  app.put<{ Params: { id: string }; Body: Record<string, unknown> }>(
    "/admin/prices/:id/match",
    { preHandler: requireAdmin },
    async (request, reply) => {
      const body = request.body ?? {};
      const documentId = asText(body.documentId, 200);
      if (!documentId) {
        return reply.code(400).send({
          error: "MISSING_DOCUMENT_ID",
          message: "Cal indicar el document de cerca a assignar",
        });
      }
      const saveAlias = body.saveAlias !== false;
      const result = pricing.setMatch(request.params.id, documentId, saveAlias);
      if (!result.ok) {
        if (result.error === "PRICE_ENTRY_NOT_FOUND") {
          return reply
            .code(404)
            .send({ error: result.error, message: "El preu no existeix" });
        }
        return reply
          .code(404)
          .send({ error: result.error, message: "El document de cerca no existeix" });
      }
      return { entry: result.entry, summary: pricing.getSummary() };
    },
  );

  // ---------------------------------------------------------------------------
  // Catalog / barcode lookup
  // ---------------------------------------------------------------------------

  app.get<{ Params: { code: string } }>(
    "/lookup/:code",
    { preHandler: requireUser },
    async (request, reply) => {
      const rawCode = request.params.code;
      if (isTitleCode(rawCode)) {
        try {
          const outcome = await catalog.lookupTitleCode(rawCode);
          if (!outcome.titleCode || !outcome.game) {
            return reply.code(404).send({
              found: false,
              kind: "title_code",
              error: "LOOKUP_NOT_FOUND",
              code: formatTitleCode(outcome.normalizedCode),
              gtin: null,
              format: "title_code",
              cached: outcome.cached,
              message: "Codi de títol no trobat",
            });
          }
          return lookupTitleCodeDto({ ...outcome, titleCode: outcome.titleCode, game: outcome.game });
        } catch (error) {
          if (!sendCatalogError(error, reply)) throw error;
          return;
        }
      }

      try {
        const outcome = await catalog.lookupCode(rawCode);
        if (!outcome.product) {
          return reply.code(404).send({
            found: false,
            kind: "barcode",
            error: "LOOKUP_NOT_FOUND",
            code: outcome.normalized.code,
            gtin: outcome.normalized.gtin,
            format: outcome.normalized.format,
            cached: outcome.cached,
            message: "Codi no trobat al catàleg local ni als proveïdors",
          });
        }
        return lookupDto(outcome);
      } catch (error) {
        if (!sendCatalogError(error, reply)) throw error;
      }
    },
  );

  app.get<{ Querystring: { q?: string; platform?: string; limit?: string } }>(
    "/search",
    { preHandler: requireUser },
    async (request, reply) => {
      const query = asText(request.query?.q, 120);
      if (!query || query.length < 2) {
        return reply
          .code(400)
          .send({ error: "INVALID_QUERY", message: "Cal indicar almenys 2 caràcters" });
      }
      const platform = parsePlatform(request.query?.platform);
      const parsedLimit = Number.parseInt(String(request.query?.limit ?? "8"), 10);
      const limit = Number.isFinite(parsedLimit) ? Math.min(20, Math.max(1, parsedLimit)) : 8;

      if (isTitleCode(query)) {
        try {
          const outcome = await catalog.lookupTitleCode(query);
          if (outcome.titleCode && outcome.game) {
            const g = outcome.game;
            return {
              source: "title_code",
              results: [
                {
                  source: "title_code",
                  externalId: outcome.titleCode.displayCode,
                  name: g.name,
                  summary: g.summary,
                  coverUrl: g.coverUrl,
                  releaseDate: g.releaseDate,
                  developer: g.developer,
                  publisher: g.publisher,
                  genres: parseGenres(g.genres),
                  platforms: canonicalizePlatforms(
                    outcome.titleCode.platform ? [outcome.titleCode.platform] : [],
                  ),
                  esrb: g.esrb,
                },
              ],
            };
          }
          return { results: [], source: null };
        } catch (error) {
          if (error instanceof ProviderUnavailableError) {
            return reply.code(503).send({ error: "PROVIDER_UNAVAILABLE", message: error.message });
          }
          if (!sendCatalogError(error, reply)) throw error;
          return;
        }
      }

      // Fuzzy LaunchBox matches come from the derived SQLite FTS5 index first.
      const launchboxHits = search.search(query, {
        platform,
        sources: ["launchbox"],
        limit,
      });
      if (launchboxHits.length > 0) {
        const launchboxProvider = options.metadataProviders?.find(
          (provider) => provider.name === "launchbox",
        );
        const metadataById = new Map<string, GameMetadata>();
        if (launchboxProvider?.getGamesByIds) {
          try {
            const metadata = await launchboxProvider.getGamesByIds(
              launchboxHits.map((hit) => hit.document.externalId),
            );
            for (const item of metadata) metadataById.set(item.externalId, item);
          } catch {
            // Fall back to the minimal index payload below.
          }
        }
        const results = launchboxHits.map((hit) => {
          const metadata = metadataById.get(hit.document.externalId);
          if (metadata) return metadata;
          return {
            source: "launchbox",
            externalId: hit.document.externalId,
            name: hit.document.title,
            summary: null,
            coverUrl: null,
            releaseDate: hit.document.year ? String(hit.document.year) : null,
            developer: null,
            publisher: null,
            genres: [],
            platforms: hit.document.platform ? [hit.document.platform] : [],
            esrb: null,
          } satisfies GameMetadata;
        });
        return {
          results: results.slice(0, limit).map(normalizeMetadataCandidate),
          source: "launchbox",
        };
      }

      // Fallback chain (IGDB, or LaunchBox if no index docs are present).
      for (const provider of options.metadataProviders ?? []) {
        try {
          const results = await provider.searchGames(query, { platform, limit });
          if (results.length > 0) {
            return {
              results: results.slice(0, limit).map(normalizeMetadataCandidate),
              source: provider.name,
            };
          }
        } catch {
          // A failing provider must not block the next one in the priority chain.
        }
      }

      // Finally search canonical local games (barcode/manual DB) in the fuzzy index.
      const localHits = search.search(query, {
        platform,
        sources: ["game"],
        limit,
      });
      if (localHits.length > 0) {
        return {
          results: localHits.map((hit) => ({
            source: "game",
            externalId: hit.document.externalId,
            name: hit.document.title,
            summary: null,
            coverUrl: null,
            releaseDate: hit.document.year ? String(hit.document.year) : null,
            developer: null,
            publisher: null,
            genres: [],
            platforms: hit.document.platform ? [hit.document.platform] : [],
            esrb: null,
          })),
          source: "game",
        };
      }
      return { results: [], source: null };
    },
  );

  app.get<{ Querystring: { q?: string } }>(
    "/igdb/search",
    { preHandler: requireUser },
    async (request, reply) => {
      const igdbProvider = options.metadataProviders?.find((provider) => provider.name === "igdb");
      if (!igdbProvider) {
        return reply.code(503).send({
          error: "IGDB_NOT_CONFIGURED",
          message: "Configura IGDB_CLIENT_ID i IGDB_CLIENT_SECRET per activar IGDB",
        });
      }
      const query = asText(request.query?.q, 120);
      if (!query) {
        return reply.code(400).send({ error: "MISSING_QUERY", message: "Cal indicar el paràmetre q" });
      }
      try {
        const results = await igdbProvider.searchGames(query, { limit: 5 });
        return { results: results.map(normalizeMetadataCandidate) };
      } catch (error) {
        if (error instanceof ProviderUnavailableError) {
          return reply
            .code(503)
            .send({ error: "PROVIDER_UNAVAILABLE", message: error.message });
        }
        throw error;
      }
    },
  );

  // ---------------------------------------------------------------------------
  // Library (per user)
  // ---------------------------------------------------------------------------

  app.get("/library", { preHandler: requireUser }, async (request) => {
    const rows = db
      .select({ item: libraryItems, game: games, product: products })
      .from(libraryItems)
      .innerJoin(games, eq(libraryItems.gameId, games.id))
      .leftJoin(products, eq(libraryItems.productId, products.id))
      .where(eq(libraryItems.userId, request.user!.id))
      .orderBy(desc(libraryItems.createdAt))
      .all();

    const values = pricing.getItemValuations(request.user!.id);
    return {
      items: rows.map((row) => itemDto(row, values[row.item.id] ?? null)),
      platformTotals: readPlatformTotals(),
    };
  });

  app.get("/library/valuation", { preHandler: requireUser }, async (request) => {
    return pricing.getValuationForUser(request.user!.id);
  });

  app.post<{ Body: Record<string, unknown> }>(
    "/library/items",
    { preHandler: requireUser },
    async (request, reply) => {
      const body = request.body ?? {};
      const code = asText(body.code, 64);
      if (!code) {
        return reply.code(400).send({ error: "MISSING_CODE", message: "Cal indicar un codi EAN/UPC" });
      }

      const ownership = parseOwnership(body.ownership, "physical");
      if (!ownership) {
        return reply
          .code(400)
          .send({ error: "INVALID_OWNERSHIP", message: "ownership ha de ser physical o digital" });
      }
      const status = parseStatus(body.status, "owned");
      if (!status) {
        return reply
          .code(400)
          .send({ error: "INVALID_STATUS", message: "status no vàlid" });
      }
      const platformInput = parsePlatform(body.platform);
      const regionInput = asText(body.region, 80);

      if (isTitleCode(code)) {
        let tc;
        try {
          tc = await catalog.lookupTitleCode(code);
        } catch (error) {
          if (!sendCatalogError(error, reply)) throw error;
          return;
        }
        if (!tc.titleCode || !tc.game) {
          return reply.code(404).send({
            found: false,
            kind: "title_code",
            error: "LOOKUP_NOT_FOUND",
            code: formatTitleCode(tc.normalizedCode),
            gtin: null,
            format: "title_code",
            cached: tc.cached,
            message: "Codi de títol no trobat. El pots afegir manualment.",
          });
        }
        const nowIso = new Date().toISOString();
        const titleItem: LibraryItemRow = {
          id: randomUUID(),
          userId: request.user!.id,
          gameId: tc.game.id,
          productId: null,
          platform: platformOrFallback(platformInput ?? tc.titleCode.platform),
          ownership,
          status,
          region:
            ownership === "physical" ? (regionInput ?? tc.titleCode.region ?? null) : null,
          condition: asText(body.condition, 80),
          notes: asText(body.notes, 2000),
          acquiredAt: asText(body.acquiredAt, 40),
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        db.insert(libraryItems).values(titleItem).run();
        return reply.code(201).send({
          item: itemDtoForUser(request.user!.id, {
            item: titleItem,
            game: tc.game,
            product: null,
          }),
        });
      }

      let outcome: LookupOutcome;
      try {
        outcome = await catalog.lookupCode(code);
      } catch (error) {
        if (!sendCatalogError(error, reply)) throw error;
        return;
      }

      if (!outcome.product) {
        return reply.code(404).send({
          found: false,
          kind: "barcode",
          error: "LOOKUP_NOT_FOUND",
          code: outcome.normalized.code,
          gtin: outcome.normalized.gtin,
          format: outcome.normalized.format,
          cached: outcome.cached,
          message: "Codi no trobat. El pots afegir manualment.",
        });
      }

      const nowIso = new Date().toISOString();
      const item: LibraryItemRow = {
        id: randomUUID(),
        userId: request.user!.id,
        gameId: outcome.game.id,
        productId: outcome.product.id,
        platform: platformOrFallback(platformInput ?? outcome.product.platform),
        ownership,
        status,
        region:
          ownership === "physical" ? (regionInput ?? outcome.product.region ?? null) : null,
        condition: asText(body.condition, 80),
        notes: asText(body.notes, 2000),
        acquiredAt: asText(body.acquiredAt, 40),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.insert(libraryItems).values(item).run();

      return reply.code(201).send({
        item: itemDtoForUser(request.user!.id, {
          item,
          game: outcome.game,
          product: outcome.product,
        }),
      });
    },
  );

  app.post<{ Body: Record<string, unknown> }>(
    "/library/items/manual",
    { preHandler: requireUser },
    async (request, reply) => {
      const body = request.body ?? {};
      const title = asText(body.title, 200);
      if (!title) {
        return reply.code(400).send({ error: "MISSING_TITLE", message: "Cal indicar un títol" });
      }

      const ownership = parseOwnership(body.ownership, "physical");
      if (!ownership) {
        return reply
          .code(400)
          .send({ error: "INVALID_OWNERSHIP", message: "ownership ha de ser physical o digital" });
      }
      const status = parseStatus(body.status, "owned");
      if (!status) {
        return reply.code(400).send({ error: "INVALID_STATUS", message: "status no vàlid" });
      }

      const code = asText(body.code, 64);
      const platformInput = parsePlatform(body.platform);
      const regionInput = asText(body.region, 80);
      let manual: ManualProductResult;
      try {
        manual = await catalog.upsertManualProduct({
          title,
          code: code ?? undefined,
          platform: platformInput ?? undefined,
          region: ownership === "physical" ? (regionInput ?? undefined) : undefined,
          edition: asText(body.edition, 80) ?? undefined,
        });
      } catch (error) {
        if (!sendCatalogError(error, reply)) throw error;
        return;
      }

      const nowIso = new Date().toISOString();
      const item: LibraryItemRow = {
        id: randomUUID(),
        userId: request.user!.id,
        gameId: manual.game.id,
        productId: manual.product?.id ?? null,
        platform: platformOrFallback(
          platformInput ?? manual.product?.platform ?? manual.titleCode?.platform,
        ),
        ownership,
        status,
        region:
          ownership === "physical"
            ? (regionInput ?? manual.product?.region ?? manual.titleCode?.region ?? null)
            : null,
        condition: asText(body.condition, 80),
        notes: asText(body.notes, 2000),
        acquiredAt: asText(body.acquiredAt, 40),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.insert(libraryItems).values(item).run();

      return reply.code(201).send({
        item: itemDtoForUser(request.user!.id, {
          item,
          game: manual.game,
          product: manual.product,
        }),
      });
    },
  );

  app.post<{ Body: Record<string, unknown> }>(
    "/library/items/metadata",
    { preHandler: requireUser },
    async (request, reply) => {
      const body = request.body ?? {};
      const candidate = parseMetadataCandidate(body.candidate);
      if (!candidate) {
        return reply.code(400).send({
          error: "INVALID_CANDIDATE",
          message: "Cal indicar una candidata vàlida (source, externalId i name)",
        });
      }

      const ownership = parseOwnership(body.ownership, "physical");
      if (!ownership) {
        return reply
          .code(400)
          .send({ error: "INVALID_OWNERSHIP", message: "ownership ha de ser physical o digital" });
      }
      const status = parseStatus(body.status, "owned");
      if (!status) {
        return reply.code(400).send({ error: "INVALID_STATUS", message: "status no vàlid" });
      }

      let game;
      let platformDefault = candidate.platforms[0] ?? "Other";
      const requestedPlatform = parsePlatform(body.platform);
      const regionInput = asText(body.region, 80);
      if (candidate.source === "title_code") {
        let tc;
        try {
          tc = await catalog.lookupTitleCode(candidate.externalId);
        } catch (error) {
          if (!sendCatalogError(error, reply)) throw error;
          return;
        }
        if (!tc.titleCode || !tc.game) {
          return reply.code(404).send({
            error: "LOOKUP_NOT_FOUND",
            message: "Codi de títol no trobat",
          });
        }
        game = tc.game;
        platformDefault = canonicalizePlatform(tc.titleCode.platform) ?? platformDefault;
      } else {
        game = catalog.upsertMetadataCandidate(candidate);
      }
      const nowIso = new Date().toISOString();
      const item: LibraryItemRow = {
        id: randomUUID(),
        userId: request.user!.id,
        gameId: game.id,
        productId: null,
        platform: platformOrFallback(requestedPlatform ?? platformDefault),
        ownership,
        status,
        region: ownership === "physical" ? regionInput : null,
        condition: asText(body.condition, 80),
        notes: asText(body.notes, 2000),
        acquiredAt: asText(body.acquiredAt, 40),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.insert(libraryItems).values(item).run();
      return reply.code(201).send({
        item: itemDtoForUser(request.user!.id, { item, game, product: null }),
      });
    },
  );

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    "/library/items/:id",
    { preHandler: requireUser },
    async (request, reply) => {
      const existingRow = loadLibraryItem(request.user!.id, request.params.id);
      if (!existingRow) {
        return reply.code(404).send({ error: "NOT_FOUND", message: "Element no trobat" });
      }
      const existing = existingRow.item;

      const body = request.body ?? {};
      const patch: Partial<typeof libraryItems.$inferInsert> = {};

      let title: string | null = null;
      if ("title" in body) {
        title = asText(body.title, 200);
        if (!title) {
          return reply.code(400).send({ error: "INVALID_TITLE", message: "El títol no pot ser buit" });
        }
      }

      if ("ownership" in body) {
        const ownership = parseOwnership(body.ownership, null);
        if (!ownership) {
          return reply.code(400).send({ error: "INVALID_OWNERSHIP", message: "ownership no vàlid" });
        }
        patch.ownership = ownership;
      }
      if ("status" in body) {
        const status = parseStatus(body.status, null);
        if (!status) {
          return reply.code(400).send({ error: "INVALID_STATUS", message: "status no vàlid" });
        }
        patch.status = status;
      }
      if ("platform" in body) {
        const platform = parsePlatform(body.platform);
        if (!platform) {
          return reply.code(400).send({ error: "INVALID_PLATFORM", message: "Plataforma no vàlida" });
        }
        patch.platform = platform;
      }
      if ("region" in body) {
        if (body.region === null) patch.region = null;
        else if (typeof body.region === "string") patch.region = asText(body.region, 80);
        else {
          return reply.code(400).send({ error: "INVALID_REGION", message: "Regió no vàlida" });
        }
      }
      if ("condition" in body) {
        if (body.condition === null) patch.condition = null;
        else if (typeof body.condition === "string") patch.condition = asText(body.condition, 80);
        else {
          return reply.code(400).send({ error: "INVALID_CONDITION", message: "Condició no vàlida" });
        }
      }
      if ("notes" in body) {
        if (body.notes === null) patch.notes = null;
        else if (typeof body.notes === "string") patch.notes = asText(body.notes, 2000);
        else {
          return reply.code(400).send({ error: "INVALID_NOTES", message: "Notes no vàlides" });
        }
      }
      if ("acquiredAt" in body) {
        if (body.acquiredAt === null) patch.acquiredAt = null;
        else if (typeof body.acquiredAt === "string") patch.acquiredAt = asText(body.acquiredAt, 40);
        else {
          return reply
            .code(400)
            .send({ error: "INVALID_ACQUIRED_AT", message: "Data no vàlida" });
        }
      }

      if ((patch.ownership ?? existing.ownership) === "digital") {
        patch.region = null;
      }

      const hasTitle = "title" in body;
      if (!hasTitle && Object.keys(patch).length === 0) {
        return reply.code(400).send({ error: "NO_CHANGES", message: "No hi ha canvis per aplicar" });
      }

      const nowIso = new Date().toISOString();
      if (title !== null && title !== existingRow.game.name) {
        db.update(games)
          .set({ name: title, updatedAt: nowIso })
          .where(eq(games.id, existingRow.game.id))
          .run();
      }

      patch.updatedAt = nowIso;
      db.update(libraryItems).set(patch).where(eq(libraryItems.id, existing.id)).run();

      // Editing title/platform retries metadata lookup (LaunchBox first, then IGDB).
      if (hasTitle || "platform" in body) {
        await catalog.retryEnrichment(existingRow.game.id, {
          platform: patch.platform ?? existing.platform,
        });
      }

      const updated = loadLibraryItem(request.user!.id, existing.id);
      return { item: updated ? itemDtoForUser(request.user!.id, updated) : null };
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/library/items/:id",
    { preHandler: requireUser },
    async (request, reply) => {
      const result = db
        .delete(libraryItems)
        .where(
          and(eq(libraryItems.id, request.params.id), eq(libraryItems.userId, request.user!.id)),
        )
        .run();
      if (result.changes === 0) {
        return reply.code(404).send({ error: "NOT_FOUND", message: "Element no trobat" });
      }
      return { ok: true };
    },
  );

  // ---------------------------------------------------------------------------
  // Wishlist (per user, grouped by platform)
  // ---------------------------------------------------------------------------

  app.get<{ Querystring: { platform?: string } }>(
    "/wishlist",
    { preHandler: requireUser },
    async (request) => {
      const platformFilter = parsePlatform(request.query?.platform);
      let rows = loadWishlistRows(request.user!.id);
      if (platformFilter) {
        rows = rows.filter((row) => samePlatform(row.item.platform, platformFilter));
      }
      const items = rows.map(wishlistItemDto);
      return { items, groups: groupWishlistItems(items) };
    },
  );

  app.post<{ Body: Record<string, unknown> }>(
    "/wishlist/items",
    { preHandler: requireUser },
    async (request, reply) => {
      const body = request.body ?? {};
      const code = asText(body.code, 64);
      if (!code) {
        return reply.code(400).send({ error: "MISSING_CODE", message: "Cal indicar un codi EAN/UPC" });
      }
      const platformInput = parsePlatform(body.platform);

      if (isTitleCode(code)) {
        let tc;
        try {
          tc = await catalog.lookupTitleCode(code);
        } catch (error) {
          if (!sendCatalogError(error, reply)) throw error;
          return;
        }
        if (!tc.titleCode || !tc.game) {
          return reply.code(404).send({
            found: false,
            kind: "title_code",
            error: "LOOKUP_NOT_FOUND",
            code: formatTitleCode(tc.normalizedCode),
            gtin: null,
            format: "title_code",
            cached: tc.cached,
            message: "Codi de títol no trobat. El pots afegir manualment.",
          });
        }
        const titleCreated = insertWishlistItem(
          request.user!,
          tc.game,
          null,
          platformOrFallback(platformInput ?? tc.titleCode.platform),
          asText(body.notes, 2000),
          reply,
        );
        if (!titleCreated) return;
        return reply.code(201).send({ item: titleCreated });
      }

      let outcome: LookupOutcome;
      try {
        outcome = await catalog.lookupCode(code);
      } catch (error) {
        if (!sendCatalogError(error, reply)) throw error;
        return;
      }

      if (!outcome.product) {
        return reply.code(404).send({
          found: false,
          error: "LOOKUP_NOT_FOUND",
          code: outcome.normalized.code,
          gtin: outcome.normalized.gtin,
          format: outcome.normalized.format,
          cached: outcome.cached,
          message: "Codi no trobat. El pots afegir manualment.",
        });
      }

      const platform = platformOrFallback(platformInput ?? outcome.product.platform);
      const created = insertWishlistItem(
        request.user!,
        outcome.game,
        outcome.product,
        platform,
        asText(body.notes, 2000),
        reply,
      );
      if (!created) return;
      return reply.code(201).send({ item: created });
    },
  );

  app.post<{ Body: Record<string, unknown> }>(
    "/wishlist/items/manual",
    { preHandler: requireUser },
    async (request, reply) => {
      const body = request.body ?? {};
      const title = asText(body.title, 200);
      if (!title) {
        return reply.code(400).send({ error: "MISSING_TITLE", message: "Cal indicar un títol" });
      }

      const code = asText(body.code, 64);
      const platformInput = parsePlatform(body.platform);
      let manual: ManualProductResult;
      try {
        manual = await catalog.upsertManualProduct({
          title,
          code: code ?? undefined,
          platform: platformInput ?? undefined,
        });
      } catch (error) {
        if (!sendCatalogError(error, reply)) throw error;
        return;
      }

      const platform = platformOrFallback(
        platformInput ?? manual.product?.platform ?? manual.titleCode?.platform,
      );
      const created = insertWishlistItem(
        request.user!,
        manual.game,
        manual.product,
        platform,
        asText(body.notes, 2000),
        reply,
      );
      if (!created) return;
      return reply.code(201).send({ item: created });
    },
  );

  app.post<{ Body: Record<string, unknown> }>(
    "/wishlist/items/metadata",
    { preHandler: requireUser },
    async (request, reply) => {
      const body = request.body ?? {};
      const candidate = parseMetadataCandidate(body.candidate);
      if (!candidate) {
        return reply.code(400).send({
          error: "INVALID_CANDIDATE",
          message: "Cal indicar una candidata vàlida (source, externalId i name)",
        });
      }

      let game;
      let platformDefault = candidate.platforms[0] ?? "Other";
      if (candidate.source === "title_code") {
        let tc;
        try {
          tc = await catalog.lookupTitleCode(candidate.externalId);
        } catch (error) {
          if (!sendCatalogError(error, reply)) throw error;
          return;
        }
        if (!tc.titleCode || !tc.game) {
          return reply.code(404).send({
            error: "LOOKUP_NOT_FOUND",
            message: "Codi de títol no trobat",
          });
        }
        game = tc.game;
        platformDefault = canonicalizePlatform(tc.titleCode.platform) ?? platformDefault;
      } else {
        game = catalog.upsertMetadataCandidate(candidate);
      }
      const platform = platformOrFallback(parsePlatform(body.platform) ?? platformDefault);
      const created = insertWishlistItem(
        request.user!,
        game,
        null,
        platform,
        asText(body.notes, 2000),
        reply,
      );
      if (!created) return;
      return reply.code(201).send({ item: created });
    },
  );

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    "/wishlist/items/:id",
    { preHandler: requireUser },
    async (request, reply) => {
      const existing = loadWishlistItem(request.user!.id, request.params.id);
      if (!existing) {
        return reply.code(404).send({ error: "NOT_FOUND", message: "Element no trobat" });
      }

      const body = request.body ?? {};
      const patch: Partial<typeof wishlistItems.$inferInsert> = {};

      let title: string | null = null;
      if ("title" in body) {
        title = asText(body.title, 200);
        if (!title) {
          return reply.code(400).send({ error: "INVALID_TITLE", message: "El títol no pot ser buit" });
        }
      }

      if ("platform" in body) {
        const platform = parsePlatform(body.platform);
        if (!platform) {
          return reply.code(400).send({ error: "INVALID_PLATFORM", message: "Plataforma no vàlida" });
        }
        patch.platform = platform;
      }
      if ("notes" in body) {
        if (body.notes === null) patch.notes = null;
        else if (typeof body.notes === "string") patch.notes = asText(body.notes, 2000);
        else {
          return reply.code(400).send({ error: "INVALID_NOTES", message: "Notes no vàlides" });
        }
      }

      const hasTitle = "title" in body;
      if (!hasTitle && Object.keys(patch).length === 0) {
        return reply.code(400).send({ error: "NO_CHANGES", message: "No hi ha canvis per aplicar" });
      }

      const nowIso = new Date().toISOString();
      if (title !== null && title !== existing.game.name) {
        db.update(games)
          .set({ name: title, updatedAt: nowIso })
          .where(eq(games.id, existing.game.id))
          .run();
      }

      patch.updatedAt = nowIso;
      db.update(wishlistItems).set(patch).where(eq(wishlistItems.id, existing.item.id)).run();

      if (hasTitle || "platform" in body) {
        await catalog.retryEnrichment(existing.game.id, {
          platform: patch.platform ?? existing.item.platform,
        });
      }

      const updated = loadWishlistItem(request.user!.id, existing.item.id);
      return { item: updated ? wishlistItemDto(updated) : null };
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/wishlist/items/:id",
    { preHandler: requireUser },
    async (request, reply) => {
      const result = db
        .delete(wishlistItems)
        .where(
          and(eq(wishlistItems.id, request.params.id), eq(wishlistItems.userId, request.user!.id)),
        )
        .run();
      if (result.changes === 0) {
        return reply.code(404).send({ error: "NOT_FOUND", message: "Element no trobat" });
      }
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    "/wishlist/items/:id/acquire",
    { preHandler: requireUser },
    async (request, reply) => {
      const existing = loadWishlistItem(request.user!.id, request.params.id);
      if (!existing) {
        return reply.code(404).send({ error: "NOT_FOUND", message: "Element no trobat" });
      }

      if (ownsGameOnPlatform(request.user!.id, existing.game.id, existing.item.platform)) {
        return reply.code(409).send({
          error: "ALREADY_OWNED",
          message: "Ja tens aquest joc en aquesta plataforma a la biblioteca",
        });
      }

      const body = request.body ?? {};
      const ownership = parseOwnership(body.ownership, "physical");
      if (!ownership) {
        return reply
          .code(400)
          .send({ error: "INVALID_OWNERSHIP", message: "ownership ha de ser physical o digital" });
      }

      const nowIso = new Date().toISOString();
      const regionInput = asText(body.region, 80);
      const item: LibraryItemRow = {
        id: randomUUID(),
        userId: request.user!.id,
        gameId: existing.game.id,
        productId: existing.item.productId,
        platform: existing.item.platform,
        ownership,
        status: "owned",
        region:
          ownership === "physical"
            ? (regionInput ?? existing.product?.region ?? null)
            : null,
        condition: asText(body.condition, 80),
        notes: body.notes === undefined ? existing.item.notes : asText(body.notes, 2000),
        acquiredAt: asText(body.acquiredAt, 40),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.insert(libraryItems).values(item).run();
      db.delete(wishlistItems).where(eq(wishlistItems.id, existing.item.id)).run();

      return reply.code(201).send({
        item: itemDtoForUser(request.user!.id, {
          item,
          game: existing.game,
          product: existing.product,
        }),
      });
    },
  );

  // ---------------------------------------------------------------------------
  // Public library sharing
  // ---------------------------------------------------------------------------

  app.get("/share", { preHandler: requireUser }, async (request) => {
    const user = request.user!;
    return { public: user.libraryPublic, slug: user.shareSlug };
  });

  app.put<{ Body: Record<string, unknown> }>(
    "/share",
    { preHandler: requireUser },
    async (request, reply) => {
      const body = request.body ?? {};
      if (typeof body.public !== "boolean") {
        return reply
          .code(400)
          .send({ error: "INVALID_PUBLIC", message: "El camp public ha de ser booleà" });
      }

      const user = request.user!;
      let slug = user.shareSlug;

      if (body.slug !== undefined && body.slug !== null) {
        if (typeof body.slug !== "string") {
          return reply.code(400).send({ error: "INVALID_SLUG", message: "Slug no vàlid" });
        }
        const candidate = body.slug.trim().toLowerCase();
        if (candidate) {
          if (!SLUG_RE.test(candidate) || RESERVED_SLUGS.has(candidate)) {
            return reply.code(400).send({
              error: "INVALID_SLUG",
              message:
                "El slug ha de tenir entre 3 i 40 caràcters (a-z, 0-9 i guions) i no pot ser reservat",
            });
          }
          slug = candidate;
        }
      }

      if (body.public && !slug) {
        for (let attempt = 0; attempt < 8; attempt++) {
          const candidate = `${slugifyName(user.name || user.email)}-${randomBytes(3).toString("hex")}`;
          if (!RESERVED_SLUGS.has(candidate) && !slugTaken(candidate, user.id)) {
            slug = candidate;
            break;
          }
        }
        if (!slug) {
          return reply
            .code(500)
            .send({ error: "SLUG_GENERATION_FAILED", message: "No s'ha pogut generar un slug" });
        }
      }

      if (slug && slugTaken(slug, user.id)) {
        return reply
          .code(409)
          .send({ error: "SLUG_TAKEN", message: "Aquest slug ja està en ús per un altre usuari" });
      }

      db.update(users)
        .set({ libraryPublic: body.public, shareSlug: slug })
        .where(eq(users.id, user.id))
        .run();

      return { public: body.public, slug };
    },
  );

  app.get<{ Params: { slug: string } }>(
    "/public/libraries/:slug",
    async (request, reply) => {
      const slug = request.params.slug.trim().toLowerCase();
      const owner = findPublicLibraryOwner(slug);
      if (!owner) {
        return reply.code(404).send({
          error: "LIBRARY_NOT_FOUND",
          message: "Aquesta biblioteca no existeix o no és pública",
        });
      }

      const rows = db
        .select({ item: libraryItems, game: games, product: products })
        .from(libraryItems)
        .innerJoin(games, eq(libraryItems.gameId, games.id))
        .leftJoin(products, eq(libraryItems.productId, products.id))
        .where(eq(libraryItems.userId, owner.id))
        .orderBy(desc(libraryItems.createdAt))
        .all();

      const values = pricing.getItemValuations(owner.id);
      return {
        owner: { name: owner.name },
        slug: owner.shareSlug,
        items: rows.map((row) => publicItemDto(row, values[row.item.id] ?? null)),
        platformTotals: readPlatformTotals(),
      };
    },
  );

  app.get<{ Params: { slug: string } }>(
    "/public/libraries/:slug/valuation",
    async (request, reply) => {
      const slug = request.params.slug.trim().toLowerCase();
      const owner = findPublicLibraryOwner(slug);
      if (!owner) {
        return reply.code(404).send({
          error: "LIBRARY_NOT_FOUND",
          message: "Aquesta biblioteca no existeix o no és pública",
        });
      }
      return pricing.getValuationForUser(owner.id);
    },
  );

  return app;
}
