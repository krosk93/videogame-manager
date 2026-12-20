import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  canonicalizePlatform,
  ProviderUnavailableError,
  scorePriceChartingCandidate,
  type GamePriceLookupInput,
  type GamePriceProvider,
  type GamePriceQuote,
} from "@vgm/providers";

export interface PriceChartingScraperOptions {
  /** Explicit Chrome/Chromium binary; otherwise auto-detected. */
  chromePath?: string;
  /** Page load + Cloudflare challenge timeout. Default 45 s. */
  timeoutMs?: number;
  /** Minimum delay between search page navigations. Default 2.5 s. */
  minIntervalMs?: number;
  /** Close the browser after this idle period. Default 120 s. */
  idleCloseMs?: number;
  /** Run Chrome headless (Cloudflare often blocks this; default false). */
  headless?: boolean;
  /** Force xvfb-run on Linux; defaults to true when DISPLAY is missing. */
  xvfb?: boolean;
  /** Optional persistent Chrome profile directory; default temporary profile. */
  userDataDir?: string;
}

interface ScrapedRow {
  id: string;
  productName: string;
  consoleName: string;
  usedText: string;
  cibText: string;
  newText: string;
  url: string;
}

interface CdpResponse {
  id?: number;
  result?: Record<string, unknown>;
  error?: { message?: string };
}

