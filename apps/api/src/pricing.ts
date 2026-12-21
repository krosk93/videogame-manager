import { randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import {
  games,
  libraryItems,
  priceEntries,
  priceImports,
  type Db,
  type PriceEntryRow,
  type PriceImportRow,
} from "@vgm/db";
import { canonicalizePlatform } from "@vgm/providers";
import type { PriceMatchStatus, ResolvedTitleMatch, SearchService } from "./search";

export interface PricingServiceOptions {
  db: Db;
  search: SearchService;
  now?: () => Date;
}

export interface ValuationSummary {
  configured: boolean;
  source: string | null;
  currency: string;
  totalCents: number;
  totalPhysicalItems: number;
  valuedItems: number;
  unvaluedItems: number;
  updatedAt: string | null;
}

export interface PriceCsvErrorDetail {
  line: number;
  message: string;
}

export interface ParsedPriceRow {
  title: string;
  titleKey: string;
  consoleSlug: string;
  platform: string;
  looseCents: number | null;
  completeCents: number | null;
  newCents: number | null;
  priceDate: string | null;
}

export interface ParsedPriceCsv {
  rows: ParsedPriceRow[];
  errors: PriceCsvErrorDetail[];
  totalRows: number;
}

export interface PriceImportResult {
  importedRows: number;
  skippedRows: number;
  totalRows: number;
  matchedRows: number;
  reviewRows: number;
  errors: PriceCsvErrorDetail[];
  summary: PriceSummary;
}

export interface PriceMatchDto {
  id: string;
  title: string;
  platform: string;
  priceDate: string | null;
  looseCents: number | null;
  completeCents: number | null;
  newCents: number | null;
  matchStatus: PriceMatchStatus;
  matchScore: number | null;
  matchedTitle: string | null;
  matchedPlatform: string | null;
  resolvedSource: string | null;
  resolvedExternalId: string | null;
  resolvedGameId: string | null;
  resolutionUpdatedAt: string | null;
}

export interface PriceMatchList {
  items: PriceMatchDto[];
  counts: Record<PriceMatchStatus, number>;
}

export type SetPriceMatchOutcome =
  | { ok: true; entry: PriceMatchDto }
  | { ok: false; error: "PRICE_ENTRY_NOT_FOUND" | "SEARCH_DOCUMENT_NOT_FOUND" };

export interface PriceSummary {
  count: number;
  platforms: string[];
  latestPriceDate: string | null;
  lastImport: {
    filename: string;
    totalRows: number;
    importedRows: number;
    skippedRows: number;
    createdAt: string;
  } | null;
}

export class PriceCsvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PriceCsvError";
  }
}

const CSV_HEADER = "game,console,loose_val,complete_val,new_val,date(D/M/Y)";
const USD_CURRENCY = "USD";

const CONSOLE_PLATFORM_OVERRIDES: Record<string, string> = {
  "super-nintendo": "Super Nintendo Entertainment System",
  nes: "Nintendo Entertainment System",
  "nintendo-64": "Nintendo 64",
};

function normalizeText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function positivePrice(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/** Compact accent-free title key used to match CSV rows with library games. */
export function normalizePriceTitle(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

/** Maps PriceCharting-style console slugs (super-nintendo, nes…) to canonical platforms. */
export function mapConsoleToPlatform(raw: string): string {
  const slug = raw.trim().toLowerCase();
  const override = CONSOLE_PLATFORM_OVERRIDES[slug];
  if (override) return override;
  const spaced = slug.replace(/[_/-]+/g, " ").replace(/\s+/g, " ").trim();
  return canonicalizePlatform(spaced) ?? raw.trim();
}

export function parsePriceCents(
  raw: string,
): { ok: true; cents: number | null } | { ok: false } {
  const trimmed = raw.trim();
  if (!trimmed || /^n\/?a$/i.test(trimmed) || trimmed === "-") {
    return { ok: true, cents: null };
  }
  const cleaned = trimmed.replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return { ok: false };
  const cents = Math.round(Number(cleaned) * 100);
  if (!Number.isFinite(cents) || cents < 0) return { ok: false };
  return { ok: true, cents };
}

export function parsePriceDate(
  raw: string,
): { ok: true; date: string | null } | { ok: false } {
  const trimmed = raw.trim();
  if (!trimmed || /^n\/?a$/i.test(trimmed)) return { ok: true, date: null };

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    return validDate(year, month, day);
  }

  const dmyMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (!dmyMatch) return { ok: false };
  return validDate(Number(dmyMatch[3]), Number(dmyMatch[2]), Number(dmyMatch[1]));
}

function validDate(
  year: number,
  month: number,
  day: number,
): { ok: true; date: string } | { ok: false } {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return { ok: false };
  }
  return {
    ok: true,
    date: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
  };
}

/** Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, CRLF/LF, UTF-8 BOM). */
function parseCsvRecords(text: string): string[][] {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const char = input[i]!;
    if (inQuotes) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      record.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[i + 1] === "\n") i++;
      record.push(field);
      records.push(record);
      record = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (field.length > 0 || record.length > 0) {
    record.push(field);
    records.push(record);
  }

  return records.filter((cells) => cells.some((cell) => cell.trim().length > 0));
}

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "_");
}

function findColumn(header: string[], aliases: readonly string[]): number {
  return header.findIndex((column) => aliases.includes(column));
}

export function parsePriceCsv(csv: string): ParsedPriceCsv {
  const records = parseCsvRecords(csv);
  if (records.length === 0) throw new PriceCsvError("El fitxer CSV és buit");

  const header = records[0]!.map(normalizeHeader);
  const gameIndex = findColumn(header, ["game", "title", "product_name", "product-name"]);
  const consoleIndex = findColumn(header, ["console", "console_name", "console-name", "platform"]);
  const looseIndex = findColumn(header, ["loose_val", "loose", "loose_price", "loose-price"]);
  const completeIndex = findColumn(header, [
    "complete_val",
    "complete",
    "complete_price",
    "cib_val",
    "cib",
    "cib_price",
    "cib-price",
  ]);
  const newIndex = findColumn(header, ["new_val", "new", "new_price", "new-price"]);
  const dateIndex = findColumn(header, ["date(d/m/y)", "date", "date_dmy", "price_date"]);

  if (
    gameIndex < 0 ||
    consoleIndex < 0 ||
    looseIndex < 0 ||
    completeIndex < 0 ||
    newIndex < 0 ||
    dateIndex < 0
  ) {
    throw new PriceCsvError(
      `La capçalera no és vàlida. Format esperat: ${CSV_HEADER}`,
    );
  }

  const rows: ParsedPriceRow[] = [];
  const errors: PriceCsvErrorDetail[] = [];
  let totalRows = 0;

  for (let index = 1; index < records.length; index++) {
    const record = records[index]!;
    if (record.every((cell) => cell.trim().length === 0)) continue;
    totalRows++;
    const line = index + 1;

    const title = (record[gameIndex] ?? "").trim();
    const consoleSlug = (record[consoleIndex] ?? "").trim();
    if (!title || !consoleSlug) {
      errors.push({ line, message: "Falten el títol o la consola" });
      continue;
    }

    const loose = parsePriceCents(record[looseIndex] ?? "");
    const complete = parsePriceCents(record[completeIndex] ?? "");
    const fresh = parsePriceCents(record[newIndex] ?? "");
    if (!loose.ok || !complete.ok || !fresh.ok) {
      errors.push({ line, message: "Preu no vàlid (ha de ser un número o N/A)" });
      continue;
    }

    const date = parsePriceDate(record[dateIndex] ?? "");
    if (!date.ok) {
      errors.push({ line, message: "Data no vàlida (format D/M/Y)" });
      continue;
    }

    // Rows with all three price tiers missing carry no valuation data.
    if (loose.cents === null && complete.cents === null && fresh.cents === null) {
      continue;
    }

    rows.push({
      title,
      titleKey: normalizePriceTitle(title),
      consoleSlug,
      platform: mapConsoleToPlatform(consoleSlug),
      looseCents: loose.cents,
      completeCents: complete.cents,
      newCents: fresh.cents,
      priceDate: date.date,
    });
  }

  return { rows, errors, totalRows };
}

