import { describe, expect, it, vi } from "vitest";
import {
  ProviderUnavailableError,
  canonicalPlatformList,
  canonicalizePlatform,
  canonicalizePlatforms,
  cleanGameTitleForSearch,
  computeGtinCheckDigit,
  createBarcodeLookupProvider,
  createBarcodeReportProvider,
  createEanSearchProvider,
  createIgdbClient,
  createPriceChartingProvider,
  createTitleScreenProvider,
  createUpcItemDbProvider,
  createVaultProvider,
  formatTitleCode,
  gtinToUpcItemDbCode,
  inferPlatformFromTitle,
  isTitleCode,
  normalizeCode,
  normalizeTitleCode,
} from "../src";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("normalizeCode", () => {
  it("normalizes EAN-13 to canonical GTIN-14", () => {
    const n = normalizeCode("5021290092723");
    expect(n).toMatchObject({
      code: "5021290092723",
      gtin: "05021290092723",
      format: "ean13",
    });
  });

  it("normalizes UPC-A to GTIN-14 with two leading zeroes", () => {
    const n = normalizeCode("045496332716");
    expect(n).toMatchObject({
      code: "045496332716",
      gtin: "00045496332716",
      format: "upca",
    });
    expect(gtinToUpcItemDbCode(n)).toBe("045496332716");
  });

  it("strips spaces and hyphens", () => {
    const n = normalizeCode(" 7 11719 63776 9 ");
    expect(n.gtin).toBe("00711719637769");
    expect(n.format).toBe("upca");
  });

  it("accepts the project's five known codes", () => {
    for (const code of [
      "5021290092723",
      "5030917245886",
      "045496332716",
      "711719637769",
      "711719723929",
    ]) {
      expect(() => normalizeCode(code)).not.toThrow();
    }
  });

  it("rejects an invalid check digit", () => {
    expect(() => normalizeCode("5021290092724")).toThrow(/control/i);
  });

  it("rejects unsupported lengths and non-digits", () => {
    expect(() => normalizeCode("12345")).toThrow(/Format/);
    expect(() => normalizeCode("50212ABC092723")).toThrow(/dígits/);
  });

  it("computes GS1 check digits", () => {
    expect(computeGtinCheckDigit("502129009272")).toBe(3);
    expect(computeGtinCheckDigit("04549633271")).toBe(6);
  });
});

describe("inferPlatformFromTitle", () => {
  it.each([
    ["Tekken 5 Platinum Ps2(sp)", "PlayStation 2"],
    ["Donkey Kong Country Tropical Freeze Wii U (sp", "Wii U"],
    ["Call of Duty Black Ops 4 Xbox One", "Xbox One"],
    ["Gran Turismo Ps1", "PlayStation"],
    ["Mario Kart 8 Nintendo Switch 2", "Nintendo Switch 2"],
    ["Some game PC DVD", "PC"],
    ["Mystery box", undefined],
  ])("infers %s -> %s", (title, expected) => {
    expect(inferPlatformFromTitle(title)).toBe(expected);
  });
});

