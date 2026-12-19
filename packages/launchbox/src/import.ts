import { existsSync, mkdirSync, renameSync, unlinkSync } from "node:fs";
import { dirname } from "node:path";
import { Readable } from "node:stream";
import Database from "better-sqlite3";
import { parser as createSaxParser } from "sax";
import * as yauzl from "yauzl";
import {
  COVER_PRIORITY,
  LAUNCHBOX_SCHEMA_SQL,
  type LaunchBoxImportStats,
} from "./db";
import { normalizeTitle } from "./normalize";

export interface LaunchBoxImportOptions {
  onProgress?: (stats: LaunchBoxImportStats) => void;
}

type Fields = Record<string, string>;

const RECORD_TAGS = new Set(["Game", "GameAlternateName", "GameImage"]);

function optional(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function removeFile(path: string): void {
  try {
    if (existsSync(path)) unlinkSync(path);
  } catch {
    // Best-effort cleanup.
  }
}

/**
 * Parses a streaming LaunchBox Metadata.xml (or a test fixture) into a compact
 * SQLite database that can be queried offline.
 */
export async function importLaunchBoxFromStream(
  stream: Readable,
  outPath: string,
  options: LaunchBoxImportOptions = {},
): Promise<LaunchBoxImportStats> {
  mkdirSync(dirname(outPath), { recursive: true });

  const tempPath = `${outPath}.tmp-${process.pid}`;
  removeFile(tempPath);
  removeFile(`${tempPath}-journal`);
  removeFile(`${tempPath}-wal`);
  removeFile(`${tempPath}-shm`);

  const db = new Database(tempPath);
  db.pragma("journal_mode = OFF");
  db.pragma("synchronous = OFF");
  db.pragma("locking_mode = EXCLUSIVE");
  db.pragma("temp_store = MEMORY");

  const stats: LaunchBoxImportStats = { games: 0, alternateNames: 0, covers: 0 };

  try {
    db.exec(LAUNCHBOX_SCHEMA_SQL);

    const insertGame = db.prepare(`
      INSERT OR REPLACE INTO games (
        id, name, name_norm, platform, platform_norm, release_date, release_year,
        overview, developer, publisher, genres, esrb, max_players,
        community_rating, cooperative, release_type
      ) VALUES (
        @id, @name, @name_norm, @platform, @platform_norm, @release_date, @release_year,
        @overview, @developer, @publisher, @genres, @esrb, @max_players,
        @community_rating, @cooperative, @release_type
      )
    `);
    const insertAlt = db.prepare(
      "INSERT INTO alternate_names (game_id, name, name_norm, region) VALUES (@game_id, @name, @name_norm, @region)",
    );
    const insertCover = db.prepare(
      "INSERT INTO covers (game_id, file_name, type, region, priority) VALUES (@game_id, @file_name, @type, @region, @priority)",
    );

    function finalize(kind: string, fields: Fields): void {
      const rawId = fields.DatabaseID?.trim() ?? "";
      const id = Number.parseInt(rawId, 10);
      if (!Number.isFinite(id) || id <= 0) return;

      if (kind === "Game") {
        const name = fields.Name?.trim() ?? "";
        const platform = fields.Platform?.trim() ?? "";
        if (!name || !platform) return;

        const releaseDate = optional(fields.ReleaseDate) ?? optional(fields.ReleaseYear);
        const yearSource = optional(fields.ReleaseYear) ?? optional(fields.ReleaseDate);
        const releaseYear = yearSource ? Number.parseInt(yearSource.slice(0, 4), 10) : Number.NaN;
        const rating = Number.parseFloat(fields.CommunityRating ?? "");

        insertGame.run({
          id,
          name,
          name_norm: normalizeTitle(name),
          platform,
          platform_norm: normalizeTitle(platform),
          release_date: releaseDate,
          release_year: Number.isFinite(releaseYear) ? releaseYear : null,
          overview: optional(fields.Overview),
          developer: optional(fields.Developer),
          publisher: optional(fields.Publisher),
          genres: optional(fields.Genres),
          esrb: optional(fields.ESRB),
          max_players: optional(fields.MaxPlayers),
          community_rating: Number.isFinite(rating) ? rating : null,
          cooperative: fields.Cooperative === "true" ? 1 : 0,
          release_type: optional(fields.ReleaseType),
        });
        stats.games++;
        if (stats.games % 25_000 === 0) {
          options.onProgress?.({ ...stats });
        }
        return;
      }

      if (kind === "GameAlternateName") {
        const alternateName = fields.AlternateName?.trim() ?? "";
        if (!alternateName) return;
        insertAlt.run({
          game_id: id,
          name: alternateName,
          name_norm: normalizeTitle(alternateName),
          region: optional(fields.Region),
        });
        stats.alternateNames++;
        return;
      }

      if (kind === "GameImage") {
        const type = fields.Type?.trim() ?? "";
        const priority = COVER_PRIORITY[type];
        if (!priority) return;
        const fileName = fields.FileName?.trim() ?? "";
        if (!fileName || !/^[A-Za-z0-9._-]+$/.test(fileName)) return;
        insertCover.run({
          game_id: id,
          file_name: fileName,
          type,
          region: optional(fields.Region),
          priority,
        });
        stats.covers++;
      }
    }

    stream.setEncoding("utf8");
    db.exec("BEGIN");

    await new Promise<void>((resolve, reject) => {
      let failed = false;
      const fail = (error: unknown) => {
        if (failed) return;
        failed = true;
        reject(error instanceof Error ? error : new Error(String(error)));
      };

      const parser = createSaxParser(true);
      let recordTag: string | null = null;
      let fields: Fields = {};
      let currentField: string | null = null;

      parser.onopentag = (node) => {
        const tag = String(node.name);
        if (!recordTag) {
          if (RECORD_TAGS.has(tag)) {
            recordTag = tag;
            fields = {};
            currentField = null;
          }
          return;
        }
        if (tag !== recordTag) {
          currentField = tag;
          fields[tag] = "";
        }
      };

      parser.ontext = (text) => {
        if (recordTag && currentField) {
          fields[currentField] = (fields[currentField] ?? "") + text;
        }
      };

      parser.onclosetag = (node) => {
        const tag = String(node);
        if (!recordTag) return;
        currentField = null;
        if (tag !== recordTag) return;
        const kind = recordTag;
        const captured = fields;
        recordTag = null;
        fields = {};
        try {
          finalize(kind, captured);
        } catch (error) {
          fail(error);
        }
      };

      parser.onerror = (error) => {
        fail(error);
      };

      stream.on("data", (chunk: string) => {
        if (failed) return;
        try {
          parser.write(chunk);
        } catch (error) {
          fail(error);
        }
      });
      stream.on("error", fail);
      stream.on("end", () => {
        if (failed) return;
        try {
          parser.close();
          resolve();
        } catch (error) {
          fail(error);
        }
      });
    });

    if (stats.games === 0) {
      throw new Error("El catàleg LaunchBox no conté cap joc; fitxer buit o malmès");
    }

    const meta = db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)");
    meta.run("source", "https://gamesdb.launchbox-app.com/Metadata.zip");
    meta.run("imported_at", new Date().toISOString());
    meta.run("games", String(stats.games));
    meta.run("alternate_names", String(stats.alternateNames));
    meta.run("covers", String(stats.covers));

    db.exec("COMMIT");
    db.close();

    removeFile(outPath);
    renameSync(tempPath, outPath);

    return stats;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Transaction may already be closed.
    }
    try {
      db.close();
    } catch {
      // Ignore close errors.
    }
    removeFile(tempPath);
    removeFile(`${tempPath}-journal`);
    throw error;
  }
}