const PRICE_CHARTING_SEARCH_BASE = "https://www.pricecharting.com/search-products";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parsePriceCents(text: string): number | null {
  const match = /\d[\d,]*(?:\.\d+)?/.exec(text);
  if (!match) return null;
  const amount = Number(match[0].replace(/,/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return Math.round(amount * 100);
}

export function findChromeExecutable(preferred?: string): string | null {
  const candidates = [
    preferred,
    process.env.PRICE_SCRAPER_CHROME_PATH,
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/snap/bin/chromium",
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return null;
}

function quoteFromRow(row: ScrapedRow, scrapedUrl: string): GamePriceQuote | null {
  const loosePriceCents = parsePriceCents(row.usedText);
  const cibPriceCents = parsePriceCents(row.cibText);
  const newPriceCents = parsePriceCents(row.newText);
  if (
    loosePriceCents === null &&
    cibPriceCents === null &&
    newPriceCents === null
  ) {
    return null;
  }
  return {
    source: "pricecharting",
    productId: /^\d+$/.test(row.id) ? row.id : row.url || row.id,
    productName: row.productName,
    consoleName: row.consoleName,
    loosePriceCents,
    cibPriceCents,
    newPriceCents,
    currency: "USD",
    raw: {
      scraped: true,
      scrapedUrl,
      productUrl: row.url || null,
      prices: {
        used: row.usedText,
        cib: row.cibText,
        new: row.newText,
      },
    },
  };
}

/**
 * Community-style PriceCharting scraper (no paid API token).
 *
 * PriceCharting blocks plain HTTP clients and headless Chrome with a Cloudflare
 * browser challenge, so this launches a real Chrome/Chromium window positioned
 * off-screen (under xvfb-run on displayless Linux), reuses the browser across
 * looks and scrapes the public search results table via the Chrome DevTools
 * Protocol. No external npm dependency or HTML parser is required.
 */
export function createPriceChartingScraperProvider(
  options: PriceChartingScraperOptions = {},
): GamePriceProvider {
  const timeoutMs = options.timeoutMs ?? 45_000;
  const minIntervalMs = options.minIntervalMs ?? 2_500;
  const idleCloseMs = options.idleCloseMs ?? 120_000;

  let child: ChildProcess | null = null;
  let profileDir: string | null = null;
  let ws: WebSocket | null = null;
  let starting: Promise<void> | null = null;
  let idleTimer: NodeJS.Timeout | null = null;
  let nextRequestAt = 0;
  let nextMessageId = 0;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();

  function clearIdleTimer(): void {
    if (!idleTimer) return;
    clearTimeout(idleTimer);
    idleTimer = null;
  }

  function scheduleIdleClose(): void {
    clearIdleTimer();
    if (idleCloseMs <= 0) return;
    idleTimer = setTimeout(() => {
      void stopBrowser();
    }, idleCloseMs);
    idleTimer.unref?.();
  }

  function rejectPending(error: Error): void {
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  }

  function send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("Chrome CDP no connectat"));
    }
    const id = ++nextMessageId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      try {
        ws!.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  async function evaluate<T>(expression: string): Promise<T> {
    const response = (await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })) as {
      result?: { value?: T; description?: string };
      exceptionDetails?: { text?: string };
    };
    if (response.exceptionDetails) {
      throw new Error(response.exceptionDetails.text ?? "Error avaluant la pàgina");
    }
    return response.result?.value as T;
  }

  async function stopBrowser(): Promise<void> {
    clearIdleTimer();
    rejectPending(new Error("Chrome CDP tancat"));
    const socket = ws;
    ws = null;
    if (socket) {
      try {
        socket.close();
      } catch {
        // Ignore close errors.
      }
    }
    const proc = child;
    child = null;
    if (proc && proc.pid && proc.exitCode === null) {
      try {
        if (process.platform !== "win32") process.kill(-proc.pid, "SIGTERM");
        else proc.kill("SIGTERM");
      } catch {
        try {
          proc.kill("SIGTERM");
        } catch {
          // Already gone.
        }
      }
      await Promise.race([once(proc, "exit").catch(() => undefined), sleep(1_500)]);
      if (proc.exitCode === null) {
        try {
          if (process.platform !== "win32" && proc.pid) process.kill(-proc.pid, "SIGKILL");
          else proc.kill("SIGKILL");
        } catch {
          // Already gone.
        }
      }
    }
    if (profileDir) {
      if (!options.userDataDir) {
        try {
          rmSync(profileDir, { recursive: true, force: true });
        } catch {
          // Best-effort cleanup.
        }
      }
      profileDir = null;
    }
  }

  async function startBrowser(): Promise<void> {
    await stopBrowser();
    const chromePath = findChromeExecutable(options.chromePath);
    if (!chromePath) {
      throw new ProviderUnavailableError(
        "PriceCharting scraper: no s'ha trobat Chrome/Chromium (configura PRICE_SCRAPER_CHROME_PATH)",
      );
    }

    profileDir = options.userDataDir
      ? options.userDataDir
      : mkdtempSync(path.join(os.tmpdir(), "vgm-pricecharting-"));
    mkdirSync(profileDir, { recursive: true });
    try {
      rmSync(path.join(profileDir, "DevToolsActivePort"), { force: true });
    } catch {
      // Ignore.
    }

    const chromeArgs = [
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      "--disable-extensions",
      "--disable-default-apps",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--no-sandbox",
      "--disable-blink-features=AutomationControlled",
      "--window-size=1280,900",
      "--window-position=-2400,-2400",
      "about:blank",
    ];
    if (options.headless) chromeArgs.unshift("--headless=new");

    const useXvfb =
      options.xvfb ?? (process.platform === "linux" && !process.env.DISPLAY);
    const command = useXvfb ? "xvfb-run" : chromePath;
    const args = useXvfb
      ? ["-a", "-s", "-screen 0 1280x900x24", chromePath, ...chromeArgs]
      : chromeArgs;

    const proc = spawn(command, args, {
      stdio: "ignore",
      detached: process.platform !== "win32",
    });
    child = proc;
    let spawnError = false;
    proc.once("exit", () => {
      if (child === proc) {
        child = null;
        ws = null;
        rejectPending(new Error("Chrome s'ha tancat"));
      }
    });
    proc.once("error", () => {
      spawnError = true;
      if (child === proc) {
        child = null;
      }
    });

    const portFile = path.join(profileDir, "DevToolsActivePort");
    const deadline = Date.now() + 20_000;
    let port: string | null = null;
    while (Date.now() < deadline) {
      if (existsSync(portFile)) {
        const lines = readFileSync(portFile, "utf8").trim().split(/\r?\n/);
        if (lines[0]) {
          port = lines[0];
          break;
        }
      }
      if (spawnError || proc.exitCode !== null) break;
      await sleep(150);
    }
    if (!port) {
      await stopBrowser();
      throw new ProviderUnavailableError("PriceCharting scraper: Chrome no ha arrencat");
    }

    let target: { webSocketDebuggerUrl?: string } | null = null;
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, {
          method: "PUT",
        });
        if (response.ok) {
          target = (await response.json()) as { webSocketDebuggerUrl?: string };
          break;
        }
      } catch {
        // Chrome still starting; retry.
      }
      await sleep(250);
    }
    if (!target?.webSocketDebuggerUrl) {
      await stopBrowser();
      throw new ProviderUnavailableError("PriceCharting scraper: no s'ha pogut obrir una pestanya");
    }

    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timeout connectant al CDP")), 10_000);
      socket.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      });
      socket.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("Error connectant al CDP"));
      });
    });
    ws = socket;
    socket.addEventListener("message", (event) => {
      try {
        const message = JSON.parse(String(event.data)) as CdpResponse;
        if (typeof message.id !== "number") return;
        const request = pending.get(message.id);
        if (!request) return;
        pending.delete(message.id);
        if (message.error) {
          request.reject(new Error(message.error.message ?? "Error CDP"));
        } else {
          request.resolve(message.result ?? {});
        }
      } catch {
        // Ignore malformed messages.
      }
    });
    socket.addEventListener("close", () => {
      if (ws === socket) ws = null;
      rejectPending(new Error("Chrome CDP desconnectat"));
    });

    await send("Page.enable");
    await send("Runtime.enable");
  }

  async function ensureBrowser(): Promise<void> {
    if (ws && ws.readyState === WebSocket.OPEN && child && child.exitCode === null) return;
    if (!starting) {
      starting = startBrowser().finally(() => {
        starting = null;
      });
    }
    await starting;
  }

  async function navigateAndExtract(url: string): Promise<ScrapedRow[]> {
    await send("Page.navigate", { url });
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      await sleep(500);
      let state:
        | {
            href: string;
            title: string;
            rows: number;
            ready: string;
            challenge: boolean;
          }
        | undefined;
      try {
        state = await evaluate<{
          href: string;
          title: string;
          rows: number;
          ready: string;
          challenge: boolean;
        }>(`(() => {
          const title = document.title || "";
          const body = document.body ? document.body.innerText.slice(0, 2000) : "";
          return {
            href: location.href,
            title,
            rows: document.querySelectorAll("table tr").length,
            ready: document.readyState,
            challenge:
              title.includes("Just a moment") ||
              body.includes("Performing security verification") ||
              body.includes("Verifying you are human"),
          };
        })()`);
      } catch {
        continue;
      }
      if (!state || state.challenge) continue;
      if (state.href !== url && !state.href.includes("/game/")) continue;
      if (state.ready !== "complete" || state.rows === 0) continue;

      const rows = await evaluate<ScrapedRow[]>(`(() => {
        const text = (root, selector) => {
          const el = root.querySelector(selector);
          return el ? el.innerText.trim() : "";
        };
        return Array.from(document.querySelectorAll("table tr"))
          .map((tr) => {
            const titleCell = tr.querySelector("td.title");
            if (!titleCell) return null;
            const titleLink = titleCell.querySelector("a");
            const imageLink = tr.querySelector("td.image a");
            const consoleCell = tr.querySelector("td.console");
            return {
              id:
                (titleLink && titleLink.getAttribute("title")) ||
                (imageLink && imageLink.getAttribute("title")) ||
                "",
              productName: titleCell.innerText.trim(),
              consoleName: consoleCell ? consoleCell.innerText.trim() : "",
              usedText: text(tr, "td.used_price"),
              cibText: text(tr, "td.cib_price"),
              newText: text(tr, "td.new_price"),
              url: (titleLink && titleLink.getAttribute("href")) || "",
            };
          })
          .filter(Boolean);
      })()`);
      return Array.isArray(rows) ? rows : [];
    }

    throw new ProviderUnavailableError(
      "PriceCharting scraper: temps d'espera exhaurit (repte Cloudflare o pàgina no carregada)",
    );
  }

  return {
    name: "pricecharting",

    async lookup(input: GamePriceLookupInput): Promise<GamePriceQuote | null> {
      clearIdleTimer();
      try {
        const now = Date.now();
        const waitMs = nextRequestAt - now;
        if (waitMs > 0) await sleep(waitMs);
        nextRequestAt = Date.now() + minIntervalMs;

        await ensureBrowser();
        const platform = canonicalizePlatform(input.platform) ?? input.platform;
        const query = `${input.title} ${platform}`.trim();
        const url = `${PRICE_CHARTING_SEARCH_BASE}?q=${encodeURIComponent(query)}&type=prices`;
        const rows = await navigateAndExtract(url);

        const ranked = rows
          .map((row) => ({
            row,
            score: scorePriceChartingCandidate(
              {
                id: row.id || row.url,
                productName: row.productName,
                consoleName: row.consoleName,
              },
              { ...input, platform },
            ),
          }))
          .filter(
            (entry): entry is { row: ScrapedRow; score: number } => entry.score !== null,
          )
          .sort((a, b) => b.score - a.score);

        for (const entry of ranked) {
          const quote = quoteFromRow(entry.row, url);
          if (quote) return quote;
        }
        return null;
      } catch (error) {
        if (error instanceof ProviderUnavailableError) throw error;
        throw new ProviderUnavailableError("PriceCharting scraper ha fallat", { cause: error });
      } finally {
        scheduleIdleClose();
      }
    },

    async close(): Promise<void> {
      await stopBrowser();
    },
  };
}
