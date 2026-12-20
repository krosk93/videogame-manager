import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import {
  compactTitleKey,
  createSqliteSearchIndex,
  normalizeSearchTitle,
  scoreTitlePair,
  type SearchDocument,
  type SearchDocumentInput,
  type SearchHit,
  type SearchIndex,
  type SearchMatchType,
  type SearchQueryOptions,
} from "@vgm/search";
import { visitLaunchBoxCatalog } from "@vgm/launchbox";
import { canonicalizePlatform, cleanGameTitleForSearch } from "@vgm/providers";
import type { Db, SqliteDatabase } from "@vgm/db";

export type PriceMatchStatus = "exact" | "alias" | "fuzzy" | "manual" | "unmatched";

export interface ResolvedTitleMatch extends SearchHit {
  resolvedGameId: string | null;
  resolvedSource: string;
  resolvedExternalId: string;
  status: Exclude<PriceMatchStatus, "manual" | "unmatched">;
}

export interface SearchServiceOptions {
  db: Db;
  sqlite: SqliteDatabase;
  launchboxDbPath?: string;
  now?: () => Date;
}

export interface AddAliasInput {
  alias: string;
  platform?: string | null;
  documentId: string;
  gameId?: string | null;
}

export interface SearchService {
  index: SearchIndex;
  refreshGames(gameId?: string): void;
  syncLaunchBoxIfNeeded(): void;
  search(query: string, options?: SearchQueryOptions): SearchHit[];
  resolveTitle(
    query: string,
    platform?: string | null,
    options?: { limit?: number; minScore?: number },
  ): ResolvedTitleMatch | null;
  getDocument(id: string): SearchDocument | null;
  addAlias(input: AddAliasInput): SearchDocument | null;
  stats(): {
    kind: string;
    documents: number;
    bySource: Record<string, number>;
    launchboxSyncedAt: string | null;
  };
}

const LAUNCHBOX_SIGNATURE_KEY = "search_launchbox_signature";
const LAUNCHBOX_SYNCED_AT_KEY = "search_launchbox_synced_at";
const DEFAULT_RESOLVE_THRESHOLD = 0.72;
const PLATFORM_CACHE_MAX_DOCS = 12_000;

interface CachedSearchDoc {
  id: string;
  source: string;
  externalId: string;
  gameId: string | null;
  title: string;
  titleNorm: string;
  titleKey: string;
  aliases: string[];
  platform: string | null;
  platformKey: string | null;
  year: number | null;
}

interface PlatformSearchCache {
  docs: CachedSearchDoc[];
  exact: Map<string, CachedSearchDoc[]>;
  trigrams: Map<string, number[]>;
  launchboxGameIds: Map<string, string>;
}

interface CachedDocRow {
  id: string;
  source: string;
  external_id: string;
  game_id: string | null;
  title: string;
  title_norm: string;
  title_key: string;
  aliases_text: string;
  platform: string | null;
  platform_key: string | null;
  year: number | null;
}

function titleTrigrams(value: string): Set<string> {
  const grams = new Set<string>();
  const tokens = normalizeSearchTitle(value).split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    if (token.length < 3) continue;
    for (let i = 0; i <= token.length - 3; i++) grams.add(token.slice(i, i + 3));
  }
  return grams;
}

function queryTrigrams(value: string): string[] {
  const grams = new Set<string>();
  const tokens = normalizeSearchTitle(value).split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    if (token.length < 3) continue;
    if (token.length <= 6) {
      for (let i = 0; i <= token.length - 3; i++) grams.add(token.slice(i, i + 3));
    } else {
      for (let i = 0; i < 3; i++) grams.add(token.slice(i, i + 3));
      for (let i = token.length - 5; i <= token.length - 3; i++) grams.add(token.slice(i, i + 3));
    }
    if (grams.size >= 18) break;
  }
  return [...grams].slice(0, 18);
}

interface GameRowLite {
  id: string;
  name: string;
  release_date: string | null;
}

interface ProductRowLite {
  game_id: string;
  title: string;
}

interface ManualAliasRow {
  alias: string;
  platform_key: string | null;
  target_document_id: string;
  target_game_id: string | null;
}

