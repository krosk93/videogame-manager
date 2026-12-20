import { compactTitleKey, normalizeSearchTitle, searchTokens, stripEditionSuffix } from "./normalize";

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let previous = new Array<number>(b.length + 1);
  let current = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) previous[j] = j;

  for (let i = 1; i <= a.length; i++) {
    current[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(
        current[j - 1]! + 1,
        previous[j]! + 1,
        previous[j - 1]! + cost,
      );
    }
    const swap = previous;
    previous = current;
    current = swap;
  }
  return previous[b.length]!;
}

function levenshteinSimilarity(a: string, b: string): number {
  const maxLength = Math.max(a.length, b.length);
  if (maxLength === 0) return 0;
  return 1 - levenshteinDistance(a, b) / maxLength;
}

/** Jaro-Winkler similarity (0..1), tolerant to typos and transpositions. */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;

  const matchDistance = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aMatches = new Array<boolean>(a.length).fill(false);
  const bMatches = new Array<boolean>(b.length).fill(false);
  let matches = 0;

  for (let i = 0; i < a.length; i++) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(i + matchDistance + 1, b.length);
    for (let j = start; j < end; j++) {
      if (bMatches[j] || a[i] !== b[j]) continue;
      aMatches[i] = true;
      bMatches[j] = true;
      matches++;
      break;
    }
  }
  if (matches === 0) return 0;

  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aMatches[i]) continue;
    while (!bMatches[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }

  const jaro =
    (matches / a.length + matches / b.length + (matches - transpositions / 2) / matches) / 3;
  if (jaro < 0.7) return jaro;

  let prefix = 0;
  const maxPrefix = Math.min(4, a.length, b.length);
  while (prefix < maxPrefix && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

function tokenSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const coverage = (source: string[], target: string[]): number => {
    let total = 0;
    for (const token of source) {
      let best = 0;
      for (const candidate of target) {
        const left = compactTitleKey(token);
        const right = compactTitleKey(candidate);
        if (!left || !right) continue;
        const score =
          left === right
            ? 1
            : Math.max(levenshteinSimilarity(left, right), jaroWinkler(left, right) * 0.98);
        if (score > best) best = score;
      }
      total += best;
    }
    return total / source.length;
  };
  const aCoverage = coverage(a, b);
  const bCoverage = coverage(b, a);
  return aCoverage + bCoverage === 0
    ? 0
    : (2 * aCoverage * bCoverage) / (aCoverage + bCoverage);
}

const ROMAN_SEQUEL = /^(?:i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)$/;

function trailingRoman(tokens: string[]): string | null {
  const last = tokens.at(-1);
  return last && last.length <= 4 && ROMAN_SEQUEL.test(last) ? last : null;
}

/** Numeric tokens must agree: "FIFA 23" and "FIFA 24" are different games. */
function numericTokens(tokens: string[]): string[] {
  return tokens.filter((token) => /^\d+$/.test(token));
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export interface TitleMatchScore {
  score: number;
  kind: "exact" | "fuzzy";
}

/**
 * Similarity score in [0, 1] for two game titles. Punctuation, accents,
 * spacing and minor typos are tolerated; sequel numbers and roman numerals are
 * heavily penalized so different games don't collapse together.
 */
export function scoreTitlePair(query: string, candidate: string): TitleMatchScore {
  const qNorm = normalizeSearchTitle(query);
  const cNorm = normalizeSearchTitle(candidate);
  if (!qNorm || !cNorm) return { score: 0, kind: "fuzzy" };

  const qCompact = compactTitleKey(query);
  const cCompact = compactTitleKey(candidate);
  if (qCompact === cCompact || qNorm === cNorm) return { score: 1, kind: "exact" };

  const qEdition = stripEditionSuffix(qNorm);
  const cEdition = stripEditionSuffix(cNorm);
  if (qEdition && qEdition === cEdition && qEdition.length > 0) {
    return { score: 0.97, kind: "exact" };
  }

  const qTokens = searchTokens(query);
  const cTokens = searchTokens(candidate);
  const qNumbers = numericTokens(qTokens);
  const cNumbers = numericTokens(cTokens);
  if (!sameList(qNumbers, cNumbers)) {
    return { score: 0.35, kind: "fuzzy" };
  }
  const qRoman = trailingRoman(qTokens);
  const cRoman = trailingRoman(cTokens);
  if (qRoman !== cRoman) {
    return { score: 0.45, kind: "fuzzy" };
  }

  const lev = levenshteinSimilarity(qCompact, cCompact);
  const jw = jaroWinkler(qNorm, cNorm) * 0.95;
  const tokens = tokenSimilarity(qTokens, cTokens) * 0.97;

  let score = Math.max(lev, jw, tokens);

  // Containment with very different lengths (e.g. "Doom" vs "Doom Eternal")
  // should stay low; close variants (homebrew tags, subtitles) are fine.
  if (qCompact.includes(cCompact) || cCompact.includes(qCompact)) {
    const ratio = Math.min(qCompact.length, cCompact.length) / Math.max(qCompact.length, cCompact.length);
    if (ratio < 0.6) score = Math.min(score, 0.5 + ratio * 0.25);
    else score = Math.max(score, 0.75 + ratio * 0.2);
  }

  return { score: Math.max(0, Math.min(1, score)), kind: "fuzzy" };
}

export function scoreTitle(query: string, candidate: string): number {
  return scoreTitlePair(query, candidate).score;
}