describe("UPCitemdb provider", () => {
  const normalized = normalizeCode("045496332716");

  it("maps a hit and infers platform", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          code: "OK",
          total: 1,
          items: [{ title: "Donkey Kong Country Tropical Freeze Wii U (sp" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    ) as unknown as typeof fetch;

    const provider = createUpcItemDbProvider({ fetchImpl });
    const result = await provider.lookup(normalized);

    expect(result?.title).toBe("Donkey Kong Country Tropical Freeze Wii U (sp");
    expect(result?.platform).toBe("Wii U");
    expect(result?.source).toBe("upcitemdb");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("returns null when there are no items", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ code: "OK", total: 0, items: [] }), { status: 200 }),
    ) as unknown as typeof fetch;

    const provider = createUpcItemDbProvider({ fetchImpl });
    expect(await provider.lookup(normalized)).toBeNull();
  });

  it("throws ProviderUnavailableError on 429", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ message: "exceed burst limit", code: "TOO_MANY_REQUESTS" }), {
        status: 429,
      }),
    ) as unknown as typeof fetch;

    const provider = createUpcItemDbProvider({ fetchImpl });
    await expect(provider.lookup(normalized)).rejects.toBeInstanceOf(ProviderUnavailableError);
  });

  it("does not call fetch when disabled", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const provider = createUpcItemDbProvider({ fetchImpl, enabled: false });
    expect(await provider.lookup(normalized)).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("EAN barcode providers", () => {
  const normalized = normalizeCode("5030917245886");

  it("Barcode Report maps game media fields and skips without key", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        found: true,
        product: { title: "Call of Duty: Black Ops 4", brand: "Activision", description: "FPS" },
        media: { kind: "game", title: "Call of Duty: Black Ops 4", platform: "Xbox One", region: "PAL" },
      }),
    ) as unknown as typeof fetch;

    const provider = createBarcodeReportProvider({ apiKey: "test-key", fetchImpl });
    const result = await provider.lookup(normalized);

    expect(result).toMatchObject({
      title: "Call of Duty: Black Ops 4",
      gameName: "Call of Duty: Black Ops 4",
      platform: "Xbox One",
      region: "PAL",
      brand: "Activision",
      source: "barcodereport",
      confidence: 78,
    });
    const call = (fetchImpl as unknown as { mock: { calls: Array<[string, RequestInit]> } }).mock
      .calls[0]!;
    expect(call[0]).toBe("https://barcodereport.com/api/v2/products/5030917245886");
    expect((call[1].headers as Record<string, string>)["X-API-Key"]).toBe("test-key");

    const disabled = createBarcodeReportProvider({ fetchImpl });
    expect(await disabled.lookup(normalized)).toBeNull();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("Vault maps a game-specific record", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        barcode: "5030917245886",
        name: "Call of Duty: Black Ops 4",
        region: "PAL",
        games: [{ source: "playstation", id: "PPSA-00001", name: "Call of Duty: Black Ops 4" }],
      }),
    ) as unknown as typeof fetch;

    const provider = createVaultProvider({ apiKey: "vault-key", fetchImpl });
    const result = await provider.lookup(normalized);

    expect(result).toMatchObject({
      title: "Call of Duty: Black Ops 4",
      gameName: "Call of Duty: Black Ops 4",
      platform: "PlayStation",
      region: "PAL",
      source: "vault",
    });
    const call = (fetchImpl as unknown as { mock: { calls: Array<[string, RequestInit]> } }).mock
      .calls[0]!;
    expect(call[0]).toBe("https://vault.games.directory/api/v1/barcodes/5030917245886");
    expect((call[1].headers as Record<string, string>).Authorization).toBe("Bearer vault-key");
  });

  it("EAN-Search parses a JSON array and handles misses/limits", async () => {
    const hitFetch = vi.fn(async () =>
      jsonResponse([{ ean: "5030917245886", name: "Tekken 5 Platinum Ps2(sp)" }]),
    ) as unknown as typeof fetch;
    const hit = await createEanSearchProvider({ token: "tok", fetchImpl: hitFetch }).lookup(
      normalized,
    );
    expect(hit).toMatchObject({
      title: "Tekken 5 Platinum Ps2(sp)",
      platform: "PlayStation 2",
      source: "ean-search",
    });
    const url = (hitFetch as unknown as { mock: { calls: Array<[string]> } }).mock.calls[0]![0];
    expect(url).toContain("op=barcode-lookup");
    expect(url).toContain("format=json");
    expect(url).toContain("ean=5030917245886");

    const emptyFetch = vi.fn(async () => jsonResponse([])) as unknown as typeof fetch;
    expect(
      await createEanSearchProvider({ token: "tok", fetchImpl: emptyFetch }).lookup(normalized),
    ).toBeNull();

    const limitedFetch = vi.fn(async () => jsonResponse({ error: "limit" }, 402)) as unknown as typeof fetch;
    await expect(
      createEanSearchProvider({ token: "tok", fetchImpl: limitedFetch }).lookup(normalized),
    ).rejects.toBeInstanceOf(ProviderUnavailableError);
  });

  it("Barcode Lookup v3 parses products and treats empty products as not found", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        products: [
          { title: "Forspoken PS5", brand: "Square Enix", description: "RPG" },
        ],
      }),
    ) as unknown as typeof fetch;
    const result = await createBarcodeLookupProvider({ apiKey: "bl-key", fetchImpl }).lookup(
      normalizeCode("5021290092723"),
    );
    expect(result).toMatchObject({
      title: "Forspoken PS5",
      platform: "PlayStation 5",
      brand: "Square Enix",
      source: "barcodelookup",
    });
    const url = (fetchImpl as unknown as { mock: { calls: Array<[string]> } }).mock.calls[0]![0];
    expect(url).toContain("barcode=5021290092723");
    expect(url).toContain("key=bl-key");

    const emptyFetch = vi.fn(async () => jsonResponse({ products: [] })) as unknown as typeof fetch;
    expect(
      await createBarcodeLookupProvider({ apiKey: "bl-key", fetchImpl: emptyFetch }).lookup(
        normalized,
      ),
    ).toBeNull();
  });
});