function dedupeAliases(aliases: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of aliases) {
    const alias = raw.trim();
    if (!alias) continue;
    const key = compactTitleKey(alias);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(alias);
  }
  return result;
}

function yearFromDate(value: string | null | undefined): number | null {
  if (!value) return null;
  const year = Number.parseInt(value.slice(0, 4), 10);
  return Number.isFinite(year) && year > 1900 && year < 2200 ? year : null;
}

export function createSearchService(options: SearchServiceOptions): SearchService {
  const { sqlite } = options;
  const index = createSqliteSearchIndex(sqlite);
  const now = options.now ?? (() => new Date());
  const platformCaches = new Map<string, PlatformSearchCache | null>();

  function clearPlatformCaches(): void {
    platformCaches.clear();
  }

  function loadPlatformCache(platformKey: string): PlatformSearchCache | null {
    if (platformCaches.has(platformKey)) return platformCaches.get(platformKey) ?? null;
    const countRow = sqlite
      .prepare(
        `SELECT count(*) AS count FROM search_documents
         WHERE source IN ('game', 'launchbox')
           AND (platform_key = ? OR platform_key IS NULL OR platform_key = '')`,
      )
      .get(platformKey) as { count: number };
    if (Number(countRow?.count ?? 0) > PLATFORM_CACHE_MAX_DOCS) {
      platformCaches.set(platformKey, null);
      return null;
    }

    const rows = sqlite
      .prepare(
        `SELECT id, source, external_id, game_id, title, title_norm, title_key,
                aliases_text, platform, platform_key, year
         FROM search_documents
         WHERE source IN ('game', 'launchbox')
           AND (platform_key = ? OR platform_key IS NULL OR platform_key = '')`,
      )
      .all(platformKey) as CachedDocRow[];

    const docs: CachedSearchDoc[] = [];
    const exact = new Map<string, CachedSearchDoc[]>();
    const trigrams = new Map<string, number[]>();
    const addExact = (key: string, doc: CachedSearchDoc) => {
      if (!key) return;
      const list = exact.get(key);
      if (list) list.push(doc);
      else exact.set(key, [doc]);
    };

    rows.forEach((row, index) => {
      const aliases = row.aliases_text ? row.aliases_text.split("\n").filter(Boolean) : [];
      const doc: CachedSearchDoc = {
        id: row.id,
        source: row.source,
        externalId: row.external_id,
        gameId: row.game_id,
        title: row.title,
        titleNorm: row.title_norm,
        titleKey: row.title_key,
        aliases,
        platform: row.platform,
        platformKey: row.platform_key,
        year: row.year,
      };
      docs.push(doc);
      addExact(doc.titleKey, doc);
      const grams = titleTrigrams(doc.title);
      for (const alias of aliases) {
        addExact(compactTitleKey(alias), doc);
        for (const gram of titleTrigrams(alias)) grams.add(gram);
      }
      for (const gram of grams) {
        const list = trigrams.get(gram);
        if (list) list.push(index);
        else trigrams.set(gram, [index]);
      }
    });

    const launchboxGameIds = new Map<string, string>();
    const launchboxGames = sqlite
      .prepare("SELECT id, launchbox_id FROM games WHERE launchbox_id IS NOT NULL")
      .all() as Array<{ id: string; launchbox_id: number }>;
    for (const game of launchboxGames) {
      launchboxGameIds.set(String(game.launchbox_id), game.id);
    }

    const cache: PlatformSearchCache = { docs, exact, trigrams, launchboxGameIds };
    platformCaches.set(platformKey, cache);
    return cache;
  }

  function scoreCachedDoc(
    query: string,
    doc: CachedSearchDoc,
    threshold: number,
  ): SearchHit | null {
    const titlePair = scoreTitlePair(query, doc.title);
    let score = titlePair.score;
    let matchType: SearchMatchType = titlePair.kind === "exact" ? "exact" : "fuzzy";
    let matchedAlias: string | null = null;

    for (const alias of doc.aliases) {
      const pair = scoreTitlePair(query, alias);
      const aliasScore = pair.kind === "exact" ? 0.98 : pair.score * 0.99;
      if (
        aliasScore > score ||
        (pair.kind === "exact" && matchType === "fuzzy" && aliasScore >= score)
      ) {
        score = aliasScore;
        matchType = pair.kind === "exact" ? "alias" : "fuzzy";
        matchedAlias = alias;
      }
    }

    if (!doc.platformKey) score *= 0.97;
    if (score < threshold) return null;
    return {
      document: {
        id: doc.id,
        source: doc.source,
        externalId: doc.externalId,
        gameId: doc.gameId,
        title: doc.title,
        aliases: doc.aliases,
        platform: doc.platform,
        platformKey: doc.platformKey,
        year: doc.year,
      },
      score,
      matchType,
      matchedAlias,
    };
  }

  function readSetting(key: string): string | null {
    const row = sqlite
      .prepare("SELECT value FROM app_settings WHERE key = ?")
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  function writeSetting(key: string, value: string): void {
    sqlite
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, value, now().toISOString());
  }

  function deleteSetting(key: string): void {
    sqlite.prepare("DELETE FROM app_settings WHERE key = ?").run(key);
  }

  function readManualAliases(where?: string, args: unknown[] = []): ManualAliasRow[] {
    const condition = where ? `WHERE ${where}` : "";
    return sqlite
      .prepare(
        `SELECT alias, platform_key, target_document_id, target_game_id
         FROM title_aliases ${condition}`,
      )
      .all(...args) as ManualAliasRow[];
  }

  function manualAliasesByTarget(
    where?: string,
    args: unknown[] = [],
  ): Map<string, string[]> {
    const map = new Map<string, string[]>();
    for (const row of readManualAliases(where, args)) {
      const list = map.get(row.target_document_id);
      if (list) list.push(row.alias);
      else map.set(row.target_document_id, [row.alias]);
      if (row.target_game_id) {
        const gameDocId = `game:${row.target_game_id}`;
        const gameList = map.get(gameDocId);
        if (gameList) gameList.push(row.alias);
        else map.set(gameDocId, [row.alias]);
      }
    }
    return map;
  }

  function refreshGames(gameId?: string): void {
    clearPlatformCaches();
    const products = new Map<string, string[]>();
    const productRows = sqlite
      .prepare("SELECT game_id, title FROM products WHERE title IS NOT NULL AND trim(title) <> ''")
      .all() as ProductRowLite[];
    for (const row of productRows) {
      const list = products.get(row.game_id);
      if (list) list.push(row.title);
      else products.set(row.game_id, [row.title]);
    }

    const manualAliases = manualAliasesByTarget(
      "target_document_id LIKE 'game:%' OR target_game_id IS NOT NULL",
    );

    const gameRows = gameId
      ? (sqlite
          .prepare("SELECT id, name, release_date FROM games WHERE id = ?")
          .all(gameId) as GameRowLite[])
      : (sqlite
          .prepare("SELECT id, name, release_date FROM games ORDER BY name ASC")
          .all() as GameRowLite[]);

    if (!gameId) {
      index.clear("game");
    } else {
      index.deleteDocuments([`game:${gameId}`]);
    }

    const docs: SearchDocumentInput[] = [];
    for (const game of gameRows) {
      const docId = `game:${game.id}`;
      const aliases = dedupeAliases([
        ...(products.get(game.id) ?? []),
        ...(manualAliases.get(docId) ?? []),
      ]);
      docs.push({
        id: docId,
        source: "game",
        externalId: game.id,
        gameId: game.id,
        title: game.name,
        aliases,
        platform: null,
        year: yearFromDate(game.release_date),
      });
    }
    if (docs.length > 0) index.upsertDocuments(docs);
  }

  function syncLaunchBoxIfNeeded(): void {
    clearPlatformCaches();
    const dbPath = options.launchboxDbPath;
    if (!dbPath) return;

    let signature: string | null = null;
    if (existsSync(dbPath)) {
      try {
        const stat = statSync(dbPath);
        signature = `${dbPath}:${Math.trunc(stat.mtimeMs)}:${stat.size}`;
      } catch {
        signature = null;
      }
    }

    if (!signature) {
      if (readSetting(LAUNCHBOX_SIGNATURE_KEY) !== null) {
        index.clear("launchbox");
        deleteSetting(LAUNCHBOX_SIGNATURE_KEY);
        deleteSetting(LAUNCHBOX_SYNCED_AT_KEY);
      }
      return;
    }

    const currentSignature = readSetting(LAUNCHBOX_SIGNATURE_KEY);
    if (currentSignature === signature && index.count("launchbox") > 0) return;

    const manualAliases = manualAliasesByTarget("target_document_id LIKE 'launchbox:%'");
    index.clear("launchbox");

    const batch: SearchDocumentInput[] = [];
    const flush = () => {
      if (batch.length === 0) return;
      index.upsertDocuments(batch.splice(0, batch.length));
    };

    try {
      visitLaunchBoxCatalog(dbPath, (row) => {
        const docId = `launchbox:${row.id}`;
        const aliases = dedupeAliases([
          ...row.aliases,
          ...(manualAliases.get(docId) ?? []),
        ]);
        batch.push({
          id: docId,
          source: "launchbox",
          externalId: String(row.id),
          gameId: null,
          title: row.name,
          aliases,
          platform: canonicalizePlatform(row.platform) ?? row.platform,
          year: row.releaseYear,
        });
        if (batch.length >= 4000) flush();
      });
      flush();
      writeSetting(LAUNCHBOX_SIGNATURE_KEY, signature);
      writeSetting(LAUNCHBOX_SYNCED_AT_KEY, now().toISOString());
    } catch {
      // A broken or partial LaunchBox database must not prevent the API from starting.
      flush();
    }
  }

  function resolveHit(
    hit: SearchHit,
    launchboxGameIds?: Map<string, string>,
  ): ResolvedTitleMatch {
    let resolvedGameId = hit.document.gameId ?? null;
    let resolvedSource = hit.document.source;
    let resolvedExternalId = hit.document.externalId;

    if (hit.document.source === "game") {
      resolvedGameId = hit.document.gameId ?? hit.document.externalId;
    } else if (hit.document.source === "launchbox") {
      if (launchboxGameIds) {
        resolvedGameId = launchboxGameIds.get(hit.document.externalId) ?? null;
      } else {
        const launchboxId = Number.parseInt(hit.document.externalId, 10);
        if (Number.isFinite(launchboxId)) {
          const row = sqlite
            .prepare("SELECT id FROM games WHERE launchbox_id = ? LIMIT 1")
            .get(launchboxId) as { id: string } | undefined;
          if (row) resolvedGameId = row.id;
        }
      }
    }

    const status: Exclude<PriceMatchStatus, "manual" | "unmatched"> =
      hit.matchType === "exact" ? "exact" : hit.matchType === "alias" ? "alias" : "fuzzy";

    return {
      ...hit,
      resolvedGameId,
      resolvedSource,
      resolvedExternalId,
      status,
    };
  }

  function sortResolvedHits(hits: SearchHit[]): SearchHit[] {
    const rankMatch = (hit: SearchHit) =>
      hit.matchType === "exact" ? 2 : hit.matchType === "alias" ? 1 : 0;
    const rankSource = (hit: SearchHit) =>
      hit.document.source === "game" ? 0 : hit.document.source === "launchbox" ? 1 : 2;
    return [...hits].sort((a, b) => {
      if (Math.abs(b.score - a.score) > 0.001) return b.score - a.score;
      if (rankMatch(b) !== rankMatch(a)) return rankMatch(b) - rankMatch(a);
      if (rankSource(a) !== rankSource(b)) return rankSource(a) - rankSource(b);
      return a.document.title.localeCompare(b.document.title);
    });
  }

  return {
    index,

    refreshGames,

    syncLaunchBoxIfNeeded,

    search(query, searchOptions = {}) {
      return index.search(query, searchOptions);
    },

    resolveTitle(query, platform, resolveOptions = {}) {
      const threshold = resolveOptions.minScore ?? DEFAULT_RESOLVE_THRESHOLD;
      const limit = resolveOptions.limit ?? 5;
      const cleaned = cleanGameTitleForSearch(query);
      const searchQuery = cleaned.trim() ? cleaned : query;

      if (platform) {
        const platformKey = normalizeSearchTitle(platform);
        const cache = loadPlatformCache(platformKey);
        if (cache) {
          const queryKey = compactTitleKey(searchQuery);
          const exactDocs = cache.exact.get(queryKey) ?? [];
          const exactHits: SearchHit[] = [];
          for (const doc of exactDocs) {
            const hit = scoreCachedDoc(searchQuery, doc, threshold);
            if (hit) exactHits.push(hit);
          }
          if (exactHits.some((hit) => hit.score >= 0.95)) {
            const sorted = sortResolvedHits(exactHits);
            return sorted[0] ? resolveHit(sorted[0], cache.launchboxGameIds) : null;
          }

          const overlap = new Map<number, number>();
          for (const gram of queryTrigrams(searchQuery)) {
            const postings = cache.trigrams.get(gram);
            if (!postings) continue;
            for (const docIndex of postings) {
              overlap.set(docIndex, (overlap.get(docIndex) ?? 0) + 1);
            }
          }
          const candidateIndexes = [...overlap.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, Math.max(60, limit * 12))
            .map(([docIndex]) => docIndex);

          const hits: SearchHit[] = [...exactHits];
          const seen = new Set(exactHits.map((hit) => hit.document.id));
          for (const docIndex of candidateIndexes) {
            const doc = cache.docs[docIndex];
            if (!doc || seen.has(doc.id)) continue;
            const hit = scoreCachedDoc(searchQuery, doc, threshold);
            if (hit) {
              seen.add(doc.id);
              hits.push(hit);
            }
          }
          const best = sortResolvedHits(hits)[0];
          if (!best) return null;
          return resolveHit(best, cache.launchboxGameIds);
        }
      }

      const hits = sortResolvedHits(
        index.search(searchQuery, {
          platform: platform ?? null,
          sources: ["game", "launchbox"],
          limit: Math.max(limit, 5),
          minScore: threshold,
        }),
      );
      const best = hits[0];
      if (!best || best.score < threshold) return null;
      return resolveHit(best);
    },

    getDocument(id) {
      return index.getDocument(id);
    },

    addAlias(input) {
      clearPlatformCaches();
      const target = index.getDocument(input.documentId);
      if (!target) return null;
      const alias = input.alias.trim();
      if (!alias) return null;
      const aliasNorm = normalizeSearchTitle(alias);
      const aliasKey = compactTitleKey(alias);
      if (!aliasKey) return null;
      const platform = input.platform?.trim() || null;
      const platformKey = platform ? normalizeSearchTitle(platform) : null;
      const nowIso = now().toISOString();
      const gameId = input.gameId ?? target.gameId ?? null;

      sqlite
        .prepare(
          `DELETE FROM title_aliases
           WHERE alias_key = ?
             AND COALESCE(platform_key, '') = COALESCE(?, '')
             AND target_document_id = ?`,
        )
        .run(aliasKey, platformKey, input.documentId);
      sqlite
        .prepare(
          `INSERT INTO title_aliases (
             id, alias, alias_norm, alias_key, platform, platform_key,
             target_document_id, target_game_id, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          randomUUID(),
          alias,
          aliasNorm,
          aliasKey,
          platform,
          platformKey,
          input.documentId,
          gameId,
          nowIso,
        );

      if (target.source === "game" && target.gameId) {
        refreshGames(target.gameId);
        return index.getDocument(input.documentId);
      }

      const aliases = dedupeAliases([...target.aliases, alias]);
      index.upsertDocuments([
        {
          id: target.id,
          source: target.source,
          externalId: target.externalId,
          gameId: target.gameId,
          title: target.title,
          aliases,
          platform: target.platform,
          year: target.year,
        },
      ]);
      return index.getDocument(input.documentId);
    },

    stats() {
      const bySource: Record<string, number> = {};
      const sourceRows = sqlite
        .prepare("SELECT source, count(*) AS count FROM search_documents GROUP BY source")
        .all() as Array<{ source: string; count: number }>;
      for (const row of sourceRows) bySource[row.source] = Number(row.count);
      return {
        kind: index.kind,
        documents: index.count(),
        bySource,
        launchboxSyncedAt: readSetting(LAUNCHBOX_SYNCED_AT_KEY),
      };
    },
  };
}
