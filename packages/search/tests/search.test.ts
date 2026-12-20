import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import {
  compactTitleKey,
  createSqliteSearchIndex,
  normalizeSearchTitle,
  scoreTitle,
  scoreTitlePair,
} from "../src";

function makeIndex() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const index = createSqliteSearchIndex(sqlite);
  return { sqlite, index };
}

describe("title normalization and scoring", () => {
  it("normalizes accents, punctuation, ampersands and spacing", () => {
    expect(normalizeSearchTitle("Pokémon & Co.")).toBe("pokemon and co");
    expect(compactTitleKey("Fix-It Felix, Jr [Homebrew]")).toBe("fixitfelixjrhomebrew");
    expect(compactTitleKey("The Legend of Zelda: Ocarina of Time")).toBe(
      "thelegendofzeldaocarinaoftime",
    );
  });

  it("scores typos and punctuation variants high but rejects different sequels", () => {
    expect(scoreTitle("Elden Ring", "Elden Ring")).toBe(1);
    expect(scoreTitlePair("Super Mario Bros.", "Super Mario Bros")).toMatchObject({
      kind: "exact",
      score: 1,
    });
    expect(scoreTitle("Elden Rng", "Elden Ring")).toBeGreaterThan(0.8);
    expect(scoreTitle("Forspken", "Forspoken")).toBeGreaterThan(0.8);
    expect(scoreTitle("Tekken 5 Platinum", "Tekken 5")).toBeGreaterThan(0.9);
    expect(scoreTitle("FIFA 23", "FIFA 24")).toBeLessThan(0.5);
    expect(scoreTitle("FIFA 23", "FIFA")).toBeLessThan(0.5);
    expect(scoreTitle("Doom", "Doom Eternal")).toBeLessThan(0.7);
    expect(scoreTitle("Super Mario Bros.", "Super Mario Bros. 3")).toBeLessThan(0.5);
    expect(scoreTitle("Final Fantasy VII", "Final Fantasy VIII")).toBeLessThan(0.5);
  });
});

describe("SQLite FTS5 search index", () => {
  let handle: ReturnType<typeof makeIndex> | null = null;

  afterEach(() => {
    handle?.sqlite.close();
    handle = null;
  });

  it("finds exact, alias and fuzzy matches with platform filtering", () => {
    handle = makeIndex();
    handle.index.upsertDocuments([
      {
        id: "launchbox:1",
        source: "launchbox",
        externalId: "1",
        title: "Elden Ring",
        aliases: ["Shadow of the Erdtree"],
        platform: "PlayStation 5",
        year: 2022,
      },
      {
        id: "launchbox:2",
        source: "launchbox",
        externalId: "2",
        title: "Elden Ring",
        platform: "Xbox Series X|S",
        year: 2022,
      },
      {
        id: "launchbox:3",
        source: "launchbox",
        externalId: "3",
        title: "Doom Eternal",
        platform: "PlayStation 5",
        year: 2020,
      },
    ]);

    const typo = handle.index.search("eldan ring", {
      platform: "PlayStation 5",
      sources: ["launchbox"],
    });
    expect(typo[0]?.document.id).toBe("launchbox:1");
    expect(typo[0]?.score).toBeGreaterThan(0.8);
    expect(typo.map((hit) => hit.document.externalId)).not.toContain("2");

    const alias = handle.index.search("Shadow of the Erdtree", {
      platform: "PlayStation 5",
      sources: ["launchbox"],
    });
    expect(alias[0]?.document.id).toBe("launchbox:1");
    expect(alias[0]?.matchType).toBe("alias");

    const sequel = handle.index.search("Doom", { platform: "PlayStation 5" });
    expect(sequel).toHaveLength(0);

    const wrongPlatform = handle.index.search("Elden Ring", {
      platform: "Nintendo Switch",
      sources: ["launchbox"],
    });
    expect(wrongPlatform).toHaveLength(0);
  });

  it("supports exact matches for short queries, updates, deletes and clears by source", () => {
    handle = makeIndex();
    handle.index.upsertDocuments([
      {
        id: "game:a",
        source: "game",
        externalId: "a",
        gameId: "a",
        title: "Hades",
        aliases: ["Hades II"],
      },
      {
        id: "launchbox:1",
        source: "launchbox",
        externalId: "1",
        title: "Hades",
        platform: "PC",
      },
    ]);

    expect(handle.index.search("Ha", { minScore: 0.7 })).toHaveLength(0);
    expect(handle.index.search("Ha")).toHaveLength(2);
    expect(handle.index.search("Hades", { sources: ["game"] })[0]?.document.gameId).toBe("a");
    expect(handle.index.count()).toBe(2);

    handle.index.upsertDocuments([
      {
        id: "game:a",
        source: "game",
        externalId: "a",
        gameId: "a",
        title: "Hades",
        aliases: ["Hades II", "Supergiant Hades"],
      },
    ]);
    expect(handle.index.getDocument("game:a")?.aliases).toEqual(["Hades II", "Supergiant Hades"]);
    expect(handle.index.search("Supergiant", { sources: ["game"] })[0]?.document.id).toBe("game:a");

    handle.index.clear("launchbox");
    expect(handle.index.count()).toBe(1);
    expect(handle.index.getDocument("launchbox:1")).toBeNull();

    handle.index.deleteDocuments(["game:a"]);
    expect(handle.index.count()).toBe(0);
    expect(handle.index.search("Hades")).toHaveLength(0);
  });

  it("finds platformless canonical game docs while preferring exact platform hits", () => {
    handle = makeIndex();
    handle.index.upsertDocuments([
      {
        id: "game:1",
        source: "game",
        externalId: "1",
        gameId: "1",
        title: "Super Mario Bros.",
      },
      {
        id: "launchbox:9",
        source: "launchbox",
        externalId: "9",
        title: "Super Mario Bros.",
        platform: "Nintendo Entertainment System",
      },
    ]);
    const hits = handle.index.search("super mario bros", {
      platform: "Nintendo Entertainment System",
    });
    expect(hits.map((hit) => hit.document.id)).toEqual(["launchbox:9", "game:1"]);
  });
});
