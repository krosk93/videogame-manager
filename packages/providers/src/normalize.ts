export type CodeFormat = "ean8" | "upca" | "ean13" | "gtin14";

export interface NormalizedCode {
  /** Trimmed user input. */
  input: string;
  /** Normalized digits in their original commercial format (12 for UPC-A, 13 for EAN-13...). */
  code: string;
  /** Canonical GTIN-14, zero-padded. Used as the global cache key. */
  gtin: string;
  format: CodeFormat;
}

export class InvalidBarcodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidBarcodeError";
  }
}

/**
 * GS1 mod-10 check digit. Weights alternate 3,1 starting from the rightmost
 * payload digit.
 */
export function computeGtinCheckDigit(payload: string): number {
  let sum = 0;
  let weight = 3;
  for (let i = payload.length - 1; i >= 0; i--) {
    sum += Number(payload[i]) * weight;
    weight = weight === 3 ? 1 : 3;
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidGtin(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  if (![8, 12, 13, 14].includes(digits.length)) return false;
  const payload = digits.slice(0, -1);
  const check = Number(digits.at(-1));
  return computeGtinCheckDigit(payload) === check;
}

export function normalizeCode(raw: string): NormalizedCode {
  const trimmed = raw.trim();
  const cleaned = trimmed.replace(/[\s-]/g, "");

  if (!/^\d+$/.test(cleaned)) {
    throw new InvalidBarcodeError("El codi ha de contenir només dígits");
  }

  let format: CodeFormat;
  if (cleaned.length === 8) format = "ean8";
  else if (cleaned.length === 12) format = "upca";
  else if (cleaned.length === 13) format = "ean13";
  else if (cleaned.length === 14) format = "gtin14";
  else throw new InvalidBarcodeError("Format no suportat: cal EAN-8, UPC-A, EAN-13 o GTIN-14");

  if (!isValidGtin(cleaned)) {
    throw new InvalidBarcodeError("Dígit de control invàlid");
  }

  const gtin = cleaned.padStart(14, "0");
  const code = cleaned;

  return { input: trimmed, code, gtin, format };
}

/** UPCitemdb accepts the original UPC/EAN form; derive it from the canonical GTIN-14. */
export function gtinToUpcItemDbCode(normalized: NormalizedCode): string {
  if (normalized.format !== "gtin14") return normalized.code;
  // UPC-A padded to GTIN-14 starts with 00; EAN-13 starts with a single 0.
  return normalized.gtin.startsWith("00") ? normalized.gtin.slice(2) : normalized.gtin.slice(1);
}

const PLATFORM_PATTERNS: Array<[RegExp, string]> = [
  [/\b(playstation\s*5|ps5)\b/i, "PlayStation 5"],
  [/\b(playstation\s*4|ps4)\b/i, "PlayStation 4"],
  [/\b(playstation\s*3|ps3)\b/i, "PlayStation 3"],
  [/\b(playstation\s*2|ps2)\b/i, "PlayStation 2"],
  [/\b(playstation|ps1|psx)\b/i, "PlayStation"],
  [/\bxbox\s*series\b/i, "Xbox Series X|S"],
  [/\bxbox\s*one\b/i, "Xbox One"],
  [/\bxbox\s*360\b/i, "Xbox 360"],
  [/\b(nintendo\s*switch\s*2|switch\s*2)\b/i, "Nintendo Switch 2"],
  [/\b(nintendo\s*switch|switch)\b/i, "Nintendo Switch"],
  [/\bwii\s*u\b/i, "Wii U"],
  [/\bwii\b/i, "Wii"],
  [/\b(nintendo\s*3ds|3ds)\b/i, "Nintendo 3DS"],
  [/\b(pc|windows)\b/i, "PC"],
];

export function inferPlatformFromTitle(title: string): string | undefined {
  for (const [pattern, platform] of PLATFORM_PATTERNS) {
    if (pattern.test(title)) return platform;
  }
  return undefined;
}

/**
 * Produces a cleaner title for metadata searches (IGDB):
 * removes parenthetical/bracketed tags and trailing platform tokens, while
 * keeping platform words that are part of the actual title.
 */
export function cleanGameTitleForSearch(title: string): string {
  let cleaned = title.replace(/\([^)]*\)?|\[[^\]]*\]?/g, " ").replace(/\s+/g, " ").trim();

  const trailingPlatform =
    /(?:[\s\-–—:|,]+)(?:ps[1-5]|playstation(?:\s*\d)?|xbox(?:\s*(?:360|one|series\s*x\|?s?))?|nintendo\s*switch(?:\s*2)?|switch(?:\s*2)?|wii\s*u?|3ds|pc(?:\s*dvd)?|windows)$/i;

  let previous = "";
  while (cleaned !== previous && cleaned.length > 0) {
    previous = cleaned;
    cleaned = cleaned.replace(trailingPlatform, "").trim();
  }

  return cleaned || title.trim();
}