/**
 * Maps a library condition label to the matching CSV price tier.
 * Missing/unknown conditions default to complete-in-box, falling back to loose, then new.
 */
export function estimatePriceValueCents(
  entry: Pick<PriceEntryRow, "looseCents" | "completeCents" | "newCents">,
  condition: string | null | undefined,
): number | null {
  const loose = positivePrice(entry.looseCents);
  const complete = positivePrice(entry.completeCents);
  const fresh = positivePrice(entry.newCents);
  const conditionKey = condition ? normalizeText(condition) : "";

  if (conditionKey === "nou" || conditionKey === "new" || conditionKey === "sealed") {
    return fresh ?? complete ?? loose;
  }
  if (conditionKey === "acceptable") {
    return loose ?? complete ?? fresh;
  }
  return complete ?? loose ?? fresh;
}

type PriceEntryIndex = Map<string, PriceEntryRow[]>;

function buildPriceIndex(entries: PriceEntryRow[]): PriceEntryIndex {
  const index: PriceEntryIndex = new Map();
  for (const entry of entries) {
    const platformKey = (canonicalizePlatform(entry.platform) ?? entry.platform).toLowerCase();
    const bucket = index.get(platformKey);
    if (bucket) bucket.push(entry);
    else index.set(platformKey, [entry]);
  }
  return index;
}

function matchPriceEntry(
  index: PriceEntryIndex,
  title: string,
  platform: string,
): PriceEntryRow | null {
  const platformKey = (canonicalizePlatform(platform) ?? platform).toLowerCase();
  const candidates = index.get(platformKey);
  if (!candidates || candidates.length === 0) return null;

  const titleKey = normalizePriceTitle(title);
  if (!titleKey) return null;

  let best: { entry: PriceEntryRow; score: number } | null = null;
  for (const entry of candidates) {
    const candidateKey = entry.titleKey;
    if (!candidateKey) continue;
    if (candidateKey === titleKey) return entry;

    const shorter = Math.min(candidateKey.length, titleKey.length);
    const longer = Math.max(candidateKey.length, titleKey.length);
    if (shorter < 4) continue;
    const contained = candidateKey.includes(titleKey) || titleKey.includes(candidateKey);
    if (!contained) continue;
    const score = shorter / longer;
    if (score < 0.6) continue;
    if (!best || score > best.score) best = { entry, score };
  }
  return best?.entry ?? null;
}

function latestValue(values: Array<string | null | undefined>): string | null {
  let latest: string | null = null;
  for (const value of values) {
    if (value && (latest === null || value > latest)) latest = value;
  }
  return latest;
}

function priceMatchDto(entry: PriceEntryRow): PriceMatchDto {
  return {
    id: entry.id,
    title: entry.title,
    platform: entry.platform,
    priceDate: entry.priceDate,
    looseCents: entry.looseCents,
    completeCents: entry.completeCents,
    newCents: entry.newCents,
    matchStatus: (entry.matchStatus as PriceMatchStatus) || "unmatched",
    matchScore: entry.matchScore ?? null,
    matchedTitle: entry.matchedTitle ?? null,
    matchedPlatform: entry.matchedPlatform ?? null,
    resolvedSource: entry.resolvedSource ?? null,
    resolvedExternalId: entry.resolvedExternalId ?? null,
    resolvedGameId: entry.resolvedGameId ?? null,
    resolutionUpdatedAt: entry.resolutionUpdatedAt ?? null,
  };
}