describe("platform canonicalization", () => {
  it("maps LaunchBox/IGDB/manual aliases to one canonical label", () => {
    expect(canonicalizePlatform("Sony Playstation 5")).toBe("PlayStation 5");
    expect(canonicalizePlatform("Sony Playstation 2")).toBe("PlayStation 2");
    expect(canonicalizePlatform("Sony PSP Minis")).toBe("PSP");
    expect(canonicalizePlatform("Microsoft Xbox Series X/S")).toBe("Xbox Series X|S");
    expect(canonicalizePlatform("Xbox Series X|S")).toBe("Xbox Series X|S");
    expect(canonicalizePlatform("Nintendo Wii U")).toBe("Wii U");
    expect(canonicalizePlatform("PC (Microsoft Windows)")).toBe("PC");
    expect(canonicalizePlatform("Windows 3.X")).toBe("PC");
    expect(canonicalizePlatform("Apple Mac OS")).toBe("macOS");
    expect(canonicalizePlatform("Apple iOS")).toBe("iOS");
    expect(canonicalizePlatform("Web Browser")).toBe("Web");
    expect(canonicalizePlatform("Nintendo Famicom Disk System")).toBe("Famicom Disk System");
    expect(canonicalizePlatform("SNK Neo Geo AES")).toBe("Neo Geo AES");
    expect(canonicalizePlatform("NEC TurboGrafx-16")).toBe("TurboGrafx-16");
    expect(canonicalizePlatform("3DO Interactive Multiplayer")).toBe("3DO");
    expect(canonicalizePlatform("Philips CD-i")).toBe("CD-i");
    expect(canonicalizePlatform("Atari 800")).toBe("Atari 8-bit");
    expect(canonicalizePlatform("Microsoft MSX2")).toBe("MSX2");
    expect(canonicalizePlatform("Unknown")).toBe("Other");
    expect(canonicalizePlatform("  ")).toBeNull();
  });

  it("deduplicates canonicalized platform lists and exposes the canonical list", () => {
    expect(
      canonicalizePlatforms(["Sony Playstation 5", "PS5", "PlayStation 5", "PC", null]),
    ).toEqual(["PlayStation 5", "PC"]);
    expect(canonicalPlatformList()).toContain("PlayStation 5");
    expect(canonicalPlatformList()).toContain("Xbox Series X|S");
  });
});

