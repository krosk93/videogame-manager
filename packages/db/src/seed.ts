import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Db } from "./client";
import { games, products } from "./schema";

interface SeedEntry {
  gtin: string;
  code: string;
  codeFormat: "ean13" | "upca";
  title: string;
  gameName: string;
  platform: string;
  region?: string;
  edition?: string;
  developer?: string;
  publisher?: string;
  source: string;
  confidence: number;
  verified?: boolean;
  note: string;
}

/**
 * Curated catalog captured during the initial barcode spike.
 * These rows are global (shared by all users), so lookups for them never
 * leave the local database.
 */
const SEED: SeedEntry[] = [
  {
    gtin: "05021290092723",
    code: "5021290092723",
    codeFormat: "ean13",
    title: "Forspoken",
    gameName: "Forspoken",
    platform: "PlayStation 5",
    region: "PAL ES",
    developer: "Luminous Productions",
    publisher: "Square Enix",
    source: "seed:retailers",
    confidence: 95,
    note: "Confirmed on Spanish retailers. UPCitemdb had no record.",
  },
  {
    gtin: "05030917245886",
    code: "5030917245886",
    codeFormat: "ean13",
    title: "Call of Duty: Black Ops 4",
    gameName: "Call of Duty: Black Ops 4",
    platform: "Xbox One",
    region: "PAL UK",
    edition: "Standard",
    developer: "Treyarch",
    publisher: "Activision",
    source: "user-verified",
    confidence: 100,
    verified: true,
    note: "Identified by the project owner. Prefix 5030917 belongs to Activision Blizzard UK.",
  },
  {
    gtin: "00045496332716",
    code: "045496332716",
    codeFormat: "upca",
    title: "Donkey Kong Country: Tropical Freeze",
    gameName: "Donkey Kong Country: Tropical Freeze",
    platform: "Wii U",
    region: "US",
    developer: "Retro Studios",
    publisher: "Nintendo",
    source: "upcitemdb",
    confidence: 75,
    note: "Title from UPCitemdb, normalized to the canonical game name.",
  },
  {
    gtin: "00711719637769",
    code: "711719637769",
    codeFormat: "upca",
    title: "Tekken 5 (Platinum)",
    gameName: "Tekken 5",
    platform: "PlayStation 2",
    region: "PAL ES",
    edition: "Platinum",
    publisher: "Namco",
    source: "upcitemdb+retroloco",
    confidence: 90,
    note: "UPCitemdb and RetroLoco agree on title and platform.",
  },
  {
    gtin: "00711719723929",
    code: "711719723929",
    codeFormat: "upca",
    title: "Gran Turismo",
    gameName: "Gran Turismo",
    platform: "PlayStation",
    region: "PAL ES",
    developer: "Polyphony Digital",
    publisher: "Sony Computer Entertainment",
    source: "goupc+sumthings",
    confidence: 90,
    note: "Go-UPC and Sumthings agree. UPCitemdb had a bad record (Shrek Treasure Hunt).",
  },
];

export function seedCatalog(db: Db): void {
  const now = new Date().toISOString();

  for (const entry of SEED) {
    const existingProduct = db.select().from(products).where(eq(products.gtin, entry.gtin)).get();
    if (existingProduct) continue;

    let game = db.select().from(games).where(eq(games.name, entry.gameName)).get();
    if (!game) {
      const id = randomUUID();
      db.insert(games)
        .values({
          id,
          name: entry.gameName,
          summary: null,
          coverUrl: null,
          igdbId: null,
          launchboxId: null,
          metadataSource: null,
          developer: entry.developer ?? null,
          publisher: entry.publisher ?? null,
          genres: null,
          releaseDate: null,
          esrb: null,
          enrichmentAttemptedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      game = db.select().from(games).where(eq(games.id, id)).get()!;
    }

    db.insert(products)
      .values({
        id: randomUUID(),
        gtin: entry.gtin,
        code: entry.code,
        codeFormat: entry.codeFormat,
        title: entry.title,
        platform: entry.platform,
        region: entry.region ?? null,
        edition: entry.edition ?? null,
        gameId: game.id,
        source: entry.source,
        confidence: entry.confidence,
        raw: JSON.stringify({ seeded: true, note: entry.note }),
        verified: entry.verified ?? false,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }
}
