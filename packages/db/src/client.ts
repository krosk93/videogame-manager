import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "./migrate";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema>;
export type SqliteDatabase = Database.Database;

export interface DatabaseHandle {
  db: Db;
  sqlite: Database.Database;
}

export interface OpenDatabaseOptions {
  /** SQLite page cache in KiB. Negative values mean KiB. Default: 16 MiB. */
  cacheSizeKb?: number;
}

export function openDatabase(path = ":memory:", options: OpenDatabaseOptions = {}): DatabaseHandle {
  const isMemory = path === ":memory:" || path.startsWith("file::memory:");
  if (!isMemory) {
    mkdirSync(dirname(path), { recursive: true });
  }

  const sqlite = new Database(path);
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma(`cache_size = -${options.cacheSizeKb ?? 16_000}`);

  if (!isMemory) {
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("synchronous = NORMAL");
  }

  migrate(sqlite);
  const db = drizzle(sqlite, { schema });

  return { db, sqlite };
}
