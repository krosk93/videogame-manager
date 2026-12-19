export class InvalidTitleCodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidTitleCodeError";
  }
}

/**
 * Normalizes a publisher/disc title code such as "SLES-53044", "SLES53044",
 * "SLES_530.44" or "SLES-53044/P" to its compact form "SLES53044".
 * Returns null when the input does not look like a title code.
 */
export function normalizeTitleCode(raw: string): string | null {
  let value = raw.trim().toUpperCase();
  if (!value) return null;

  // Strip variant suffixes such as "/P", "/ANZ-P" or "/ANZ".
  const slash = value.indexOf("/");
  if (slash !== -1) value = value.slice(0, slash);

  value = value.replace(/[\s._-]+/g, "");
  if (!/^[A-Z]{2,6}\d{3,7}$/.test(value)) return null;
  return value;
}

/** "SLES53044" -> "SLES-53044" */
export function formatTitleCode(normalized: string): string {
  const match = /^([A-Z]+)(\d+)$/.exec(normalized);
  return match ? `${match[1]}-${match[2]}` : normalized;
}

export function isTitleCode(raw: string): boolean {
  return normalizeTitleCode(raw) !== null;
}
