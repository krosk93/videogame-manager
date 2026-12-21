import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { libraryItems, openDatabase, seedCatalog, type Db } from "@vgm/db";
import {
  ProviderUnavailableError,
  type BarcodeProvider,
  type GameMetadata,
  type GameMetadataProvider,
  type GameMetadataSearchOptions,
  type NormalizedCode,
  type ProviderResult,
  type TitleCodeLookupResult,
  type TitleCodeProvider,
} from "@vgm/providers";
import type { PlatformCatalog } from "@vgm/launchbox";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { normalizeStoredPlatforms } from "../src/catalog";

class FakeProvider implements BarcodeProvider {
  name = "fake";
  calls: string[] = [];
  result: ProviderResult | null = null;
  error: Error | null = null;

  async lookup(normalized: NormalizedCode): Promise<ProviderResult | null> {
    this.calls.push(normalized.gtin);
    if (this.error) throw this.error;
    return this.result;
  }
}

class FakeMetadataProvider implements GameMetadataProvider {
  name: string;
  calls: string[] = [];
  platformHints: Array<string | null> = [];
  results: GameMetadata[] = [];
  error: Error | null = null;

  constructor(name = "igdb") {
    this.name = name;
  }

  async searchGames(
    query: string,
    options: GameMetadataSearchOptions = {},
  ): Promise<GameMetadata[]> {
    this.calls.push(query);
    this.platformHints.push(options.platform ?? null);
    if (this.error) throw this.error;
    return this.results.slice(0, options.limit ?? 5);
  }
}

class FakeTitleCodeProvider implements TitleCodeProvider {
  name = "titlescreen";
  calls: string[] = [];
  results = new Map<string, TitleCodeLookupResult>();
  error: Error | null = null;

  async lookup(code: string): Promise<TitleCodeLookupResult | null> {
    this.calls.push(code);
    if (this.error) throw this.error;
    return this.results.get(code) ?? null;
  }
}

interface Ctx {
  app: FastifyInstance;
  provider: FakeProvider;
  metadata?: FakeMetadataProvider;
  db: Db;
  sqlite: { close: () => void };
}

async function createCtx(
  options: {
    metadata?: FakeMetadataProvider;
    metadataProviders?: FakeMetadataProvider[];
    titleCodeProvider?: TitleCodeProvider;
    platformCatalog?: PlatformCatalog;
    adminEmails?: string[];
  } = {},
): Promise<Ctx> {
  const provider = new FakeProvider();
  const metadataProviders = options.metadataProviders ?? (options.metadata ? [options.metadata] : undefined);
  const { db, sqlite } = openDatabase(":memory:");
  seedCatalog(db);
  const app = buildApp({
    db,
    sqlite,
    providers: [provider],
    metadataProviders,
    titleCodeProvider: options.titleCodeProvider,
    platformCatalog: options.platformCatalog,
    adminEmails: options.adminEmails,
    negativeCacheTtlMs: 60_000,
    enrichmentRetryMs: 60_000,
  });
  await app.ready();
  return { app, provider, metadata: options.metadata, db, sqlite };
}

function sessionCookie(res: { cookies: Array<{ name: string; value: string }> }): string {
  const cookie = res.cookies.find((entry) => entry.name === "vgm_session");
  if (!cookie) throw new Error("No s'ha retornat la cookie de sessió");
  return `${cookie.name}=${cookie.value}`;
}

async function register(app: FastifyInstance, email = "alice@example.com") {
  const res = await app.inject({
    method: "POST",
    url: "/auth/register",
    payload: { email, password: "password123", name: "Alice" },
  });
  expect(res.statusCode).toBe(201);
  const body = res.json() as {
    token?: unknown;
    user: { id: string; email: string; name: string; role: "user" | "admin" };
  };
  expect(body.token).toBeUndefined();
  const setCookie = res.headers["set-cookie"];
  const setCookieText = Array.isArray(setCookie) ? setCookie.join(";") : String(setCookie ?? "");
  expect(setCookieText).toContain("HttpOnly");
  expect(setCookieText).toContain("SameSite=Lax");
  // Tests use the cookie value as an opaque session identifier.
  return { token: sessionCookie(res), user: body.user };
}

function auth(cookie: string) {
  return { cookie };
}