function resolutionFields(
  match: ResolvedTitleMatch | null,
  nowIso: string,
): {
  matchStatus: PriceMatchStatus;
  matchScore: number | null;
  matchedTitle: string | null;
  matchedPlatform: string | null;
  resolvedSource: string | null;
  resolvedExternalId: string | null;
  resolvedGameId: string | null;
  resolutionUpdatedAt: string;
} {
  if (!match) {
    return {
      matchStatus: "unmatched",
      matchScore: null,
      matchedTitle: null,
      matchedPlatform: null,
      resolvedSource: null,
      resolvedExternalId: null,
      resolvedGameId: null,
      resolutionUpdatedAt: nowIso,
    };
  }
  return {
    matchStatus: match.status,
    matchScore: Number(match.score.toFixed(4)),
    matchedTitle: match.document.title,
    matchedPlatform: match.document.platform,
    resolvedSource: match.resolvedSource,
    resolvedExternalId: match.resolvedExternalId,
    resolvedGameId: match.resolvedGameId,
    resolutionUpdatedAt: nowIso,
  };
}

function pickBestEntry(entries: PriceEntryRow[], platform: string): PriceEntryRow | null {
  const platformKey = (canonicalizePlatform(platform) ?? platform).toLowerCase();
  let best: PriceEntryRow | null = null;
  for (const entry of entries) {
    const entryPlatform = (canonicalizePlatform(entry.platform) ?? entry.platform).toLowerCase();
    if (entryPlatform !== platformKey) continue;
    if (!best) {
      best = entry;
      continue;
    }
    const bestScore = best.matchScore ?? 0;
    const entryScore = entry.matchScore ?? 0;
    if (entryScore > bestScore) {
      best = entry;
    } else if (entryScore === bestScore && (entry.priceDate ?? "") > (best.priceDate ?? "")) {
      best = entry;
    }
  }
  return best;
}

