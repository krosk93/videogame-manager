import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, seedCatalog, type Db } from "@vgm/db";
import { LAUNCHBOX_SCHEMA_SQL } from "@vgm/launchbox";
import { createSearchService } from "../src/search";
import { buildApp } from "../src/app";

interface LaunchBoxFixture {
  id: number;
  name: string;
  platform: string;
  platformNorm: string;
  aliases?: string[];
}

function makeLaunchBoxDb(fixture: LaunchBoxFixture[]): { dir: string; dbPath: string } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "vgm-search-lb-"));
  const dbPath = path.join(dir, "launchbox.db");
  const db = new Database(dbPath);
  db.exec(LAUNCHBOX_SCHEMA_SQL);
  const insertGame = db.prepare(
    `INSERT INTO games (
       id, name, name_norm, platform, platform_norm, release_date, release_year,
       overview, developer, publisher, genres, esrb, max_players,
       community_rating, cooperative, release_type
     ) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 0, 'Released')`,
  );
  const insertAlias = db.prepare(
    "INSERT INTO alternate_names (game_id, name, name_norm, region) VALUES (?, ?, ?, NULL)",
  );
  for (const game of fixture) {
    insertGame.run(
      game.id,
      game.name,
      game.name.toLowerCase(),
      game.platform,
      game.platformNorm,
      game.platformNorm.includes("5") ? 2022 : 2020,
    );
    for (const alias of game.aliases ?? []) {
      insertAlias.run(game.id, alias, alias.toLowerCase());
    }
  }
  db.close();
  return { dir, dbPath };
}

function setup() {
  const { db, sqlite } = openDatabase(":memory:");
  seedCatalog(db);
  return { db, sqlite };
}