describe("API", () => {
  let ctx: Ctx;

  beforeEach(async () => {
    ctx = await createCtx();
  });

  afterEach(async () => {
    await ctx.app.close();
    ctx.sqlite.close();
  });

  describe("auth", () => {
    it("registers, logs in and returns the current user", async () => {
      const { app } = ctx;
      const { token, user } = await register(app);
      expect(user.email).toBe("alice@example.com");

      const me = await app.inject({ method: "GET", url: "/auth/me", headers: auth(token) });
      expect(me.statusCode).toBe(200);
      expect(me.json().user.email).toBe("alice@example.com");

      const login = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: "alice@example.com", password: "password123" },
      });
      expect(login.statusCode).toBe(200);
      expect(login.json().token).toBeUndefined();
      expect(login.json().user.email).toBe("alice@example.com");
      const loginMe = await app.inject({
        method: "GET",
        url: "/auth/me",
        headers: auth(sessionCookie(login)),
      });
      expect(loginMe.statusCode).toBe(200);

      const logout = await app.inject({
        method: "POST",
        url: "/auth/logout",
        headers: auth(sessionCookie(login)),
      });
      expect(logout.statusCode).toBe(200);
      const afterLogout = await app.inject({
        method: "GET",
        url: "/auth/me",
        headers: auth(sessionCookie(login)),
      });
      expect(afterLogout.statusCode).toBe(401);

      // Raw session tokens are never accepted through headers or URLs.
      const rawToken = token.split("=")[1] ?? "";
      const bearer = await app.inject({
        method: "GET",
        url: "/auth/me",
        headers: { authorization: `Bearer ${rawToken}` },
      });
      expect(bearer.statusCode).toBe(401);
      const queryToken = await app.inject({
        method: "GET",
        url: `/auth/me?token=${encodeURIComponent(rawToken)}`,
      });
      expect(queryToken.statusCode).toBe(401);

      const wrong = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: "alice@example.com", password: "incorrecta" },
      });
      expect(wrong.statusCode).toBe(401);

      const duplicate = await app.inject({
        method: "POST",
        url: "/auth/register",
        payload: { email: "alice@example.com", password: "password123" },
      });
      expect(duplicate.statusCode).toBe(409);
    });

    it("rejects unauthenticated library access", async () => {
      const res = await ctx.app.inject({ method: "GET", url: "/library" });
      expect(res.statusCode).toBe(401);
    });
  });

  describe("cache-first lookup", () => {
    it("resolves all five seeded codes locally without calling providers", async () => {
      const { app, provider } = ctx;
      const { token } = await register(app);

      const expected: Record<string, { title: string; platform: string }> = {
        "5021290092723": { title: "Forspoken", platform: "PlayStation 5" },
        "5030917245886": { title: "Call of Duty: Black Ops 4", platform: "Xbox One" },
        "045496332716": { title: "Donkey Kong Country: Tropical Freeze", platform: "Wii U" },
        "711719637769": { title: "Tekken 5 (Platinum)", platform: "PlayStation 2" },
        "711719723929": { title: "Gran Turismo", platform: "PlayStation" },
      };

      for (const [code, meta] of Object.entries(expected)) {
        const res = await app.inject({
          method: "GET",
          url: `/lookup/${code}`,
          headers: auth(token),
        });
        expect(res.statusCode, code).toBe(200);
        const body = res.json();
        expect(body).toMatchObject({
          found: true,
          cached: true,
          code,
          product: { title: meta.title, platform: meta.platform },
        });
      }

      expect(provider.calls).toHaveLength(0);
    });

    it("uses the provider once, then serves the next lookup from the global catalog", async () => {
      const { app, provider } = ctx;
      const { token } = await register(app);
      provider.result = {
        title: "Test Game PC",
        platform: "PC",
        source: "fake",
        confidence: 80,
        raw: { test: true },
      };

      const first = await app.inject({
        method: "GET",
        url: "/lookup/5901234123457",
        headers: auth(token),
      });
      expect(first.statusCode).toBe(200);
      expect(first.json()).toMatchObject({
        found: true,
        cached: false,
        source: "fake",
        product: { title: "Test Game PC", platform: "PC", gtin: "05901234123457" },
        game: { name: "Test Game PC" },
      });
      expect(provider.calls).toEqual(["05901234123457"]);

      const second = await app.inject({
        method: "GET",
        url: "/lookup/5901234123457",
        headers: auth(token),
      });
      expect(second.statusCode).toBe(200);
      expect(second.json().cached).toBe(true);
      expect(provider.calls).toHaveLength(1);

      // A second user gets the same global product with zero new provider calls.
      const bob = await register(app, "bob@example.com");
      const third = await app.inject({
        method: "GET",
        url: "/lookup/5901234123457",
        headers: auth(bob.token),
      });
      expect(third.statusCode).toBe(200);
      expect(third.json().cached).toBe(true);
      expect(provider.calls).toHaveLength(1);
    });

    it("caches not-found results and lets a manual override replace them", async () => {
      const { app, provider } = ctx;
      const { token } = await register(app);
      provider.result = null;

      const first = await app.inject({
        method: "GET",
        url: "/lookup/4006381333931",
        headers: auth(token),
      });
      expect(first.statusCode).toBe(404);
      expect(first.json()).toMatchObject({
        error: "LOOKUP_NOT_FOUND",
        cached: false,
        gtin: "04006381333931",
      });
      expect(provider.calls).toHaveLength(1);

      const second = await app.inject({
        method: "GET",
        url: "/lookup/4006381333931",
        headers: auth(token),
      });
      expect(second.statusCode).toBe(404);
      expect(second.json().cached).toBe(true);
      expect(provider.calls).toHaveLength(1);

      const manual = await app.inject({
        method: "POST",
        url: "/library/items/manual",
        headers: auth(token),
        payload: {
          title: "Manual Override",
          code: "4006381333931",
          platform: "PlayStation 5",
          ownership: "physical",
        },
      });
      expect(manual.statusCode).toBe(201);
      expect(manual.json().item.product).toMatchObject({
        title: "Manual Override",
        source: "manual",
        confidence: 100,
        verified: true,
      });

      const after = await app.inject({
        method: "GET",
        url: "/lookup/4006381333931",
        headers: auth(token),
      });
      expect(after.statusCode).toBe(200);
      expect(after.json()).toMatchObject({
        cached: true,
        product: { title: "Manual Override" },
      });
      expect(provider.calls).toHaveLength(1);
    });

    it("does not negative-cache provider outages", async () => {
      const { app, provider } = ctx;
      const { token } = await register(app);
      provider.error = new ProviderUnavailableError("límit assolit");

      const down = await app.inject({
        method: "GET",
        url: "/lookup/5901234123464",
        headers: auth(token),
      });
      expect(down.statusCode).toBe(503);
      expect(down.json().error).toBe("PROVIDER_UNAVAILABLE");
      expect(provider.calls).toHaveLength(1);

      provider.error = null;
      provider.result = { title: "Recovered", platform: "PC", source: "fake", confidence: 50 };
      const recovered = await app.inject({
        method: "GET",
        url: "/lookup/5901234123464",
        headers: auth(token),
      });
      expect(recovered.statusCode).toBe(200);
      expect(recovered.json().product.title).toBe("Recovered");
      expect(provider.calls).toHaveLength(2);
    });

    it("rejects invalid barcodes with 400", async () => {
      const { app } = ctx;
      const { token } = await register(app);
      const res = await app.inject({
        method: "GET",
        url: "/lookup/5021290092724",
        headers: auth(token),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("INVALID_CODE");
    });
  });

  describe("IGDB metadata enrichment", () => {
    const sampleMeta: GameMetadata = {
      source: "igdb",
      externalId: "1234",
      name: "Call of Duty: Black Ops 4",
      summary: "Battle royale shooter",
      coverUrl: "https://images.igdb.com/igdb/image/upload/t_cover_big/coabc.jpg",
      releaseDate: "2018-10-12",
      developer: "Treyarch",
      publisher: "Activision",
      genres: ["Shooter"],
      platforms: ["Xbox One"],
    };

    it("enriches a seeded game once and caches the metadata", async () => {
      const metadata = new FakeMetadataProvider();
      metadata.results = [sampleMeta];
      const local = await createCtx({ metadata });
      try {
        const { token } = await register(local.app);
        const first = await local.app.inject({
          method: "GET",
          url: "/lookup/5030917245886",
          headers: auth(token),
        });
        expect(first.statusCode).toBe(200);
        expect(first.json().game).toMatchObject({
          igdbId: 1234,
          summary: "Battle royale shooter",
          coverUrl: sampleMeta.coverUrl,
          genres: ["Shooter"],
          releaseDate: "2018-10-12",
          developer: "Treyarch",
          publisher: "Activision",
        });
        expect(metadata.calls).toEqual(["Call of Duty: Black Ops 4"]);

        const second = await local.app.inject({
          method: "GET",
          url: "/lookup/5030917245886",
          headers: auth(token),
        });
        expect(second.statusCode).toBe(200);
        expect(second.json().game.igdbId).toBe(1234);
        expect(metadata.calls).toHaveLength(1);
      } finally {
        await local.app.close();
        local.sqlite.close();
      }
    });

    it("enriches manual additions and exposes an authenticated IGDB search", async () => {
      const metadata = new FakeMetadataProvider();
      metadata.results = [
        {
          ...sampleMeta,
          externalId: "999",
          name: "Manual Game",
          genres: ["Adventure"],
          platforms: ["PC"],
        },
      ];
      const local = await createCtx({ metadata });
      try {
        const { token } = await register(local.app);
        const added = await local.app.inject({
          method: "POST",
          url: "/library/items/manual",
          headers: auth(token),
          payload: { title: "Manual Game", platform: "PC", ownership: "digital" },
        });
        expect(added.statusCode).toBe(201);
        expect(added.json().item.game).toMatchObject({
          name: "Manual Game",
          igdbId: 999,
          genres: ["Adventure"],
          coverUrl: sampleMeta.coverUrl,
        });
        expect(metadata.calls).toEqual(["Manual Game"]);

        const search = await local.app.inject({
          method: "GET",
          url: "/igdb/search?q=Manual%20Game",
          headers: auth(token),
        });
        expect(search.statusCode).toBe(200);
        expect(search.json().results).toHaveLength(1);
        expect(search.json().results[0].externalId).toBe("999");
        expect(search.json().results[0].source).toBe("igdb");

        const unauthorized = await local.app.inject({
          method: "GET",
          url: "/igdb/search?q=Manual",
        });
        expect(unauthorized.statusCode).toBe(401);
      } finally {
        await local.app.close();
        local.sqlite.close();
      }
    });

    it("keeps lookups working when IGDB fails and throttles retries", async () => {
      const metadata = new FakeMetadataProvider();
      metadata.error = new ProviderUnavailableError("IGDB down");
      const local = await createCtx({ metadata });
      try {
        const { token } = await register(local.app);
        const first = await local.app.inject({
          method: "GET",
          url: "/lookup/5021290092723",
          headers: auth(token),
        });
        expect(first.statusCode).toBe(200);
        expect(first.json().game).toMatchObject({
          name: "Forspoken",
          igdbId: null,
          coverUrl: null,
        });
        expect(metadata.calls).toHaveLength(1);

        const second = await local.app.inject({
          method: "GET",
          url: "/lookup/5021290092723",
          headers: auth(token),
        });
        expect(second.statusCode).toBe(200);
        expect(metadata.calls).toHaveLength(1);
      } finally {
        await local.app.close();
        local.sqlite.close();
      }
    });

    it("uses LaunchBox first and skips IGDB when LaunchBox matches", async () => {
      const launchbox = new FakeMetadataProvider("launchbox");
      launchbox.results = [
        {
          source: "launchbox",
          externalId: "147569",
          name: "Call of Duty: Black Ops IIII",
          summary: "LB summary",
          coverUrl: "https://images.launchbox-app.com/cover-eu.jpg",
          releaseDate: "2018-10-12",
          developer: "Treyarch",
          publisher: "Activision",
          genres: ["Shooter"],
          platforms: ["Microsoft Xbox One"],
          esrb: "M - Mature",
        },
      ];
      const igdb = new FakeMetadataProvider("igdb");
      igdb.results = [sampleMeta];
      const local = await createCtx({ metadataProviders: [launchbox, igdb] });
      try {
        const { token } = await register(local.app);
        const first = await local.app.inject({
          method: "GET",
          url: "/lookup/5030917245886",
          headers: auth(token),
        });
        expect(first.statusCode).toBe(200);
        expect(first.json().game).toMatchObject({
          name: "Call of Duty: Black Ops 4",
          launchboxId: 147569,
          igdbId: null,
          metadataSource: "launchbox",
          summary: "LB summary",
          coverUrl: "https://images.launchbox-app.com/cover-eu.jpg",
          esrb: "M - Mature",
          genres: ["Shooter"],
        });
        expect(launchbox.calls).toEqual(["Call of Duty: Black Ops 4"]);
        expect(launchbox.platformHints).toEqual(["Xbox One"]);
        expect(igdb.calls).toHaveLength(0);

        const second = await local.app.inject({
          method: "GET",
          url: "/lookup/5030917245886",
          headers: auth(token),
        });
        expect(second.statusCode).toBe(200);
        expect(launchbox.calls).toHaveLength(1);
        expect(igdb.calls).toHaveLength(0);
      } finally {
        await local.app.close();
        local.sqlite.close();
      }
    });

    it("falls back to IGDB when LaunchBox has no match", async () => {
      const launchbox = new FakeMetadataProvider("launchbox");
      launchbox.results = [];
      const igdb = new FakeMetadataProvider("igdb");
      igdb.results = [sampleMeta];
      const local = await createCtx({ metadataProviders: [launchbox, igdb] });
      try {
        const { token } = await register(local.app);
        const first = await local.app.inject({
          method: "GET",
          url: "/lookup/5030917245886",
          headers: auth(token),
        });
        expect(first.statusCode).toBe(200);
        expect(first.json().game).toMatchObject({
          launchboxId: null,
          igdbId: 1234,
          metadataSource: "igdb",
          coverUrl: sampleMeta.coverUrl,
        });
        expect(launchbox.calls).toHaveLength(1);
        expect(igdb.calls).toHaveLength(1);

        const second = await local.app.inject({
          method: "GET",
          url: "/lookup/5030917245886",
          headers: auth(token),
        });
        expect(second.statusCode).toBe(200);
        expect(launchbox.calls).toHaveLength(1);
        expect(igdb.calls).toHaveLength(1);
      } finally {
        await local.app.close();
        local.sqlite.close();
      }
    });

    it("returns 503 from the IGDB search endpoint when not configured", async () => {
      const { token } = await register(ctx.app);
      const res = await ctx.app.inject({
        method: "GET",
        url: "/igdb/search?q=test",
        headers: auth(token),
      });
      expect(res.statusCode).toBe(503);
      expect(res.json().error).toBe("IGDB_NOT_CONFIGURED");
    });
  });

  describe("search by name and add from metadata", () => {
    it("searches LaunchBox first, reuses the canonical game, and adds library items without barcode", async () => {
      const launchbox = new FakeMetadataProvider("launchbox");
      const forspoke: GameMetadata = {
        source: "launchbox",
        externalId: "420568",
        name: "Forspoken",
        summary: "Open world RPG",
        coverUrl: "https://images.launchbox-app.com/forspoken.jpg",
        releaseDate: "2023-01-24",
        developer: "Luminous Productions",
        publisher: "Square Enix",
        genres: ["Role-Playing"],
        platforms: ["Sony Playstation 5"],
        esrb: "M - Mature",
      };
      launchbox.results = [forspoke];
      const igdb = new FakeMetadataProvider("igdb");
      igdb.results = [{ ...forspoke, source: "igdb", externalId: "123", name: "IGDB Forspoken" }];
      const local = await createCtx({ metadataProviders: [launchbox, igdb] });
      try {
        const { token } = await register(local.app);
        const unauthenticated = await local.app.inject({ method: "GET", url: "/search?q=Forspoken" });
        expect(unauthenticated.statusCode).toBe(401);

        const lookup = await local.app.inject({
          method: "GET",
          url: "/lookup/5021290092723",
          headers: auth(token),
        });
        expect(lookup.statusCode).toBe(200);
        const canonicalGameId = lookup.json().game.id as string;
        expect(lookup.json().game.launchboxId).toBe(420568);

        launchbox.calls.length = 0;
        launchbox.platformHints.length = 0;
        const search = await local.app.inject({
          method: "GET",
          url: "/search?q=Forspoken&platform=PlayStation%205",
          headers: auth(token),
        });
        expect(search.statusCode).toBe(200);
        expect(search.json()).toMatchObject({
          source: "launchbox",
          results: [
            {
              source: "launchbox",
              externalId: "420568",
              name: "Forspoken",
              platforms: ["PlayStation 5"],
            },
          ],
        });
        expect(launchbox.calls).toEqual(["Forspoken"]);
        expect(launchbox.platformHints).toEqual(["PlayStation 5"]);
        expect(igdb.calls).toHaveLength(0);

        const added = await local.app.inject({
          method: "POST",
          url: "/library/items/metadata",
          headers: auth(token),
          payload: {
            candidate: forspoke,
            platform: "PlayStation 5",
            ownership: "digital",
            condition: "Nou",
            notes: "Compra digital",
          },
        });
        expect(added.statusCode).toBe(201);
        expect(added.json().item).toMatchObject({
          platform: "PlayStation 5",
          ownership: "digital",
          condition: "Nou",
          notes: "Compra digital",
          product: null,
          game: {
            id: canonicalGameId,
            launchboxId: 420568,
            coverUrl: forspoke.coverUrl,
          },
        });
      } finally {
        await local.app.close();
        local.sqlite.close();
      }
    });

    it("canonicalizes platform aliases everywhere and migrates legacy stored values", async () => {
      const launchbox = new FakeMetadataProvider("launchbox");
      launchbox.results = [
        {
          source: "launchbox",
          externalId: "420568",
          name: "Forspoken",
          summary: null,
          coverUrl: null,
          releaseDate: null,
          developer: null,
          publisher: null,
          genres: [],
          platforms: ["Sony Playstation 5"],
        },
      ];
      const local = await createCtx({ metadata: launchbox });
      try {
        const { token } = await register(local.app);

        const search = await local.app.inject({
          method: "GET",
          url: "/search?q=Forspoken&platform=Sony%20Playstation%205",
          headers: auth(token),
        });
        expect(search.statusCode).toBe(200);
        expect(launchbox.platformHints).toEqual(["PlayStation 5"]);
        expect(search.json().results[0].platforms).toEqual(["PlayStation 5"]);

        const added = await local.app.inject({
          method: "POST",
          url: "/library/items/manual",
          headers: auth(token),
          payload: { title: "Alias Game", platform: "Sony Playstation 5", ownership: "physical" },
        });
        expect(added.statusCode).toBe(201);
        expect(added.json().item.platform).toBe("PlayStation 5");
        const itemId = added.json().item.id as string;

        const duplicateWish = await local.app.inject({
          method: "POST",
          url: "/wishlist/items/manual",
          headers: auth(token),
          payload: { title: "Alias Game", platform: "PS5" },
        });
        expect(duplicateWish.statusCode).toBe(409);
        expect(duplicateWish.json().error).toBe("ALREADY_OWNED");

        const wish = await local.app.inject({
          method: "POST",
          url: "/wishlist/items/manual",
          headers: auth(token),
          payload: { title: "Other Game", platform: "Microsoft Xbox Series X/S" },
        });
        expect(wish.statusCode).toBe(201);
        expect(wish.json().item.platform).toBe("Xbox Series X|S");

        const filtered = await local.app.inject({
          method: "GET",
          url: "/wishlist?platform=Xbox%20Series%20XS",
          headers: auth(token),
        });
        expect(filtered.statusCode).toBe(200);
        expect(filtered.json().items).toHaveLength(1);

        // Legacy rows written before canonicalization are rewritten on startup.
        local.db
          .update(libraryItems)
          .set({ platform: "Sony Playstation 3" })
          .where(eq(libraryItems.id, itemId))
          .run();
        expect(normalizeStoredPlatforms(local.db)).toBeGreaterThanOrEqual(1);
        const library = await local.app.inject({
          method: "GET",
          url: "/library",
          headers: auth(token),
        });
        expect(library.json().items[0].platform).toBe("PlayStation 3");
      } finally {
        await local.app.close();
        local.sqlite.close();
      }
    });

    it("falls back to IGDB search and adds wishlist items by metadata", async () => {
      const launchbox = new FakeMetadataProvider("launchbox");
      launchbox.results = [];
      const candidate: GameMetadata = {
        source: "igdb",
        externalId: "777",
        name: "Hades",
        summary: "Roguelike",
        coverUrl: "https://images.igdb.com/igdb/image/upload/t_cover_big/hades.jpg",
        releaseDate: "2020-09-17",
        developer: "Supergiant Games",
        publisher: "Supergiant Games",
        genres: ["Roguelike"],
        platforms: ["PC", "Nintendo Switch"],
        esrb: null,
      };
      const igdb = new FakeMetadataProvider("igdb");
      igdb.results = [candidate];
      const local = await createCtx({ metadataProviders: [launchbox, igdb] });
      try {
        const { token } = await register(local.app);
        const search = await local.app.inject({
          method: "GET",
          url: "/search?q=Hades",
          headers: auth(token),
        });
        expect(search.statusCode).toBe(200);
        expect(search.json()).toMatchObject({
          source: "igdb",
          results: [{ externalId: "777", name: "Hades" }],
        });
        expect(launchbox.calls).toHaveLength(1);
        expect(igdb.calls).toHaveLength(1);

        const wish = await local.app.inject({
          method: "POST",
          url: "/wishlist/items/metadata",
          headers: auth(token),
          payload: { candidate, platform: "Nintendo Switch", notes: "En oferta" },
        });
        expect(wish.statusCode).toBe(201);
        expect(wish.json().item).toMatchObject({
          platform: "Nintendo Switch",
          notes: "En oferta",
          product: null,
          game: { name: "Hades", igdbId: 777, coverUrl: candidate.coverUrl },
        });

        const duplicate = await local.app.inject({
          method: "POST",
          url: "/wishlist/items/metadata",
          headers: auth(token),
          payload: { candidate, platform: "Nintendo Switch" },
        });
        expect(duplicate.statusCode).toBe(409);
        expect(duplicate.json().error).toBe("ALREADY_WISHLISTED");

        const library = await local.app.inject({
          method: "POST",
          url: "/library/items/metadata",
          headers: auth(token),
          payload: { candidate, platform: "Nintendo Switch" },
        });
        expect(library.statusCode).toBe(201);
        expect(library.json().item).toMatchObject({
          platform: "Nintendo Switch",
          product: null,
          game: { igdbId: 777 },
        });

        const ownedConflict = await local.app.inject({
          method: "POST",
          url: "/wishlist/items/metadata",
          headers: auth(token),
          payload: { candidate, platform: "Nintendo Switch" },
        });
        expect(ownedConflict.statusCode).toBe(409);
        expect(ownedConflict.json().error).toBe("ALREADY_OWNED");
      } finally {
        await local.app.close();
        local.sqlite.close();
      }
    });

    it("retries metadata search on edit, switching sources or reporting none", async () => {
      const launchbox = new FakeMetadataProvider("launchbox");
      const igdb = new FakeMetadataProvider("igdb");
      const launchboxMatch: GameMetadata = {
        source: "launchbox",
        externalId: "420568",
        name: "Forspoken",
        summary: "LaunchBox summary",
        coverUrl: "https://images.launchbox-app.com/forspoken.jpg",
        releaseDate: "2023-01-24",
        developer: "Luminous Productions",
        publisher: "Square Enix",
        genres: ["Role-Playing"],
        platforms: ["Sony Playstation 5"],
      };
      const igdbMatch: GameMetadata = {
        source: "igdb",
        externalId: "999",
        name: "Forspoken Remake",
        summary: "IGDB summary",
        coverUrl: "https://images.igdb.com/igdb/image/upload/t_cover_big/remake.jpg",
        releaseDate: "2026-01-01",
        developer: "New Dev",
        publisher: "New Pub",
        genres: ["Action"],
        platforms: ["PC"],
      };
      launchbox.results = [launchboxMatch];
      igdb.results = [];
      const local = await createCtx({ metadataProviders: [launchbox, igdb] });
      try {
        const { token } = await register(local.app);
        const added = await local.app.inject({
          method: "POST",
          url: "/library/items/manual",
          headers: auth(token),
          payload: { title: "Forspoken", platform: "PlayStation 5", ownership: "physical" },
        });
        expect(added.statusCode).toBe(201);
        const item = added.json().item;
        expect(item.game).toMatchObject({
          name: "Forspoken",
          metadataSource: "launchbox",
          launchboxId: 420568,
          coverUrl: launchboxMatch.coverUrl,
        });

        // Edit title + platform: LaunchBox misses, IGDB is retried and matched.
        launchbox.results = [];
        igdb.results = [igdbMatch];
        const edited = await local.app.inject({
          method: "PATCH",
          url: `/library/items/${item.id}`,
          headers: auth(token),
          payload: { title: "Forspoken Remake", platform: "PC" },
        });
        expect(edited.statusCode).toBe(200);
        expect(edited.json().item).toMatchObject({
          platform: "PC",
          game: {
            name: "Forspoken Remake",
            metadataSource: "igdb",
            igdbId: 999,
            launchboxId: null,
            coverUrl: igdbMatch.coverUrl,
            genres: ["Action"],
          },
        });
        expect(launchbox.calls.at(-1)).toBe("Forspoken Remake");
        expect(launchbox.platformHints.at(-1)).toBe("PC");
        expect(igdb.calls.at(-1)).toBe("Forspoken Remake");
        expect(igdb.platformHints.at(-1)).toBe("PC");

        // Edit again with no match in either database: metadata is cleared and source is none.
        launchbox.results = [];
        igdb.results = [];
        const cleared = await local.app.inject({
          method: "PATCH",
          url: `/library/items/${item.id}`,
          headers: auth(token),
          payload: { title: "Unknown Game" },
        });
        expect(cleared.statusCode).toBe(200);
        expect(cleared.json().item.game).toMatchObject({
          name: "Unknown Game",
          metadataSource: null,
          igdbId: null,
          launchboxId: null,
          coverUrl: null,
          genres: [],
        });
      } finally {
        await local.app.close();
        local.sqlite.close();
      }
    });

    it("returns empty search results and validates inputs", async () => {
      const { app } = ctx;
      const { token } = await register(app);

      const empty = await app.inject({
        method: "GET",
        url: "/search?q=Nada",
        headers: auth(token),
      });
      expect(empty.statusCode).toBe(200);
      expect(empty.json()).toEqual({ results: [], source: null });

      const badQuery = await app.inject({
        method: "GET",
        url: "/search?q=a",
        headers: auth(token),
      });
      expect(badQuery.statusCode).toBe(400);

      const badCandidate = await app.inject({
        method: "POST",
        url: "/library/items/metadata",
        headers: auth(token),
        payload: { candidate: { source: "igdb" } },
      });
      expect(badCandidate.statusCode).toBe(400);
    });
  });

  describe("multi-user library", () => {
    it("adds by barcode, isolates libraries per user, patches and deletes", async () => {
      const { app, provider } = ctx;
      const alice = await register(app, "alice@example.com");

      const added = await app.inject({
        method: "POST",
        url: "/library/items",
        headers: auth(alice.token),
        payload: {
          code: "5030917245886",
          ownership: "physical",
          condition: "Molt bo",
          notes: "Edició UK",
        },
      });
      expect(added.statusCode).toBe(201);
      const item = added.json().item;
      expect(item).toMatchObject({
        platform: "Xbox One",
        ownership: "physical",
        condition: "Molt bo",
        notes: "Edició UK",
        game: { name: "Call of Duty: Black Ops 4" },
        product: { gtin: "05030917245886", code: "5030917245886" },
      });
      expect(provider.calls).toHaveLength(0);

      const aliceLibrary = await app.inject({
        method: "GET",
        url: "/library",
        headers: auth(alice.token),
      });
      expect(aliceLibrary.statusCode).toBe(200);
      expect(aliceLibrary.json().items).toHaveLength(1);

      const bob = await register(app, "bob@example.com");
      const bobLibrary = await app.inject({
        method: "GET",
        url: "/library",
        headers: auth(bob.token),
      });
      expect(bobLibrary.statusCode).toBe(200);
      expect(bobLibrary.json().items).toHaveLength(0);

      const forbiddenDelete = await app.inject({
        method: "DELETE",
        url: `/library/items/${item.id}`,
        headers: auth(bob.token),
      });
      expect(forbiddenDelete.statusCode).toBe(404);

      const patched = await app.inject({
        method: "PATCH",
        url: `/library/items/${item.id}`,
        headers: auth(alice.token),
        payload: { notes: "Comprat a GAME", ownership: "physical", status: "playing" },
      });
      expect(patched.statusCode).toBe(200);
      expect(patched.json().item).toMatchObject({
        notes: "Comprat a GAME",
        status: "playing",
      });

      const deleted = await app.inject({
        method: "DELETE",
        url: `/library/items/${item.id}`,
        headers: auth(alice.token),
      });
      expect(deleted.statusCode).toBe(200);

      const empty = await app.inject({
        method: "GET",
        url: "/library",
        headers: auth(alice.token),
      });
      expect(empty.json().items).toHaveLength(0);
    });

    it("adds a manual digital game without barcode", async () => {
      const { app } = ctx;
      const { token } = await register(app);

      const res = await app.inject({
        method: "POST",
        url: "/library/items/manual",
        headers: auth(token),
        payload: {
          title: "Digital Only",
          platform: "PC",
          ownership: "digital",
          notes: "Steam",
        },
      });
      expect(res.statusCode).toBe(201);
      expect(res.json().item).toMatchObject({
        platform: "PC",
        ownership: "digital",
        notes: "Steam",
        product: null,
        game: { name: "Digital Only" },
      });
    });

    it("stores and edits physical game region, ignores it for digital, and exposes LaunchBox platform totals", async () => {
      const platformCatalog: PlatformCatalog = {
        totals: () => ({ "PlayStation 5": 1080, "Xbox One": 1295 }),
      };
      const local = await createCtx({ platformCatalog });
      try {
        const { token } = await register(local.app);

        // Barcode lookup defaults to the product release region unless overridden.
        const fromCode = await local.app.inject({
          method: "POST",
          url: "/library/items",
          headers: auth(token),
          payload: { code: "5021290092723", ownership: "physical" },
        });
        expect(fromCode.statusCode).toBe(201);
        expect(fromCode.json().item.region).toBe("PAL ES");

        const manual = await local.app.inject({
          method: "POST",
          url: "/library/items/manual",
          headers: auth(token),
          payload: {
            title: "Region Game",
            platform: "PlayStation 5",
            ownership: "physical",
            region: "PAL UK",
          },
        });
        expect(manual.statusCode).toBe(201);
        expect(manual.json().item).toMatchObject({ region: "PAL UK", platform: "PlayStation 5" });
        const itemId = manual.json().item.id as string;

        const patched = await local.app.inject({
          method: "PATCH",
          url: `/library/items/${itemId}`,
          headers: auth(token),
          payload: { region: "NTSC US" },
        });
        expect(patched.statusCode).toBe(200);
        expect(patched.json().item.region).toBe("NTSC US");

        const digital = await local.app.inject({
          method: "POST",
          url: "/library/items/manual",
          headers: auth(token),
          payload: {
            title: "Digital Region Game",
            platform: "PlayStation 5",
            ownership: "digital",
            region: "PAL ES",
          },
        });
        expect(digital.statusCode).toBe(201);
        expect(digital.json().item.region).toBeNull();

        const digitalToPhysical = await local.app.inject({
          method: "PATCH",
          url: `/library/items/${digital.json().item.id}`,
          headers: auth(token),
          payload: { ownership: "physical", region: "JP" },
        });
        expect(digitalToPhysical.statusCode).toBe(200);
        expect(digitalToPhysical.json().item.region).toBe("JP");

        const library = await local.app.inject({
          method: "GET",
          url: "/library",
          headers: auth(token),
        });
        expect(library.statusCode).toBe(200);
        expect(library.json().platformTotals).toEqual({
          "PlayStation 5": 1080,
          "Xbox One": 1295,
        });

        const invalidRegion = await local.app.inject({
          method: "PATCH",
          url: `/library/items/${itemId}`,
          headers: auth(token),
          payload: { region: 123 },
        });
        expect(invalidRegion.statusCode).toBe(400);
        expect(invalidRegion.json().error).toBe("INVALID_REGION");
      } finally {
        await local.app.close();
        local.sqlite.close();
      }
    });

    it("rejects malformed ownership and missing titles", async () => {
      const { app } = ctx;
      const { token } = await register(app);

      const badOwnership = await app.inject({
        method: "POST",
        url: "/library/items/manual",
        headers: auth(token),
        payload: { title: "X", ownership: "rented" },
      });
      expect(badOwnership.statusCode).toBe(400);

      const missingTitle = await app.inject({
        method: "POST",
        url: "/library/items/manual",
        headers: auth(token),
        payload: { title: "   " },
      });
      expect(missingTitle.statusCode).toBe(400);
    });
  });

  describe("wishlist", () => {
    it("adds games by barcode, groups by platform, flags duplicates and moves to library", async () => {
      const { app } = ctx;
      const { token } = await register(app);

      const added = await app.inject({
        method: "POST",
        url: "/wishlist/items",
        headers: auth(token),
        payload: { code: "5030917245886", notes: "Esperant oferta" },
      });
      expect(added.statusCode).toBe(201);
      const wish = added.json().item;
      expect(wish).toMatchObject({
        platform: "Xbox One",
        notes: "Esperant oferta",
        game: { name: "Call of Duty: Black Ops 4" },
        product: { gtin: "05030917245886" },
      });
      expect(wish.ownership).toBeUndefined();

      const duplicate = await app.inject({
        method: "POST",
        url: "/wishlist/items",
        headers: auth(token),
        payload: { code: "5030917245886" },
      });
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json().error).toBe("ALREADY_WISHLISTED");

      const manual = await app.inject({
        method: "POST",
        url: "/wishlist/items/manual",
        headers: auth(token),
        payload: { title: "Half-Life 3", platform: "PC", notes: "Alguna vegada" },
      });
      expect(manual.statusCode).toBe(201);
      expect(manual.json().item).toMatchObject({ platform: "PC", product: null });

      const list = await app.inject({ method: "GET", url: "/wishlist", headers: auth(token) });
      expect(list.statusCode).toBe(200);
      const body = list.json();
      expect(body.items).toHaveLength(2);
      expect(body.groups.map((group: { platform: string }) => group.platform)).toEqual([
        "PC",
        "Xbox One",
      ]);
      expect(body.groups[0].items[0].game.name).toBe("Half-Life 3");

      const filtered = await app.inject({
        method: "GET",
        url: "/wishlist?platform=Xbox%20One",
        headers: auth(token),
      });
      expect(filtered.json().items).toHaveLength(1);
      expect(filtered.json().groups).toHaveLength(1);

      const moved = await app.inject({
        method: "PATCH",
        url: `/wishlist/items/${wish.id}`,
        headers: auth(token),
        payload: { platform: "PC" },
      });
      expect(moved.statusCode).toBe(200);
      expect(moved.json().item.platform).toBe("PC");

      const acquired = await app.inject({
        method: "POST",
        url: `/wishlist/items/${wish.id}/acquire`,
        headers: auth(token),
        payload: { ownership: "digital", condition: "Nou", notes: "Comprat en oferta" },
      });
      expect(acquired.statusCode).toBe(201);
      expect(acquired.json().item).toMatchObject({
        platform: "PC",
        ownership: "digital",
        condition: "Nou",
        notes: "Comprat en oferta",
        game: { name: "Call of Duty: Black Ops 4" },
      });

      const after = await app.inject({ method: "GET", url: "/wishlist", headers: auth(token) });
      expect(after.json().items).toHaveLength(1);
      expect(after.json().items[0].game.name).toBe("Half-Life 3");
      expect(after.json().groups).toHaveLength(1);

      const library = await app.inject({ method: "GET", url: "/library", headers: auth(token) });
      expect(library.json().items).toHaveLength(1);
      expect(library.json().items[0].game.name).toBe("Call of Duty: Black Ops 4");
    });

    it("refuses to wishlist something already owned and isolates per user", async () => {
      const { app } = ctx;
      const alice = await register(app, "alice@example.com");
      const bob = await register(app, "bob@example.com");

      const owned = await app.inject({
        method: "POST",
        url: "/library/items",
        headers: auth(alice.token),
        payload: { code: "5021290092723" },
      });
      expect(owned.statusCode).toBe(201);

      const wishOwned = await app.inject({
        method: "POST",
        url: "/wishlist/items",
        headers: auth(alice.token),
        payload: { code: "5021290092723" },
      });
      expect(wishOwned.statusCode).toBe(409);
      expect(wishOwned.json().error).toBe("ALREADY_OWNED");

      const bobWish = await app.inject({
        method: "POST",
        url: "/wishlist/items",
        headers: auth(bob.token),
        payload: { code: "5021290092723" },
      });
      expect(bobWish.statusCode).toBe(201);

      const aliceList = await app.inject({ method: "GET", url: "/wishlist", headers: auth(alice.token) });
      expect(aliceList.json().items).toHaveLength(0);
      const bobList = await app.inject({ method: "GET", url: "/wishlist", headers: auth(bob.token) });
      expect(bobList.json().items).toHaveLength(1);

      const del = await app.inject({
        method: "DELETE",
        url: `/wishlist/items/${bobWish.json().item.id}`,
        headers: auth(alice.token),
      });
      expect(del.statusCode).toBe(404);
    });

    it("validates manual wishlist and delete", async () => {
      const { app } = ctx;
      const { token } = await register(app);

      const missing = await app.inject({
        method: "POST",
        url: "/wishlist/items/manual",
        headers: auth(token),
        payload: { platform: "PC" },
      });
      expect(missing.statusCode).toBe(400);

      const added = await app.inject({
        method: "POST",
        url: "/wishlist/items/manual",
        headers: auth(token),
        payload: { title: "Wish Game", platform: "Nintendo Switch", notes: "Regal" },
      });
      expect(added.statusCode).toBe(201);
      const id = added.json().item.id;

      const renamed = await app.inject({
        method: "PATCH",
        url: `/wishlist/items/${id}`,
        headers: auth(token),
        payload: { title: "Wish Game Deluxe" },
      });
      expect(renamed.statusCode).toBe(200);
      expect(renamed.json().item).toMatchObject({
        platform: "Nintendo Switch",
        game: { name: "Wish Game Deluxe", metadataSource: null },
      });

      const noChanges = await app.inject({
        method: "PATCH",
        url: `/wishlist/items/${id}`,
        headers: auth(token),
        payload: {},
      });
      expect(noChanges.statusCode).toBe(400);

      const blankTitle = await app.inject({
        method: "PATCH",
        url: `/wishlist/items/${id}`,
        headers: auth(token),
        payload: { title: "   " },
      });
      expect(blankTitle.statusCode).toBe(400);

      const del = await app.inject({
        method: "DELETE",
        url: `/wishlist/items/${id}`,
        headers: auth(token),
      });
      expect(del.statusCode).toBe(200);
      const list = await app.inject({ method: "GET", url: "/wishlist", headers: auth(token) });
      expect(list.json().items).toHaveLength(0);
    });
  });

  describe("title codes (publisher/disc serials)", () => {
    const juicedMeta: GameMetadata = {
      source: "launchbox",
      externalId: "4860",
      name: "Juiced",
      summary: "Racing",
      coverUrl: "https://images.launchbox-app.com/juiced.jpg",
      releaseDate: "2005-06-15",
      developer: "Juice Games",
      publisher: "THQ",
      genres: ["Racing"],
      platforms: ["Sony Playstation 2"],
      esrb: "E - Everyone",
    };

    function setup() {
      const titleProvider = new FakeTitleCodeProvider();
      titleProvider.results.set("SLES53044", {
        code: "SLES53044",
        displayCode: "SLES-53044",
        title: "Juiced",
        platform: "PlayStation 2",
        region: "PAL EU",
        releaseYear: 2005,
        source: "titlescreen",
        raw: { matches: [] },
      });
      const launchbox = new FakeMetadataProvider("launchbox");
      launchbox.results = [juicedMeta];
      return { titleProvider, launchbox };
    }

    it("looks up, caches, enriches and searches SLES-53044", async () => {
      const { titleProvider, launchbox } = setup();
      const local = await createCtx({
        metadataProviders: [launchbox],
        titleCodeProvider: titleProvider,
      });
      try {
        const { token } = await register(local.app);
        const unauth = await local.app.inject({ method: "GET", url: "/lookup/SLES-53044" });
        expect(unauth.statusCode).toBe(401);

        const first = await local.app.inject({
          method: "GET",
          url: "/lookup/SLES-53044",
          headers: auth(token),
        });
        expect(first.statusCode).toBe(200);
        expect(first.json()).toMatchObject({
          found: true,
          kind: "title_code",
          code: "SLES-53044",
          normalizedCode: "SLES53044",
          gtin: null,
          format: "title_code",
          cached: false,
          source: "titlescreen",
          product: null,
          titleCode: {
            code: "SLES-53044",
            normalizedCode: "SLES53044",
            platform: "PlayStation 2",
            region: "PAL EU",
            releaseYear: 2005,
            source: "titlescreen",
          },
          game: {
            name: "Juiced",
            metadataSource: "launchbox",
            coverUrl: juicedMeta.coverUrl,
            genres: ["Racing"],
          },
        });
        expect(titleProvider.calls).toEqual(["SLES53044"]);
        expect(launchbox.calls).toEqual(["Juiced"]);
        expect(launchbox.platformHints).toEqual(["PlayStation 2"]);

        const second = await local.app.inject({
          method: "GET",
          url: "/lookup/SLES53044",
          headers: auth(token),
        });
        expect(second.statusCode).toBe(200);
        expect(second.json().cached).toBe(true);
        expect(titleProvider.calls).toHaveLength(1);

        const search = await local.app.inject({
          method: "GET",
          url: "/search?q=SLES-53044",
          headers: auth(token),
        });
        expect(search.statusCode).toBe(200);
        expect(search.json()).toMatchObject({
          source: "title_code",
          results: [
            {
              source: "title_code",
              externalId: "SLES-53044",
              name: "Juiced",
              platforms: ["PlayStation 2"],
              coverUrl: juicedMeta.coverUrl,
            },
          ],
        });
        expect(titleProvider.calls).toHaveLength(1);

        const unknown1 = await local.app.inject({
          method: "GET",
          url: "/lookup/SLES-00000",
          headers: auth(token),
        });
        expect(unknown1.statusCode).toBe(404);
        expect(unknown1.json()).toMatchObject({ kind: "title_code", error: "LOOKUP_NOT_FOUND", cached: false });
        const unknown2 = await local.app.inject({
          method: "GET",
          url: "/lookup/SLES-00000",
          headers: auth(token),
        });
        expect(unknown2.statusCode).toBe(404);
        expect(unknown2.json().cached).toBe(true);
        expect(titleProvider.calls).toEqual(["SLES53044", "SLES00000"]);
      } finally {
        await local.app.close();
        local.sqlite.close();
      }
    });

    it("adds library/wishlist items by title code and supports manual title codes", async () => {
      const { titleProvider, launchbox } = setup();
      const local = await createCtx({
        metadataProviders: [launchbox],
        titleCodeProvider: titleProvider,
      });
      try {
        const { token } = await register(local.app);

        const library = await local.app.inject({
          method: "POST",
          url: "/library/items",
          headers: auth(token),
          payload: { code: "SLES-53044", ownership: "physical", notes: "PAL" },
        });
        expect(library.statusCode).toBe(201);
        expect(library.json().item).toMatchObject({
          platform: "PlayStation 2",
          notes: "PAL",
          product: null,
          game: { name: "Juiced" },
        });

        const wish = await local.app.inject({
          method: "POST",
          url: "/wishlist/items",
          headers: auth(token),
          payload: { code: "SLES-53044", platform: "PC" },
        });
        expect(wish.statusCode).toBe(201);
        expect(wish.json().item).toMatchObject({ platform: "PC", product: null, game: { name: "Juiced" } });

        const dup = await local.app.inject({
          method: "POST",
          url: "/wishlist/items",
          headers: auth(token),
          payload: { code: "SLES-53044", platform: "PC" },
        });
        expect(dup.statusCode).toBe(409);
        expect(dup.json().error).toBe("ALREADY_WISHLISTED");

        const manual = await local.app.inject({
          method: "POST",
          url: "/library/items/manual",
          headers: auth(token),
          payload: { title: "Juiced", code: "SLES-53151", platform: "PlayStation 2" },
        });
        expect(manual.statusCode).toBe(201);
        expect(manual.json().item).toMatchObject({ platform: "PlayStation 2", product: null });

        // Manual title code is stored locally and resolved without hitting the provider.
        const manualLookup = await local.app.inject({
          method: "GET",
          url: "/lookup/SLES-53151",
          headers: auth(token),
        });
        expect(manualLookup.statusCode).toBe(200);
        expect(manualLookup.json()).toMatchObject({
          kind: "title_code",
          cached: true,
          source: "manual",
          titleCode: { code: "SLES-53151", source: "manual" },
        });
        expect(titleProvider.calls).toEqual(["SLES53044"]);
      } finally {
        await local.app.close();
        local.sqlite.close();
      }
    });
  });

  describe("library valuation", () => {
    it("lets admins upload CSV prices and serves private/public valuations from them", async () => {
      const local = await createCtx({ adminEmails: ["admin@example.com"] });
      try {
        const admin = await register(local.app, "admin@example.com");
        expect(admin.user.role).toBe("admin");
        const alice = await register(local.app, "alice@example.com");
        expect(alice.user.role).toBe("user");

        const unauthValuation = await local.app.inject({
          method: "GET",
          url: "/library/valuation",
        });
        expect(unauthValuation.statusCode).toBe(401);
        const unauthAdmin = await local.app.inject({ method: "GET", url: "/admin/prices" });
        expect(unauthAdmin.statusCode).toBe(401);
        const forbiddenPrices = await local.app.inject({
          method: "GET",
          url: "/admin/prices",
          headers: auth(alice.token),
        });
        expect(forbiddenPrices.statusCode).toBe(403);
        const forbiddenUpload = await local.app.inject({
          method: "POST",
          url: "/admin/prices",
          headers: auth(alice.token),
          payload: {
            filename: "prices.csv",
            csv: "game,console,loose_val,complete_val,new_val,date(D/M/Y)\nForspoken,PlayStation 5,5.50,7.41,10.46,14/04/2026",
          },
        });
        expect(forbiddenUpload.statusCode).toBe(403);

        const physical = await local.app.inject({
          method: "POST",
          url: "/library/items/manual",
          headers: auth(alice.token),
          payload: {
            title: "Forspoken",
            platform: "PlayStation 5",
            ownership: "physical",
            region: "PAL ES",
            condition: "Molt bo",
          },
        });
        expect(physical.statusCode).toBe(201);
        const snes = await local.app.inject({
          method: "POST",
          url: "/library/items/manual",
          headers: auth(alice.token),
          payload: {
            title: "Super Mario Bros.",
            platform: "Super Nintendo Entertainment System",
            ownership: "physical",
            condition: "Nou",
          },
        });
        expect(snes.statusCode).toBe(201);
        const digital = await local.app.inject({
          method: "POST",
          url: "/library/items/manual",
          headers: auth(alice.token),
          payload: {
            title: "Forspoken Digital",
            platform: "PlayStation 5",
            ownership: "digital",
            condition: "Nou",
          },
        });
        expect(digital.statusCode).toBe(201);

        const beforeUpload = await local.app.inject({
          method: "GET",
          url: "/library/valuation",
          headers: auth(alice.token),
        });
        expect(beforeUpload.statusCode).toBe(200);
        expect(beforeUpload.json()).toMatchObject({
          configured: false,
          source: null,
          totalCents: 0,
          totalPhysicalItems: 2,
          valuedItems: 0,
          unvaluedItems: 2,
        });

        const invalidHeader = await local.app.inject({
          method: "POST",
          url: "/admin/prices",
          headers: auth(admin.token),
          payload: { filename: "bad.csv", csv: "name,platform\nForspoken,PS5" },
        });
        expect(invalidHeader.statusCode).toBe(400);
        expect(invalidHeader.json().error).toBe("INVALID_PRICE_CSV");
        const emptyCsv = await local.app.inject({
          method: "POST",
          url: "/admin/prices",
          headers: auth(admin.token),
          payload: { filename: "empty.csv", csv: "   " },
        });
        expect(emptyCsv.statusCode).toBe(400);

        const upload = await local.app.inject({
          method: "POST",
          url: "/admin/prices",
          headers: auth(admin.token),
          payload: {
            filename: "game_prices.csv",
            csv: [
              "game,console,loose_val,complete_val,new_val,date(D/M/Y)",
              "Forspoken,PlayStation 5,5.50,7.41,10.46,14/04/2026",
              "Super Mario Bros.,super-nintendo,50.00,120.50,N/A,14/04/2026",
              "Bad Row,nes,oops,1,2,14/04/2026",
            ].join("\n"),
          },
        });
        expect(upload.statusCode).toBe(200);
        expect(upload.json()).toMatchObject({
          importedRows: 2,
          skippedRows: 1,
          totalRows: 3,
          summary: {
            count: 2,
            latestPriceDate: "2026-04-14",
            lastImport: {
              filename: "game_prices.csv",
              totalRows: 3,
              importedRows: 2,
              skippedRows: 1,
            },
          },
        });
        expect(upload.json().errors).toHaveLength(1);

        const valued = await local.app.inject({
          method: "GET",
          url: "/library/valuation",
          headers: auth(alice.token),
        });
        expect(valued.statusCode).toBe(200);
        expect(valued.json()).toEqual({
          configured: true,
          source: "csv",
          currency: "USD",
          totalCents: 741 + 12050,
          totalPhysicalItems: 2,
          valuedItems: 2,
          unvaluedItems: 0,
          updatedAt: "2026-04-14",
        });

        const libraryWithValues = await local.app.inject({
          method: "GET",
          url: "/library",
          headers: auth(alice.token),
        });
        expect(libraryWithValues.statusCode).toBe(200);
        const itemValues = Object.fromEntries(
          libraryWithValues
            .json()
            .items.map((item: { game: { name: string }; estimatedValueCents: unknown }) => [
              item.game.name,
              item.estimatedValueCents,
            ]),
        );
        expect(itemValues).toEqual({
          Forspoken: 741,
          "Super Mario Bros.": 12050,
          "Forspoken Digital": null,
        });

        const share = await local.app.inject({
          method: "PUT",
          url: "/share",
          headers: auth(alice.token),
          payload: { public: true, slug: "valuation-games" },
        });
        expect(share.statusCode).toBe(200);
        const publicValuation = await local.app.inject({
          method: "GET",
          url: "/public/libraries/valuation-games/valuation",
        });
        expect(publicValuation.statusCode).toBe(200);
        expect(publicValuation.json()).toMatchObject({
          configured: true,
          source: "csv",
          totalCents: 741 + 12050,
          valuedItems: 2,
          totalPhysicalItems: 2,
        });
        const publicLibrary = await local.app.inject({
          method: "GET",
          url: "/public/libraries/valuation-games",
        });
        expect(publicLibrary.statusCode).toBe(200);
        expect(
          Object.fromEntries(
            publicLibrary
              .json()
              .items.map(
                (item: { game: { name: string }; estimatedValueCents: unknown }) => [
                  item.game.name,
                  item.estimatedValueCents,
                ],
              ),
          ),
        ).toEqual({
          Forspoken: 741,
          "Super Mario Bros.": 12050,
          "Forspoken Digital": null,
        });
        const unknown = await local.app.inject({
          method: "GET",
          url: "/public/libraries/does-not-exist/valuation",
        });
        expect(unknown.statusCode).toBe(404);

        const adminSummary = await local.app.inject({
          method: "GET",
          url: "/admin/prices",
          headers: auth(admin.token),
        });
        expect(adminSummary.statusCode).toBe(200);
        expect(adminSummary.json().summary).toMatchObject({ count: 2 });

        const cleared = await local.app.inject({
          method: "DELETE",
          url: "/admin/prices",
          headers: auth(admin.token),
        });
        expect(cleared.statusCode).toBe(200);
        expect(cleared.json().summary).toMatchObject({ count: 0, lastImport: null });
        const afterClear = await local.app.inject({
          method: "GET",
          url: "/library/valuation",
          headers: auth(alice.token),
        });
        expect(afterClear.json()).toMatchObject({
          configured: false,
          totalCents: 0,
          totalPhysicalItems: 2,
          valuedItems: 0,
          unvaluedItems: 2,
        });
      } finally {
        await local.app.close();
        local.sqlite.close();
      }
    });

    it("reports pricing as not configured when no CSV prices have been imported", async () => {
      const { app } = ctx;
      const { token } = await register(app);
      const res = await app.inject({
        method: "GET",
        url: "/library/valuation",
        headers: auth(token),
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        configured: false,
        source: null,
        totalCents: 0,
        valuedItems: 0,
        unvaluedItems: 0,
      });
    });
  });

  describe("fuzzy price matching and admin review", () => {
    it("resolves typo titles, exposes review list and saves manual matches as aliases", async () => {
      const local = await createCtx({ adminEmails: ["admin@example.com"] });
      try {
        const admin = await register(local.app, "admin@example.com");
        const alice = await register(local.app, "alice@example.com");

        const added = await local.app.inject({
          method: "POST",
          url: "/library/items/manual",
          headers: auth(alice.token),
          payload: {
            title: "Elden Ring",
            platform: "PlayStation 5",
            ownership: "physical",
            condition: "Molt bo",
          },
        });
        expect(added.statusCode).toBe(201);
        const gameId = added.json().item.game.id as string;

        const csv = [
          "game,console,loose_val,complete_val,new_val,date(D/M/Y)",
          "Eldan Ring,PlayStation 5,10.00,20.00,30.00,14/04/2026",
        ].join("\n");

        const upload = await local.app.inject({
          method: "POST",
          url: "/admin/prices",
          headers: auth(admin.token),
          payload: { filename: "typos.csv", csv },
        });
        expect(upload.statusCode).toBe(200);
        expect(upload.json()).toMatchObject({ importedRows: 1, matchedRows: 1, reviewRows: 1 });

        const valued = await local.app.inject({
          method: "GET",
          url: "/library/valuation",
          headers: auth(alice.token),
        });
        expect(valued.json()).toMatchObject({
          configured: true,
          totalCents: 2000,
          valuedItems: 1,
          unvaluedItems: 0,
        });

        const forbiddenList = await local.app.inject({
          method: "GET",
          url: "/admin/prices/matches",
          headers: auth(alice.token),
        });
        expect(forbiddenList.statusCode).toBe(403);
        const forbiddenMatch = await local.app.inject({
          method: "PUT",
          url: "/admin/prices/whatever/match",
          headers: auth(alice.token),
          payload: { documentId: `game:${gameId}` },
        });
        expect(forbiddenMatch.statusCode).toBe(403);

        const review = await local.app.inject({
          method: "GET",
          url: "/admin/prices/matches",
          headers: auth(admin.token),
        });
        expect(review.statusCode).toBe(200);
        expect(review.json().counts).toMatchObject({ fuzzy: 1, unmatched: 0 });
        const item = review.json().items[0];
        expect(item).toMatchObject({
          title: "Eldan Ring",
          platform: "PlayStation 5",
          matchStatus: "fuzzy",
          matchedTitle: "Elden Ring",
          resolvedGameId: gameId,
        });

        const manual = await local.app.inject({
          method: "PUT",
          url: `/admin/prices/${item.id}/match`,
          headers: auth(admin.token),
          payload: { documentId: `game:${gameId}` },
        });
        expect(manual.statusCode).toBe(200);
        expect(manual.json().entry).toMatchObject({
          id: item.id,
          matchStatus: "manual",
          matchedTitle: "Elden Ring",
          resolvedGameId: gameId,
        });

        const missingDoc = await local.app.inject({
          method: "PUT",
          url: `/admin/prices/${item.id}/match`,
          headers: auth(admin.token),
          payload: { documentId: "game:does-not-exist" },
        });
        expect(missingDoc.statusCode).toBe(404);
        expect(missingDoc.json().error).toBe("SEARCH_DOCUMENT_NOT_FOUND");

        const reviewAfter = await local.app.inject({
          method: "GET",
          url: "/admin/prices/matches",
          headers: auth(admin.token),
        });
        expect(reviewAfter.json().items).toHaveLength(0);
        expect(reviewAfter.json().counts.manual).toBe(1);

        // Re-importing the same typo uses the saved alias, so it no longer needs review.
        const reupload = await local.app.inject({
          method: "POST",
          url: "/admin/prices",
          headers: auth(admin.token),
          payload: { filename: "typos.csv", csv },
        });
        expect(reupload.json()).toMatchObject({ importedRows: 1, matchedRows: 1, reviewRows: 0 });
        const all = await local.app.inject({
          method: "GET",
          url: "/admin/prices/matches?status=all",
          headers: auth(admin.token),
        });
        expect(all.json().items[0]?.matchStatus).not.toBe("unmatched");
        expect(all.json().items[0]?.matchStatus).not.toBe("fuzzy");
      } finally {
        await local.app.close();
        local.sqlite.close();
      }
    });
  });

  describe("admin registration controls and invitations", () => {
    it("switches open/invite/closed modes and consumes single-use invitation links", async () => {
      const local = await createCtx({ adminEmails: ["admin@example.com"] });
      try {
        const admin = await register(local.app, "admin@example.com");
        const regular = await register(local.app, "bob@example.com");

        const initial = await local.app.inject({ method: "GET", url: "/auth/registration" });
        expect(initial.statusCode).toBe(200);
        expect(initial.json()).toEqual({ mode: "open" });

        for (const request of [
          { method: "GET" as const, url: "/admin/registration" },
          { method: "PUT" as const, url: "/admin/registration", payload: { mode: "closed" } },
          { method: "GET" as const, url: "/admin/invitations" },
          { method: "POST" as const, url: "/admin/invitations", payload: {} },
        ]) {
          const res = await local.app.inject({
            ...request,
            headers: auth(regular.token),
          });
          expect(res.statusCode, `${request.method} ${request.url}`).toBe(403);
        }

        const adminGet = await local.app.inject({
          method: "GET",
          url: "/admin/registration",
          headers: auth(admin.token),
        });
        expect(adminGet.json()).toEqual({ mode: "open" });

        const invalidMode = await local.app.inject({
          method: "PUT",
          url: "/admin/registration",
          headers: auth(admin.token),
          payload: { mode: "sometimes" },
        });
        expect(invalidMode.statusCode).toBe(400);
        expect(invalidMode.json().error).toBe("INVALID_REGISTRATION_MODE");

        const toInvite = await local.app.inject({
          method: "PUT",
          url: "/admin/registration",
          headers: auth(admin.token),
          payload: { mode: "invite" },
        });
        expect(toInvite.statusCode).toBe(200);
        expect(toInvite.json()).toEqual({ mode: "invite" });
        const publicMode = await local.app.inject({ method: "GET", url: "/auth/registration" });
        expect(publicMode.json()).toEqual({ mode: "invite" });

        const noInvite = await local.app.inject({
          method: "POST",
          url: "/auth/register",
          payload: { email: "new@example.com", password: "password123" },
        });
        expect(noInvite.statusCode).toBe(403);
        expect(noInvite.json().error).toBe("INVITATION_REQUIRED");
        const badInvite = await local.app.inject({
          method: "POST",
          url: "/auth/register",
          payload: { email: "new@example.com", password: "password123", invite: "nope" },
        });
        expect(badInvite.statusCode).toBe(400);
        expect(badInvite.json().error).toBe("INVALID_INVITATION");

        const created = await local.app.inject({
          method: "POST",
          url: "/admin/invitations",
          headers: auth(admin.token),
          payload: { note: "amic" },
        });
        expect(created.statusCode).toBe(201);
        const invitation = created.json().invitation as {
          id: string;
          token: string;
          note: string;
          status: string;
        };
        expect(invitation.token).toMatch(/^[A-Za-z0-9_-]{20,}$/);
        expect(invitation).toMatchObject({ note: "amic", status: "active" });

        const listActive = await local.app.inject({
          method: "GET",
          url: "/admin/invitations",
          headers: auth(admin.token),
        });
        expect(listActive.json().mode).toBe("invite");
        expect(listActive.json().invitations).toHaveLength(1);
        expect(listActive.json().invitations[0]).toMatchObject({
          id: invitation.id,
          note: "amic",
          status: "active",
          usedByEmail: null,
        });

        const invited = await local.app.inject({
          method: "POST",
          url: "/auth/register",
          payload: {
            email: "invitee@example.com",
            password: "password123",
            name: "Invitada",
            invite: invitation.token,
          },
        });
        expect(invited.statusCode).toBe(201);
        expect(invited.json().user.role).toBe("user");

        const reuse = await local.app.inject({
          method: "POST",
          url: "/auth/register",
          payload: {
            email: "invitee2@example.com",
            password: "password123",
            invite: invitation.token,
          },
        });
        expect(reuse.statusCode).toBe(400);
        expect(reuse.json().error).toBe("INVALID_INVITATION");

        const listUsed = await local.app.inject({
          method: "GET",
          url: "/admin/invitations",
          headers: auth(admin.token),
        });
        expect(listUsed.json().invitations[0]).toMatchObject({
          id: invitation.id,
          status: "used",
          usedByEmail: "invitee@example.com",
        });

        const remove = await local.app.inject({
          method: "DELETE",
          url: `/admin/invitations/${invitation.id}`,
          headers: auth(admin.token),
        });
        expect(remove.statusCode).toBe(200);
        const missing = await local.app.inject({
          method: "DELETE",
          url: `/admin/invitations/${invitation.id}`,
          headers: auth(admin.token),
        });
        expect(missing.statusCode).toBe(404);

        const secondInvite = await local.app.inject({
          method: "POST",
          url: "/admin/invitations",
          headers: auth(admin.token),
          payload: {},
        });
        const secondToken = secondInvite.json().invitation.token as string;
        const toClosed = await local.app.inject({
          method: "PUT",
          url: "/admin/registration",
          headers: auth(admin.token),
          payload: { mode: "closed" },
        });
        expect(toClosed.json()).toEqual({ mode: "closed" });
        const blocked = await local.app.inject({
          method: "POST",
          url: "/auth/register",
          payload: {
            email: "closed@example.com",
            password: "password123",
            invite: secondToken,
          },
        });
        expect(blocked.statusCode).toBe(403);
        expect(blocked.json().error).toBe("REGISTRATION_CLOSED");

        await local.app.inject({
          method: "PUT",
          url: "/admin/registration",
          headers: auth(admin.token),
          payload: { mode: "open" },
        });
        const reopened = await local.app.inject({
          method: "POST",
          url: "/auth/register",
          payload: { email: "free@example.com", password: "password123" },
        });
        expect(reopened.statusCode).toBe(201);
      } finally {
        await local.app.close();
        local.sqlite.close();
      }
    });
  });

  describe("public library sharing", () => {
    it("enables, serves a public view without private fields, and disables", async () => {
      const { app } = ctx;
      const alice = await register(app, "alice@example.com");

      const initial = await app.inject({ method: "GET", url: "/share", headers: auth(alice.token) });
      expect(initial.json()).toEqual({ public: false, slug: null });

      await app.inject({
        method: "POST",
        url: "/library/items",
        headers: auth(alice.token),
        payload: { code: "5030917245886", notes: "Nota privada", condition: "Molt bo" },
      });

      const enabled = await app.inject({
        method: "PUT",
        url: "/share",
        headers: auth(alice.token),
        payload: { public: true, slug: "alice-games" },
      });
      expect(enabled.statusCode).toBe(200);
      expect(enabled.json()).toEqual({ public: true, slug: "alice-games" });

      const pub = await app.inject({ method: "GET", url: "/public/libraries/alice-games" });
      expect(pub.statusCode).toBe(200);
      const body = pub.json();
      expect(body).toMatchObject({ owner: { name: "Alice" }, slug: "alice-games" });
      expect(body.owner.email).toBeUndefined();
      expect(body.items).toHaveLength(1);
      expect(body.items[0]).toMatchObject({
        platform: "Xbox One",
        condition: "Molt bo",
        region: "PAL UK",
        game: { name: "Call of Duty: Black Ops 4" },
      });
      expect(body.platformTotals).toEqual({});
      expect(body.items[0].notes).toBeUndefined();
      expect(body.items[0].product).toMatchObject({ code: "5030917245886", region: "PAL UK" });
      expect(body.items[0].product.source).toBeUndefined();

      const bob = await register(app, "bob@example.com");
      const taken = await app.inject({
        method: "PUT",
        url: "/share",
        headers: auth(bob.token),
        payload: { public: true, slug: "alice-games" },
      });
      expect(taken.statusCode).toBe(409);
      expect(taken.json().error).toBe("SLUG_TAKEN");

      const invalid = await app.inject({
        method: "PUT",
        url: "/share",
        headers: auth(alice.token),
        payload: { public: true, slug: "A!" },
      });
      expect(invalid.statusCode).toBe(400);

      const disabled = await app.inject({
        method: "PUT",
        url: "/share",
        headers: auth(alice.token),
        payload: { public: false },
      });
      expect(disabled.json()).toEqual({ public: false, slug: "alice-games" });
      const hidden = await app.inject({ method: "GET", url: "/public/libraries/alice-games" });
      expect(hidden.statusCode).toBe(404);
      const unknown = await app.inject({ method: "GET", url: "/public/libraries/does-not-exist" });
      expect(unknown.statusCode).toBe(404);
    });

    it("auto-generates a slug when enabling without one and requires auth", async () => {
      const { app } = ctx;
      const unauth = await app.inject({ method: "GET", url: "/share" });
      expect(unauth.statusCode).toBe(401);

      const alice = await register(app, "alice@example.com");
      const enabled = await app.inject({
        method: "PUT",
        url: "/share",
        headers: auth(alice.token),
        payload: { public: true },
      });
      expect(enabled.statusCode).toBe(200);
      expect(enabled.json().public).toBe(true);
      expect(enabled.json().slug).toMatch(/^alice-[a-f0-9]{6}$/);

      const pub = await app.inject({
        method: "GET",
        url: `/public/libraries/${enabled.json().slug}`,
      });
      expect(pub.statusCode).toBe(200);
      expect(pub.json().items).toEqual([]);
    });
  });
});