export function importLaunchBoxFromXml(
  xml: string,
  outPath: string,
  options: LaunchBoxImportOptions = {},
): Promise<LaunchBoxImportStats> {
  return importLaunchBoxFromStream(Readable.from([xml]), outPath, options);
}

/**
 * Extracts Metadata.xml from the official Metadata.zip archive and imports it.
 * Other archive members (Mame.xml, Files.xml, Platforms.xml) are ignored.
 */
export function importLaunchBoxFromZip(
  zipPath: string,
  outPath: string,
  options: LaunchBoxImportOptions = {},
): Promise<LaunchBoxImportStats> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (openError, zipFile) => {
      if (openError || !zipFile) {
        reject(openError ?? new Error(`No s'ha pogut obrir ${zipPath}`));
        return;
      }

      let settled = false;
      let foundEntry = false;
      const done = (error?: unknown, stats?: LaunchBoxImportStats) => {
        if (settled) return;
        settled = true;
        try {
          zipFile.close();
        } catch {
          // Ignore close errors.
        }
        if (error) reject(error);
        else resolve(stats!);
      };

      zipFile.on("error", (error) => done(error));
      zipFile.on("end", () => {
        if (!foundEntry) done(new Error("Metadata.xml no existeix dins de l'arxiu ZIP"));
      });
      zipFile.on("entry", (entry) => {
        if (entry.fileName !== "Metadata.xml") {
          zipFile.readEntry();
          return;
        }
        foundEntry = true;
        zipFile.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) {
            done(streamError ?? new Error("No s'ha pogut llegir Metadata.xml"));
            return;
          }
          importLaunchBoxFromStream(stream, outPath, options).then(
            (stats) => done(undefined, stats),
            (error) => done(error),
          );
        });
      });

      zipFile.readEntry();
    });
  });
}
