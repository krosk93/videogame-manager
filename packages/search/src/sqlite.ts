import type Database from "better-sqlite3";
import { compactTitleKey, normalizeSearchTitle } from "./normalize";
import { scoreTitlePair } from "./score";
import type {
  SearchDocument,
  SearchDocumentInput,
  SearchHit,
  SearchIndex,
  SearchMatchType,
  SearchQueryOptions,
} from "./types";

export const SEARCH_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS search_documents (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    external_id TEXT NOT NULL,
    game_id TEXT,
    title TEXT NOT NULL,
    title_norm TEXT NOT NULL,
    title_key TEXT NOT NULL,
    aliases_text TEXT NOT NULL DEFAULT '',
    platform TEXT,
    platform_key TEXT,
    year INTEGER,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_search_documents_source ON search_documents(source);
  CREATE INDEX IF NOT EXISTS idx_search_documents_title_key ON search_documents(title_key);
  CREATE INDEX IF NOT EXISTS idx_search_documents_platform ON search_documents(platform_key);

  CREATE TABLE IF NOT EXISTS search_aliases (
    document_id TEXT NOT NULL REFERENCES search_documents(id) ON DELETE CASCADE,
    alias TEXT NOT NULL,
    alias_norm TEXT NOT NULL,
    alias_key TEXT NOT NULL,
    PRIMARY KEY (document_id, alias_key)
  );
  CREATE INDEX IF NOT EXISTS idx_search_aliases_key ON search_aliases(alias_key);

  CREATE TABLE IF NOT EXISTS title_aliases (
    id TEXT PRIMARY KEY,
    alias TEXT NOT NULL,
    alias_norm TEXT NOT NULL,
    alias_key TEXT NOT NULL,
    platform TEXT,
    platform_key TEXT,
    target_document_id TEXT NOT NULL,
    target_game_id TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_title_aliases_key ON title_aliases(alias_key);
  CREATE INDEX IF NOT EXISTS idx_title_aliases_document ON title_aliases(target_document_id);

  CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
    title,
    aliases,
    tokenize = 'trigram'
  );
`;

interface SearchDocumentRow {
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

function rowToDocument(row: SearchDocumentRow): SearchDocument {
  return {
    id: row.id,
    source: row.source,
    externalId: row.external_id,
    gameId: row.game_id,
    title: row.title,
    aliases: row.aliases_text ? row.aliases_text.split("\n").filter(Boolean) : [],
    platform: row.platform,
    platformKey: row.platform_key,
    year: row.year,
  };
}

function uniqueAliases(aliases: string[] | undefined): string[] {
  if (!aliases || aliases.length === 0) return [];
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

function buildTrigramQuery(tokens: string[]): string {
  const trigrams: string[] = [];
  const seen = new Set<string>();
  const add = (gram: string) => {
    if (seen.has(gram)) return;
    seen.add(gram);
    trigrams.push(gram);
  };
  for (const token of tokens) {
    if (token.length < 3) continue;
    if (token.length <= 6) {
      for (let i = 0; i <= token.length - 3; i++) add(token.slice(i, i + 3));
    } else {
      // Sample the start and end of long tokens; this keeps typo queries fast
      // while still overlapping with the real title.
      for (let i = 0; i < 3; i++) add(token.slice(i, i + 3));
      for (let i = token.length - 5; i <= token.length - 3; i++) add(token.slice(i, i + 3));
    }
    if (trigrams.length >= 18) break;
  }
  return trigrams.slice(0, 18).map((gram) => `"${gram}"`).join(" OR ");
}

function platformClause(
  platformKey: string | null,
  includePlatformless: boolean,
  args: unknown[],
): string {
  if (!platformKey) return "";
  if (includePlatformless) {
    args.push(platformKey);
    return " AND (d.platform_key = ? OR d.platform_key IS NULL OR d.platform_key = '')";
  }
  args.push(platformKey);
  return " AND d.platform_key = ?";
}

function sourceClause(sources: string[] | undefined, args: unknown[]): string {
  if (!sources || sources.length === 0) return "";
  for (const source of sources) args.push(source);
  return ` AND d.source IN (${sources.map(() => "?").join(", ")})`;
}

export function ensureSearchSchema(sqlite: Database.Database): void {
  // Older development builds stored an unindexed doc_id in the FTS table,
  // which made per-row deletes O(n²). The index is derived, so recreate it.
  const ftsColumns = sqlite.prepare("PRAGMA table_info(search_fts)").all() as Array<{
    name: string;
  }>;
  if (ftsColumns.length > 0 && ftsColumns.some((column) => column.name === "doc_id")) {
    sqlite.exec("DROP TABLE search_fts; DELETE FROM search_aliases; DELETE FROM search_documents;");
  }
  sqlite.exec(SEARCH_SCHEMA_SQL);
}

export function createSqliteSearchIndex(sqlite: Database.Database): SearchIndex {
  ensureSearchSchema(sqlite);
  const nowIso = () => new Date().toISOString();

  const selectDocument = sqlite.prepare<[string], SearchDocumentRow>(
    "SELECT * FROM search_documents WHERE id = ?",
  );
  const selectRowId = sqlite.prepare<[string], { rowid: number }>(
    "SELECT rowid FROM search_documents WHERE id = ?",
  );
  const deleteFtsStmt = sqlite.prepare("DELETE FROM search_fts WHERE rowid = ?");
  const deleteAliasesStmt = sqlite.prepare("DELETE FROM search_aliases WHERE document_id = ?");
  const upsertDocStmt = sqlite.prepare(`
    INSERT INTO search_documents (
      id, source, external_id, game_id, title, title_norm, title_key,
      aliases_text, platform, platform_key, year, updated_at
    ) VALUES (
      @id, @source, @external_id, @game_id, @title, @title_norm, @title_key,
      @aliases_text, @platform, @platform_key, @year, @updated_at
    )
    ON CONFLICT(id) DO UPDATE SET
      source = excluded.source,
      external_id = excluded.external_id,
      game_id = excluded.game_id,
      title = excluded.title,
      title_norm = excluded.title_norm,
      title_key = excluded.title_key,
      aliases_text = excluded.aliases_text,
      platform = excluded.platform,
      platform_key = excluded.platform_key,
      year = excluded.year,
      updated_at = excluded.updated_at
  `);
  const insertAliasStmt = sqlite.prepare(
    "INSERT OR IGNORE INTO search_aliases (document_id, alias, alias_norm, alias_key) VALUES (?, ?, ?, ?)",
  );
  const insertFtsStmt = sqlite.prepare(
    "INSERT INTO search_fts (rowid, title, aliases) VALUES (?, ?, ?)",
  );
  const deleteDocStmt = sqlite.prepare("DELETE FROM search_documents WHERE id = ?");

  const upsertAll = sqlite.transaction((documents: SearchDocumentInput[]) => {
    const updatedAt = nowIso();
    for (const document of documents) {
      const titleNorm = normalizeSearchTitle(document.title);
      const titleKey = compactTitleKey(document.title);
      const aliases = uniqueAliases(document.aliases);
      const aliasesText = aliases.join("\n");
      const platform = document.platform?.trim() || null;
      const platformKey = platform ? normalizeSearchTitle(platform) : null;

      const existing = selectRowId.get(document.id);
      if (existing) {
        deleteFtsStmt.run(existing.rowid);
        deleteAliasesStmt.run(document.id);
      }
      const result = upsertDocStmt.run({
        id: document.id,
        source: document.source,
        external_id: document.externalId,
        game_id: document.gameId ?? null,
        title: document.title,
        title_norm: titleNorm,
        title_key: titleKey,
        aliases_text: aliasesText,
        platform,
        platform_key: platformKey,
        year: document.year ?? null,
        updated_at: updatedAt,
      });
      const rowId = existing ? existing.rowid : Number(result.lastInsertRowid);
      for (const alias of aliases) {
        insertAliasStmt.run(
          document.id,
          alias,
          normalizeSearchTitle(alias),
          compactTitleKey(alias),
        );
      }
      insertFtsStmt.run(rowId, document.title, aliasesText);
    }
  });

  const deleteAll = sqlite.transaction((ids: string[]) => {
    for (const id of ids) {
      const row = selectRowId.get(id);
      if (row) deleteFtsStmt.run(row.rowid);
      deleteDocStmt.run(id);
    }
  });

  function hydrate(row: SearchDocumentRow): SearchDocument {
    return rowToDocument(row);
  }

  function scoreDocument(
    query: string,
    doc: SearchDocument,
    options: SearchQueryOptions,
  ): SearchHit | null {
    const titlePair = scoreTitlePair(query, doc.title);
    let score = titlePair.score;
    let matchType: SearchMatchType =
      titlePair.kind === "exact" ? "exact" : "fuzzy";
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

    if (options.platform) {
      if (!doc.platformKey) score *= 0.97;
    }

    const normalizedQuery = normalizeSearchTitle(query);
    const minScore = options.minScore ?? (normalizedQuery.length <= 3 ? 0.55 : 0.7);
    if (score < minScore) return null;
    return { document: doc, score, matchType, matchedAlias };
  }

  function queryExactRows(
    qCompact: string,
    options: SearchQueryOptions,
  ): SearchDocumentRow[] {
    const platformKey = options.platform ? normalizeSearchTitle(options.platform) : null;
    const includePlatformless = options.includePlatformless ?? true;
    const results = new Map<string, SearchDocumentRow>();

    const titleArgs: unknown[] = [qCompact];
    const titleSource = sourceClause(options.sources, titleArgs);
    const titlePlatform = platformClause(platformKey, includePlatformless, titleArgs);
    const titleRows = sqlite
      .prepare(
        `SELECT d.* FROM search_documents d
         WHERE d.title_key = ?${titleSource}${titlePlatform}
         LIMIT 80`,
      )
      .all(...titleArgs) as SearchDocumentRow[];
    for (const row of titleRows) results.set(row.id, row);

    const aliasArgs: unknown[] = [qCompact];
    const aliasSource = sourceClause(options.sources, aliasArgs);
    const aliasPlatform = platformClause(platformKey, includePlatformless, aliasArgs);
    const aliasRows = sqlite
      .prepare(
        `SELECT d.* FROM search_documents d
         JOIN search_aliases a ON a.document_id = d.id
         WHERE a.alias_key = ?${aliasSource}${aliasPlatform}
         LIMIT 80`,
      )
      .all(...aliasArgs) as SearchDocumentRow[];
    for (const row of aliasRows) results.set(row.id, row);

    return [...results.values()];
  }

  function collectCandidates(
    query: string,
    options: SearchQueryOptions,
    exactRows: SearchDocumentRow[],
  ): Map<string, SearchDocumentRow> {
    const qNorm = normalizeSearchTitle(query);
    const qTokens = qNorm ? qNorm.split(/\s+/).filter(Boolean) : [];
    const platformKey = options.platform ? normalizeSearchTitle(options.platform) : null;
    const includePlatformless = options.includePlatformless ?? true;
    const candidates = new Map<string, SearchDocumentRow>();
    const candidateLimit = Math.max(40, Math.min(250, (options.limit ?? 10) * 20));
    const sources = options.sources;

    const addRows = (rows: SearchDocumentRow[]) => {
      for (const row of rows) {
        if (!candidates.has(row.id)) candidates.set(row.id, row);
      }
    };

    function runQuery(
      where: string,
      values: unknown[],
      limit: number,
    ): SearchDocumentRow[] {
      const sql = `SELECT d.* FROM search_documents d WHERE ${where} LIMIT ${limit}`;
      return sqlite.prepare(sql).all(...values) as SearchDocumentRow[];
    }

    addRows(exactRows);

    // 2) FTS trigram candidates: exact phrase first, then OR of query trigrams
    //    so typos still retrieve plausible documents for JS reranking.
    if (qNorm.length >= 3) {
      const phraseArgs: unknown[] = [`"${qNorm.replace(/"/g, '""')}"`];
      const phraseSource = sourceClause(sources, phraseArgs);
      const phrasePlatform = platformClause(platformKey, includePlatformless, phraseArgs);
      const phraseSql = `
        SELECT d.* FROM search_fts f
        JOIN search_documents d ON d.rowid = f.rowid
        WHERE search_fts MATCH ?${phraseSource}${phrasePlatform}
        ORDER BY bm25(search_fts)
        LIMIT ${candidateLimit}
      `;
      let phraseFound = false;
      try {
        const phraseRows = sqlite.prepare(phraseSql).all(...phraseArgs) as SearchDocumentRow[];
        if (phraseRows.length > 0) phraseFound = true;
        addRows(phraseRows);
      } catch {
        // Unsupported FTS syntax must not break search.
      }

      // Exact substring results are already strong candidates; only pay for the
      // fuzzy trigram scan when the phrase did not match anything.
      if (!phraseFound) {
        const trigramQuery = buildTrigramQuery(qTokens);
        if (trigramQuery) {
          const args: unknown[] = [trigramQuery];
          const source = sourceClause(sources, args);
          const platform = platformClause(platformKey, includePlatformless, args);
          const sql = `
            SELECT d.* FROM search_fts f
            JOIN search_documents d ON d.rowid = f.rowid
            WHERE search_fts MATCH ?${source}${platform}
            ORDER BY bm25(search_fts)
            LIMIT ${candidateLimit}
          `;
          try {
            addRows(sqlite.prepare(sql).all(...args) as SearchDocumentRow[]);
          } catch {
            // Fall through to LIKE.
          }
        }
      }
    }

    // 3) Very short queries or empty FTS results: prefix/substring on normalized title.
    if (candidates.size === 0) {
      const args: unknown[] = [`%${qNorm}%`, `%${qNorm}%`];
      const source = sourceClause(sources, args);
      const platform = platformClause(platformKey, includePlatformless, args);
      const rows = runQuery(
        `(d.title_norm LIKE ? OR d.aliases_text LIKE ?)${source}${platform}`,
        args,
        120,
      );
      addRows(rows);
    }

    return candidates;
  }

  return {
    kind: "sqlite-fts5",

    upsertDocuments(documents) {
      if (documents.length === 0) return;
      upsertAll(documents);
    },

    deleteDocuments(ids) {
      if (ids.length === 0) return;
      deleteAll(ids);
    },

    clear(source) {
      if (source) {
        sqlite
          .prepare(
            "DELETE FROM search_fts WHERE rowid IN (SELECT rowid FROM search_documents WHERE source = ?)",
          )
          .run(source);
        sqlite.prepare("DELETE FROM search_documents WHERE source = ?").run(source);
        return;
      }
      sqlite.exec("DELETE FROM search_fts; DELETE FROM search_aliases; DELETE FROM search_documents;");
    },

    getDocument(id) {
      const row = selectDocument.get(id);
      return row ? hydrate(row) : null;
    },

    listDocuments(options = {}) {
      const limit = Math.max(1, Math.min(1000, options.limit ?? 100));
      if (options.source) {
        const rows = sqlite
          .prepare("SELECT * FROM search_documents WHERE source = ? ORDER BY title ASC LIMIT ?")
          .all(options.source, limit) as SearchDocumentRow[];
        return rows.map(hydrate);
      }
      const rows = sqlite
        .prepare("SELECT * FROM search_documents ORDER BY source ASC, title ASC LIMIT ?")
        .all(limit) as SearchDocumentRow[];
      return rows.map(hydrate);
    },

    count(source) {
      const row = source
        ? (sqlite
            .prepare("SELECT count(*) AS count FROM search_documents WHERE source = ?")
            .get(source) as { count: number })
        : (sqlite.prepare("SELECT count(*) AS count FROM search_documents").get() as {
            count: number;
          });
      return Number(row?.count ?? 0);
    },

    search(query, options = {}) {
      const trimmed = query.trim();
      if (!trimmed) return [];
      const limit = Math.max(1, Math.min(100, options.limit ?? 10));
      const sortHits = (input: SearchHit[]) =>
        input.sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          const aExact = a.matchType === "exact" ? 2 : a.matchType === "alias" ? 1 : 0;
          const bExact = b.matchType === "exact" ? 2 : b.matchType === "alias" ? 1 : 0;
          if (bExact !== aExact) return bExact - aExact;
          if (a.document.title.length !== b.document.title.length) {
            return a.document.title.length - b.document.title.length;
          }
          return a.document.title.localeCompare(b.document.title);
        });

      const exactRows = queryExactRows(compactTitleKey(trimmed), options);
      const exactHits: SearchHit[] = [];
      for (const row of exactRows) {
        const hit = scoreDocument(trimmed, hydrate(row), options);
        if (hit) exactHits.push(hit);
      }
      if (exactHits.some((hit) => hit.score >= 0.95)) {
        return sortHits(exactHits).slice(0, limit);
      }

      const rows = collectCandidates(trimmed, options, exactRows);
      const hits: SearchHit[] = [...exactHits];
      const seenHits = new Set(exactHits.map((hit) => hit.document.id));
      for (const row of rows.values()) {
        if (seenHits.has(row.id)) continue;
        const hit = scoreDocument(trimmed, hydrate(row), options);
        if (hit) {
          seenHits.add(row.id);
          hits.push(hit);
        }
      }
      return sortHits(hits).slice(0, limit);
    },
  };
}
