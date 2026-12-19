import { existsSync, mkdirSync, renameSync, statSync, createWriteStream } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { importLaunchBoxFromZip } from "./import";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, "../../..");

const DOWNLOAD_URL = "https://gamesdb.launchbox-app.com/Metadata.zip";

function resolveFromRoot(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  return path.isAbsolute(value) ? value : path.resolve(projectRoot, value);
}

const zipPath = resolveFromRoot(
  process.env.LAUNCHBOX_ZIP,
  path.join(projectRoot, "data", "launchbox", "Metadata.zip"),
);
const dbPath = resolveFromRoot(
  process.env.LAUNCHBOX_DB_PATH,
  path.join(projectRoot, "data", "launchbox", "launchbox.db"),
);
const refresh = process.argv.includes("--refresh");

function looksLikeZip(filePath: string): boolean {
  if (!existsSync(filePath)) return false;
  try {
    return statSync(filePath).size > 1_000_000;
  } catch {
    return false;
  }
}

async function downloadZip(destination: string): Promise<void> {
  console.log(`Descarregant ${DOWNLOAD_URL} ...`);
  const response = await fetch(DOWNLOAD_URL, {
    headers: { "User-Agent": "videogames-manager/0.1" },
  });
  if (!response.ok || !response.body) {
    throw new Error(`Descàrrega fallida: HTTP ${response.status}`);
  }

  mkdirSync(path.dirname(destination), { recursive: true });
  const temp = `${destination}.part`;
  await pipeline(
    Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
    createWriteStream(temp),
  );
  renameSync(temp, destination);
  console.log(`Descarregat: ${destination} (${(statSync(destination).size / 1024 / 1024).toFixed(1)} MB)`);
}

async function main(): Promise<void> {
  if (refresh || !looksLikeZip(zipPath)) {
    await downloadZip(zipPath);
  } else {
    console.log(
      `Utilitzant el ZIP existent: ${zipPath} (${(statSync(zipPath).size / 1024 / 1024).toFixed(1)} MB). Fes servir --refresh per tornar-lo a baixar.`,
    );
  }

  console.log("Important Metadata.xml a SQLite (pot trigar mig minut)...");
  let lastReport = Date.now();
  const stats = await importLaunchBoxFromZip(zipPath, dbPath, {
    onProgress: (progress) => {
      if (Date.now() - lastReport > 2_000) {
        lastReport = Date.now();
        console.log(
          `  ${progress.games.toLocaleString("ca-ES")} jocs, ${progress.alternateNames.toLocaleString("ca-ES")} noms alternatius, ${progress.covers.toLocaleString("ca-ES")} portades`,
        );
      }
    },
  });

  console.log(
    `Catàleg importat a ${dbPath}: ${stats.games.toLocaleString("ca-ES")} jocs, ${stats.alternateNames.toLocaleString("ca-ES")} noms alternatius, ${stats.covers.toLocaleString("ca-ES")} portades.`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