describe("search service", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  it("indexes LaunchBox and canonical games and resolves fuzzy titles with platform constraints", () => {
    const { db, sqlite } = setup();
    cleanups.push(() => sqlite.close());
    const lb = makeLaunchBoxDb([
      { id: 1, name: "Elden Ring", platform: "Sony Playstation 5", platformNorm: "sony playstation 5" },
      { id: 2, name: "Elden Ring", platform: "Microsoft Xbox Series X/S", platformNorm: "microsoft xbox series x s" },
      { id: 3, name: "Doom Eternal", platform: "Sony Playstation 5", platformNorm: "sony playstation 5" },
      { id: 4, name: "The Legend of Zelda: Ocarina of Time", platform: "Nintendo 64", platformNorm: "nintendo 64", aliases: ["Zelda Ocarina of Time"] },
    ]);
    cleanups.push(() => rmSync(lb.dir, { recursive: true, force: true }));

    const search = createSearchService({ db, sqlite, launchboxDbPath: lb.dbPath });
    search.syncLaunchBoxIfNeeded();
    expect(search.stats().bySource.launchbox).toBe(4);

    const ps5 = search.resolveTitle("eldan ring", "PlayStation 5");
    expect(ps5).toMatchObject({
      status: "fuzzy",
      resolvedSource: "launchbox",
      resolvedExternalId: "1",
    });
    expect(ps5?.score).toBeGreaterThan(0.8);

    const xbox = search.resolveTitle("Elden Ring", "Xbox Series X|S");
    expect(xbox?.resolvedExternalId).toBe("2");

    // Sequels and wrong platforms must not match.
    expect(search.resolveTitle("Doom", "PlayStation 5")).toBeNull();
    expect(search.resolveTitle("Elden Ring", "Nintendo Switch 2")).toBeNull();

    // Alternate names work, including without punctuation.
    expect(search.resolveTitle("Zelda Ocarina of Time", "Nintendo 64")?.matchType).toBe("alias");
    expect(search.resolveTitle("The Legend of Zelda Ocarina of Time", "Nintendo 64")?.status).toBe(
      "exact",
    );
  });

  it("persists manual aliases and keeps them after a LaunchBox index refresh", () => {
    const { db, sqlite } = setup();
    cleanups.push(() => sqlite.close());
    const lb = makeLaunchBoxDb([
      { id: 1, name: "Elden Ring", platform: "Sony Playstation 5", platformNorm: "sony playstation 5" },
    ]);
    cleanups.push(() => rmSync(lb.dir, { recursive: true, force: true }));

    const search = createSearchService({ db, sqlite, launchboxDbPath: lb.dbPath });
    search.syncLaunchBoxIfNeeded();
    const updated = search.addAlias({
      alias: "Elden Ring: Edició Col·leccionista",
      platform: "PlayStation 5",
      documentId: "launchbox:1",
    });
    expect(updated?.aliases).toContain("Elden Ring: Edició Col·leccionista");
    expect(search.resolveTitle("Elden Ring Edicio Colleccionista", "PlayStation 5")?.matchType).toBe(
      "alias",
    );

    // Simulate a LaunchBox file change and rebuild; the manual alias must survive.
    sqlite.prepare("DELETE FROM app_settings WHERE key = 'search_launchbox_signature'").run();
    search.syncLaunchBoxIfNeeded();
    expect(search.getDocument("launchbox:1")?.aliases).toContain(
      "Elden Ring: Edició Col·leccionista",
    );
  });

  it("serves fuzzy LaunchBox results through GET /search and falls back to local games", async () => {
    const { db, sqlite } = setup();
    cleanups.push(() => sqlite.close());
    const lb = makeLaunchBoxDb([
      { id: 1, name: "Elden Ring", platform: "Sony Playstation 5", platformNorm: "sony playstation 5" },
      { id: 2, name: "Elden Ring", platform: "Microsoft Xbox Series X/S", platformNorm: "microsoft xbox series x s" },
    ]);
    cleanups.push(() => rmSync(lb.dir, { recursive: true, force: true }));

    const app = buildApp({
      db,
      sqlite,
      providers: [],
      launchboxDbPath: lb.dbPath,
    });
    try {
      await app.ready();
      const reg = await app.inject({
        method: "POST",
        url: "/auth/register",
        payload: { email: "searcher@example.com", password: "password123" },
      });
      const cookie = String(reg.headers["set-cookie"]).split(";")[0]!;

      const fuzzy = await app.inject({
        method: "GET",
        url: "/search?q=eldan%20ring&platform=PlayStation%205",
        headers: { cookie },
      });
      expect(fuzzy.statusCode).toBe(200);
      expect(fuzzy.json()).toMatchObject({
        source: "launchbox",
        results: [
          {
            source: "launchbox",
            externalId: "1",
            name: "Elden Ring",
            platforms: ["PlayStation 5"],
          },
        ],
      });

      const wrongPlatform = await app.inject({
        method: "GET",
        url: "/search?q=eldan%20ring&platform=Nintendo%20Switch",
        headers: { cookie },
      });
      expect(wrongPlatform.json()).toEqual({ results: [], source: null });

      // Canonical local games are the final fallback when no provider matches.
      const manual = await app.inject({
        method: "POST",
        url: "/library/items/manual",
        headers: { cookie },
        payload: { title: "Local Oddity", platform: "PlayStation 5", ownership: "physical" },
      });
      expect(manual.statusCode).toBe(201);
      const local = await app.inject({
        method: "GET",
        url: "/search?q=Local%20Oddity&platform=PlayStation%205",
        headers: { cookie },
      });
      expect(local.statusCode).toBe(200);
      expect(local.json()).toMatchObject({
        source: "game",
        results: [{ source: "game", name: "Local Oddity" }],
      });
    } finally {
      await app.close();
    }
  });

  it("indexes canonical games and product titles as aliases", () => {
    const { db, sqlite } = setup();
    cleanups.push(() => sqlite.close());
    const search = createSearchService({ db, sqlite });
    search.refreshGames();

    const byProductTitle = search.resolveTitle("Tekken 5 Platinum", "PlayStation 2");
    expect(byProductTitle).toMatchObject({
      status: "alias",
      resolvedSource: "game",
    });
    expect(byProductTitle?.resolvedGameId).toBeTypeOf("string");

    const accentInsensitive = search.resolveTitle("Donkey Kong Country Tropical Freeze", "Wii U");
    expect(accentInsensitive?.resolvedGameId).toBeTypeOf("string");
  });
});
