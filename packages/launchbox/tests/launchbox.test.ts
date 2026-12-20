import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createLaunchBoxPlatformCatalog,
  createLaunchBoxProvider,
  importLaunchBoxFromXml,
} from "../src";

const FIXTURE_XML = `<?xml version="1.0" standalone="yes"?>
<LaunchBox>
  <Game>
    <Name>Call of Duty: Black Ops IIII</Name>
    <ReleaseDate>2018-10-12</ReleaseDate>
    <Overview>Battle royale shooter</Overview>
    <ReleaseType>Released</ReleaseType>
    <DatabaseID>147569</DatabaseID>
    <Platform>Microsoft Xbox One</Platform>
    <Genres>Shooter</Genres>
    <Developer>Treyarch</Developer>
    <Publisher>Activision</Publisher>
    <ESRB>M - Mature</ESRB>
  </Game>
  <Game>
    <Name>Tekken 5</Name>
    <ReleaseYear>2005</ReleaseYear>
    <Overview>Fighting game</Overview>
    <ReleaseType>Released</ReleaseType>
    <DatabaseID>3753</DatabaseID>
    <Platform>Sony Playstation 2</Platform>
    <Genres>Fighting</Genres>
  </Game>
  <Game>
    <Name>Tekken 5</Name>
    <ReleaseDate>2005</ReleaseDate>
    <ReleaseType>Released</ReleaseType>
    <DatabaseID>39987</DatabaseID>
    <Platform>Arcade</Platform>
    <Genres>Fighting</Genres>
  </Game>
  <Game>
    <Name>Gran Turismo</Name>
    <ReleaseDate>1997-12-23</ReleaseDate>
    <DatabaseID>5632</DatabaseID>
    <Platform>Sony Playstation</Platform>
    <Genres>Racing</Genres>
  </Game>
  <GameAlternateName>
    <AlternateName>Call of Duty: Black Ops 4</AlternateName>
    <DatabaseID>147569</DatabaseID>
  </GameAlternateName>
  <GameImage>
    <DatabaseID>147569</DatabaseID>
    <FileName>cover-na.jpg</FileName>
    <Type>Box - Front</Type>
    <Region>North America</Region>
    <CRC32>1</CRC32>
  </GameImage>
  <GameImage>
    <DatabaseID>147569</DatabaseID>
    <FileName>cover-eu.jpg</FileName>
    <Type>Box - Front</Type>
    <Region>Europe</Region>
    <CRC32>2</CRC32>
  </GameImage>
  <GameImage>
    <DatabaseID>3753</DatabaseID>
    <FileName>tekken-banner.png</FileName>
    <Type>Banner</Type>
    <Region>World</Region>
  </GameImage>
</LaunchBox>`;

describe("LaunchBox offline catalog", () => {
  let dir: string;
  let dbPath: string;

  beforeEach(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "vgm-launchbox-"));
    dbPath = path.join(dir, "launchbox.db");
    const stats = await importLaunchBoxFromXml(FIXTURE_XML, dbPath);
    expect(stats).toEqual({ games: 4, alternateNames: 1, covers: 2 });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("matches alternate names and prefers the platform hint", async () => {
    const provider = createLaunchBoxProvider({ dbPath });
    const results = await provider.searchGames("Call of Duty: Black Ops 4", {
      platform: "Xbox One",
      limit: 3,
    });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      source: "launchbox",
      externalId: "147569",
      name: "Call of Duty: Black Ops IIII",
      summary: "Battle royale shooter",
      coverUrl: "https://images.launchbox-app.com/cover-eu.jpg",
      releaseDate: "2018-10-12",
      developer: "Treyarch",
      publisher: "Activision",
      genres: ["Shooter"],
      platforms: ["Xbox One"],
      esrb: "M - Mature",
    });
  });

  it("ranks exact platform matches first and strips edition suffixes", async () => {
    const provider = createLaunchBoxProvider({ dbPath });

    const tekken = await provider.searchGames("Tekken 5", { platform: "PlayStation 2" });
    expect(tekken[0]?.externalId).toBe("3753");
    expect(tekken[0]?.platforms).toEqual(["PlayStation 2"]);

    const platinum = await provider.searchGames("Tekken 5 Platinum", { platform: "PS2" });
    expect(platinum[0]?.externalId).toBe("3753");

    const granTurismo = await provider.searchGames("Gran Turismo", { platform: "PlayStation" });
    expect(granTurismo[0]?.externalId).toBe("5632");
    expect(granTurismo[0]?.genres).toEqual(["Racing"]);
  });

  it("ignores non-cover image types and handles missing databases", async () => {
    const provider = createLaunchBoxProvider({ dbPath });
    const tekken = await provider.searchGames("Tekken 5", { platform: "PlayStation 2" });
    expect(tekken[0]?.coverUrl).toBeNull();

    const missing = createLaunchBoxProvider({ dbPath: path.join(dir, "missing.db") });
    expect(await missing.searchGames("Gran Turismo")).toEqual([]);
  });

  it("counts distinct LaunchBox titles per canonical platform", () => {
    const catalog = createLaunchBoxPlatformCatalog({ dbPath });
    expect(catalog.totals()).toEqual({
      "Xbox One": 1,
      "PlayStation 2": 1,
      Arcade: 1,
      PlayStation: 1,
    });

    const missing = createLaunchBoxPlatformCatalog({
      dbPath: path.join(dir, "missing.db"),
    });
    expect(missing.totals()).toEqual({});
  });

  it("finds games by partial title for the add-by-name flow", async () => {
    const provider = createLaunchBoxProvider({ dbPath });

    const prefix = await provider.searchGames("Gran Tur", { platform: "PlayStation" });
    expect(prefix[0]?.externalId).toBe("5632");
    expect(prefix[0]?.name).toBe("Gran Turismo");

    const substring = await provider.searchGames("Turismo", { limit: 3 });
    expect(substring.some((game) => game.externalId === "5632")).toBe(true);
  });
});