export function createPricingService(options: PricingServiceOptions) {
  const { db, search } = options;
  const now = options.now ?? (() => new Date());

  function getSummary(): PriceSummary {
    const countRow = db
      .select({ count: sql<number>`count(*)` })
      .from(priceEntries)
      .get();
    const platforms = db
      .selectDistinct({ platform: priceEntries.platform })
      .from(priceEntries)
      .orderBy(priceEntries.platform)
      .all()
      .map((row) => row.platform);
    const latestDateRow = db
      .select({ priceDate: priceEntries.priceDate })
      .from(priceEntries)
      .where(isNotNull(priceEntries.priceDate))
      .orderBy(desc(priceEntries.priceDate))
      .limit(1)
      .get();
    const lastImport: PriceImportRow | undefined = db
      .select()
      .from(priceImports)
      .orderBy(desc(priceImports.createdAt))
      .limit(1)
      .get();

    return {
      count: Number(countRow?.count ?? 0),
      platforms,
      latestPriceDate: latestDateRow?.priceDate ?? null,
      lastImport: lastImport
        ? {
            filename: lastImport.filename,
            totalRows: lastImport.totalRows,
            importedRows: lastImport.importedRows,
            skippedRows: lastImport.skippedRows,
            createdAt: lastImport.createdAt,
          }
        : null,
    };
  }

  function importCsv(csv: string, filename: string): PriceImportResult {
    const parsed = parsePriceCsv(csv);
    const skippedRows = Math.max(0, parsed.totalRows - parsed.rows.length);
    if (parsed.rows.length === 0) {
      return {
        importedRows: 0,
        skippedRows,
        totalRows: parsed.totalRows,
        matchedRows: 0,
        reviewRows: 0,
        errors: parsed.errors,
        summary: getSummary(),
      };
    }

    // Canonical games may have been added since startup; keep the derived index fresh.
    search.refreshGames();

    const importedAt = now().toISOString();
    let matchedRows = 0;
    let reviewRows = 0;

    db.transaction((tx) => {
      for (const row of parsed.rows) {
        const match = search.resolveTitle(row.title, row.platform, { limit: 5 });
        const resolution = resolutionFields(match, importedAt);
        if (resolution.matchStatus === "unmatched") reviewRows++;
        else {
          matchedRows++;
          if (resolution.matchStatus === "fuzzy") reviewRows++;
        }
        tx.insert(priceEntries)
          .values({
            id: randomUUID(),
            title: row.title,
            titleKey: row.titleKey,
            consoleSlug: row.consoleSlug,
            platform: row.platform,
            looseCents: row.looseCents,
            completeCents: row.completeCents,
            newCents: row.newCents,
            priceDate: row.priceDate,
            importedAt,
            ...resolution,
          })
          .onConflictDoUpdate({
            target: [priceEntries.titleKey, priceEntries.platform],
            set: {
              title: row.title,
              consoleSlug: row.consoleSlug,
              looseCents: row.looseCents,
              completeCents: row.completeCents,
              newCents: row.newCents,
              priceDate: row.priceDate,
              importedAt,
              ...resolution,
            },
          })
          .run();
      }
      tx.insert(priceImports)
        .values({
          id: randomUUID(),
          filename,
          totalRows: parsed.totalRows,
          importedRows: parsed.rows.length,
          skippedRows,
          createdAt: importedAt,
        })
        .run();
    });

    return {
      importedRows: parsed.rows.length,
      skippedRows,
      totalRows: parsed.totalRows,
      matchedRows,
      reviewRows,
      errors: parsed.errors,
      summary: getSummary(),
    };
  }

  function clearPrices(): PriceSummary {
    db.delete(priceEntries).run();
    db.delete(priceImports).run();
    return getSummary();
  }

  function listMatches(matchOptions: { status?: "review" | "all"; limit?: number } = {}): PriceMatchList {
    const rows = db.select().from(priceEntries).orderBy(priceEntries.title).all();
    const counts: Record<PriceMatchStatus, number> = {
      exact: 0,
      alias: 0,
      fuzzy: 0,
      manual: 0,
      unmatched: 0,
    };
    for (const row of rows) {
      const status = (row.matchStatus as PriceMatchStatus) || "unmatched";
      counts[status] = (counts[status] ?? 0) + 1;
    }
    const statusFilter = matchOptions.status ?? "review";
    const limit = Math.max(1, Math.min(500, matchOptions.limit ?? 100));
    const filtered = rows
      .filter((row) => {
        if (statusFilter === "all") return true;
        return row.matchStatus === "unmatched" || row.matchStatus === "fuzzy";
      })
      .sort((a, b) => {
        const aUnmatched = a.matchStatus === "unmatched" ? 0 : 1;
        const bUnmatched = b.matchStatus === "unmatched" ? 0 : 1;
        if (aUnmatched !== bUnmatched) return aUnmatched - bUnmatched;
        const aScore = a.matchScore ?? 0;
        const bScore = b.matchScore ?? 0;
        if (aScore !== bScore) return aScore - bScore;
        return a.title.localeCompare(b.title);
      })
      .slice(0, limit);
    return { items: filtered.map(priceMatchDto), counts };
  }

  function setMatch(entryId: string, documentId: string, saveAlias = true): SetPriceMatchOutcome {
    const entry = db.select().from(priceEntries).where(eq(priceEntries.id, entryId)).get();
    if (!entry) return { ok: false, error: "PRICE_ENTRY_NOT_FOUND" };
    const document = search.getDocument(documentId);
    if (!document) return { ok: false, error: "SEARCH_DOCUMENT_NOT_FOUND" };

    let resolvedGameId = document.gameId ?? null;
    if (document.source === "game") {
      resolvedGameId = document.gameId ?? document.externalId;
    } else if (document.source === "launchbox") {
      const launchboxId = Number.parseInt(document.externalId, 10);
      if (Number.isFinite(launchboxId)) {
        const game = db
          .select({ id: games.id })
          .from(games)
          .where(eq(games.launchboxId, launchboxId))
          .get();
        if (game) resolvedGameId = game.id;
      }
    }

    const nowIso = now().toISOString();
    const updated = {
      matchStatus: "manual" as const,
      matchScore: 1,
      matchedTitle: document.title,
      matchedPlatform: document.platform,
      resolvedSource: document.source,
      resolvedExternalId: document.externalId,
      resolvedGameId,
      resolutionUpdatedAt: nowIso,
    };
    db.update(priceEntries).set(updated).where(eq(priceEntries.id, entry.id)).run();

    if (saveAlias) {
      search.addAlias({
        alias: entry.title,
        platform: entry.platform,
        documentId,
        gameId: resolvedGameId,
      });
    }

    return {
      ok: true,
      entry: priceMatchDto({ ...entry, ...updated }),
    };
  }

  function computeValuation(userId: string): {
    summary: ValuationSummary;
    itemValues: Record<string, number>;
  } {
    const rows = db
      .select({
        itemId: libraryItems.id,
        gameId: libraryItems.gameId,
        launchboxId: games.launchboxId,
        gameName: games.name,
        platform: libraryItems.platform,
        condition: libraryItems.condition,
      })
      .from(libraryItems)
      .innerJoin(games, eq(libraryItems.gameId, games.id))
      .where(and(eq(libraryItems.userId, userId), eq(libraryItems.ownership, "physical")))
      .all();

    const entries = db.select().from(priceEntries).all();
    if (entries.length === 0) {
      return {
        summary: {
          configured: false,
          source: null,
          currency: USD_CURRENCY,
          totalCents: 0,
          totalPhysicalItems: rows.length,
          valuedItems: 0,
          unvaluedItems: rows.length,
          updatedAt: null,
        },
        itemValues: {},
      };
    }

    const byGame = new Map<string, PriceEntryRow[]>();
    const byLaunchbox = new Map<string, PriceEntryRow[]>();
    for (const entry of entries) {
      if (entry.resolvedGameId) {
        const list = byGame.get(entry.resolvedGameId);
        if (list) list.push(entry);
        else byGame.set(entry.resolvedGameId, [entry]);
      }
      if (entry.resolvedSource === "launchbox" && entry.resolvedExternalId) {
        const list = byLaunchbox.get(entry.resolvedExternalId);
        if (list) list.push(entry);
        else byLaunchbox.set(entry.resolvedExternalId, [entry]);
      }
    }

    const index = buildPriceIndex(entries);
    const itemValues: Record<string, number> = {};
    let totalCents = 0;
    let valuedItems = 0;
    let unvaluedItems = 0;

    for (const row of rows) {
      const candidates: PriceEntryRow[] = [];
      const seen = new Set<string>();
      const pushCandidate = (entry: PriceEntryRow | null | undefined) => {
        if (!entry || seen.has(entry.id)) return;
        seen.add(entry.id);
        candidates.push(entry);
      };

      if (row.gameId) {
        for (const entry of byGame.get(row.gameId) ?? []) pushCandidate(entry);
      }
      if (row.launchboxId !== null && row.launchboxId !== undefined) {
        for (const entry of byLaunchbox.get(String(row.launchboxId)) ?? []) pushCandidate(entry);
      }

      let entry = pickBestEntry(candidates, row.platform);
      if (!entry) {
        // Backwards-compatible fallback for legacy rows and manually added titles.
        entry = matchPriceEntry(index, row.gameName, row.platform);
      }
      const estimate = entry ? estimatePriceValueCents(entry, row.condition) : null;
      if (estimate !== null) {
        totalCents += estimate;
        valuedItems += 1;
        itemValues[row.itemId] = estimate;
      } else {
        unvaluedItems += 1;
      }
    }

    const updatedAt =
      latestValue(entries.map((entry) => entry.priceDate)) ??
      latestValue(entries.map((entry) => entry.importedAt));

    return {
      summary: {
        configured: true,
        source: "csv",
        currency: USD_CURRENCY,
        totalCents,
        totalPhysicalItems: rows.length,
        valuedItems,
        unvaluedItems,
        updatedAt,
      },
      itemValues,
    };
  }

  function getValuationForUser(userId: string): ValuationSummary {
    return computeValuation(userId).summary;
  }

  function getItemValuations(userId: string): Record<string, number> {
    return computeValuation(userId).itemValues;
  }

  return {
    getValuationForUser,
    getItemValuations,
    getSummary,
    importCsv,
    clearPrices,
    listMatches,
    setMatch,
  };
}