describe("IGDB metadata provider", () => {
  it("cleans titles before searching", () => {
    expect(cleanGameTitleForSearch("Donkey Kong Country Tropical Freeze Wii U (sp")).toBe(
      "Donkey Kong Country Tropical Freeze",
    );
    expect(cleanGameTitleForSearch("Tekken 5 Platinum Ps2(sp)")).toBe("Tekken 5 Platinum");
    expect(cleanGameTitleForSearch("Call of Duty: Black Ops 4 (Xbox One)")).toBe(
      "Call of Duty: Black Ops 4",
    );
    expect(cleanGameTitleForSearch("PC Building Simulator")).toBe("PC Building Simulator");
  });

  it("authenticates with Twitch, caches the token and maps games", async () => {
    const fetchImpl = vi.fn(async (input: string) => {
      if (input.includes("id.twitch.tv/oauth2/token")) {
        return jsonResponse({ access_token: "tok-1", expires_in: 3600 });
      }
      if (input.endsWith("/v4/games")) {
        return jsonResponse([
          {
            id: 1234,
            name: "Call of Duty: Black Ops 4",
            summary: "Battle royale shooter",
            cover: { image_id: "coabc" },
            first_release_date: 1539302400,
            genres: [{ name: "Shooter" }],
            platforms: [{ name: "Xbox One" }],
            involved_companies: [
              { developer: true, company: { name: "Treyarch" } },
              { publisher: true, company: { name: "Activision" } },
            ],
          },
        ]);
      }
      return jsonResponse({}, 404);
    }) as unknown as typeof fetch;

    const igdb = createIgdbClient({ clientId: "cid", clientSecret: "secret", fetchImpl });
    const results = await igdb.searchGames("Call of Duty: Black Ops 4 (Xbox One)", { limit: 3 });

    expect(results[0]).toEqual({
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
    });

    const calls = (
      fetchImpl as unknown as { mock: { calls: Array<[string, RequestInit]> } }
    ).mock.calls;
    const gamesCall = calls.find(([url]) => url.endsWith("/v4/games"))!;
    expect(String(gamesCall[1].body)).toContain('search "Call of Duty: Black Ops 4";');
    expect((gamesCall[1].headers as Record<string, string>)["Client-ID"]).toBe("cid");

    await igdb.searchGames("Tekken 5", { limit: 1 });
    expect(calls).toHaveLength(3); // one token + two games queries
  });

  it("surfaces IGDB rate limits as ProviderUnavailableError", async () => {
    const fetchImpl = vi.fn(async (input: string) => {
      if (input.includes("id.twitch.tv/oauth2/token")) {
        return jsonResponse({ access_token: "tok-1", expires_in: 3600 });
      }
      return jsonResponse({ message: "Too many requests" }, 429);
    }) as unknown as typeof fetch;

    const igdb = createIgdbClient({ clientId: "cid", clientSecret: "secret", fetchImpl });
    await expect(igdb.searchGames("Tekken 5")).rejects.toBeInstanceOf(ProviderUnavailableError);
  });
});

describe("Title codes and Title Screen provider", () => {
  it("normalizes, formats and detects publisher/disc serials", () => {
    expect(normalizeTitleCode("SLES-53044")).toBe("SLES53044");
    expect(normalizeTitleCode(" sles_530.44 ")).toBe("SLES53044");
    expect(normalizeTitleCode("SLES-53044/P")).toBe("SLES53044");
    expect(formatTitleCode("SLES53044")).toBe("SLES-53044");
    expect(isTitleCode("SLUS-20872")).toBe(true);
    expect(normalizeTitleCode("5021290092723")).toBeNull();
    expect(normalizeTitleCode("Forspoken")).toBeNull();
  });

  it("resolves Juiced SLES-53044 and maps platform/region/year", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        matches: [
          {
            basis: "serial",
            dump: {
              id: 59964,
              name: "Juiced (Europe, Australia) (En,Fr,De,Es)",
              platform: "ps2",
              region: "Europe",
            },
            releases: [
              {
                id: "rftcj233",
                platform: "ps2",
                region: "EU",
                title: "Juiced",
                year: "2005",
              },
            ],
            work: { id: "wgdeqq83", title: "Juiced" },
          },
        ],
      }),
    ) as unknown as typeof fetch;

    const provider = createTitleScreenProvider({ fetchImpl });
    const result = await provider.lookup("SLES53044");

    expect(result).toMatchObject({
      code: "SLES53044",
      displayCode: "SLES-53044",
      title: "Juiced",
      platform: "PlayStation 2",
      region: "PAL EU",
      releaseYear: 2005,
      source: "titlescreen",
    });
    const url = (fetchImpl as unknown as { mock: { calls: Array<[string]> } }).mock.calls[0]![0];
    expect(url).toContain("/api/v1/lookup?serial=SLES53044");
  });

  it("returns null when unknown and throws when rate-limited", async () => {
    const emptyFetch = vi.fn(async () => jsonResponse({ matches: [] })) as unknown as typeof fetch;
    expect(await createTitleScreenProvider({ fetchImpl: emptyFetch }).lookup("SLES00000")).toBeNull();

    const limitedFetch = vi.fn(async () => jsonResponse({}, 429)) as unknown as typeof fetch;
    await expect(
      createTitleScreenProvider({ fetchImpl: limitedFetch }).lookup("SLES53044"),
    ).rejects.toBeInstanceOf(ProviderUnavailableError);
  });
});


