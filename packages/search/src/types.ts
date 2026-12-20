export interface SearchDocumentInput {
  id: string;
  source: string;
  externalId: string;
  gameId?: string | null;
  title: string;
  aliases?: string[];
  platform?: string | null;
  year?: number | null;
}

export interface SearchDocument {
  id: string;
  source: string;
  externalId: string;
  gameId: string | null;
  title: string;
  aliases: string[];
  platform: string | null;
  platformKey: string | null;
  year: number | null;
}

export type SearchMatchType = "exact" | "alias" | "fuzzy";

export interface SearchHit {
  document: SearchDocument;
  score: number;
  matchType: SearchMatchType;
  matchedAlias: string | null;
}

export interface SearchQueryOptions {
  platform?: string | null;
  sources?: string[];
  limit?: number;
  minScore?: number;
  /** Allow documents without a platform (local canonical games). Default true. */
  includePlatformless?: boolean;
}

export interface SearchIndex {
  readonly kind: string;
  upsertDocuments(documents: SearchDocumentInput[]): void;
  deleteDocuments(ids: string[]): void;
  clear(source?: string): void;
  getDocument(id: string): SearchDocument | null;
  listDocuments(options?: { source?: string; limit?: number }): SearchDocument[];
  count(source?: string): number;
  search(query: string, options?: SearchQueryOptions): SearchHit[];
}