describe("PriceCharting price provider", () => {
  it("finds a matching game on the requested platform and prefers the region variant", async () => {
    const fetchImpl = vi.fn(async (input: string) => {
      if (input.includes("/api/products?")) {
        expect(decodeURIComponent(input.replace(/\+/g, " "))).toContain("q=Forspoken PlayStation 5");
        return jsonResponse({
          status: "success",
          products: [
            { id: "111", "product-name": "Forspoken", "console-name": "Playstation 5" },
            { id: "222", "product-name": "Forspoken", "console-name": "PAL Playstation 5" },
            { id: "333", "product-name": "Forspoken", "console-name": "Playstation 4" },
          ],
        });
      }
      if (input.includes("/api/product?")) {
        expect(input).toContain("id=222");
        return jsonResponse({
          status: "success",
          id: "222",
          "product-name": "Forspoken",
          "console-name": "PAL Playstation 5",
          "loose-price": 1200,
          "cib-price": 2500,
          "new-price": 5000,
        });
      }
      return jsonResponse({}, 404);
    }) as unknown as typeof fetch;

    const provider = createPriceChartingProvider({
      token: "token-1",
      fetchImpl,
      minIntervalMs: 0,
    });
    const quote = await provider.lookup({
      title: "Forspoken",
      platform: "PlayStation 5",
      region: "PAL ES",
    });

    expect(quote).toMatchObject({
      source: "pricecharting",
      productId: "222",
      productName: "Forspoken",
      consoleName: "PAL Playstation 5",
      loosePriceCents: 1200,
      cibPriceCents: 2500,
      newPriceCents: 5000,
      currency: "USD",
    });
  });

  it("uses the UPC endpoint first for an exact product match", async () => {
    const fetchImpl = vi.fn(async (input: string) => {
      expect(input).toContain("/api/product?");
      expect(input).toContain("upc=5021290092723");
      return jsonResponse({
        status: "success",
        id: "4654019",
        "product-name": "Forspoken",
        "console-name": "Playstation 5",
        "loose-price": 1500,
        "cib-price": 2800,
        "new-price": 4500,
      });
    }) as unknown as typeof fetch;

    const provider = createPriceChartingProvider({
      token: "token-1",
      fetchImpl,
      minIntervalMs: 0,
    });
    const quote = await provider.lookup({
      title: "Forspoken",
      platform: "PlayStation 5",
      upc: "5021290092723",
    });

    expect(quote?.cibPriceCents).toBe(2800);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("returns null for no token, no match or price-less responses and surfaces HTTP errors", async () => {
    const noFetch = vi.fn(async () => jsonResponse({})) as unknown as typeof fetch;
    const disabled = createPriceChartingProvider({ fetchImpl: noFetch, minIntervalMs: 0 });
    expect(await disabled.lookup({ title: "X", platform: "PC" })).toBeNull();
    expect(noFetch).not.toHaveBeenCalled();

    const emptyFetch = vi.fn(async (input: string) => {
      if (input.includes("/api/products?")) {
        return jsonResponse({ status: "success", products: [] });
      }
      return jsonResponse({}, 404);
    }) as unknown as typeof fetch;
    const empty = createPriceChartingProvider({
      token: "t",
      fetchImpl: emptyFetch,
      minIntervalMs: 0,
    });
    expect(await empty.lookup({ title: "Nope", platform: "PC" })).toBeNull();

    const priceLessFetch = vi.fn(async (input: string) =>
      input.includes("/api/products?")
        ? jsonResponse({
            status: "success",
            products: [{ id: "1", "product-name": "Game", "console-name": "Playstation 5" }],
          })
        : jsonResponse({
            status: "success",
            id: "1",
            "product-name": "Game",
            "console-name": "Playstation 5",
          }),
    ) as unknown as typeof fetch;
    const priceLess = createPriceChartingProvider({
      token: "t",
      fetchImpl: priceLessFetch,
      minIntervalMs: 0,
    });
    expect(await priceLess.lookup({ title: "Game", platform: "PlayStation 5" })).toBeNull();

    const limitedFetch = vi.fn(async () => jsonResponse({}, 429)) as unknown as typeof fetch;
    const limited = createPriceChartingProvider({
      token: "t",
      fetchImpl: limitedFetch,
      minIntervalMs: 0,
    });
    await expect(
      limited.lookup({ title: "Game", platform: "PlayStation 5" }),
    ).rejects.toBeInstanceOf(ProviderUnavailableError);
  });
});
