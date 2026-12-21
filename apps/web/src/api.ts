export type Ownership = "physical" | "digital";
export type ItemStatus = "owned" | "playing" | "completed" | "wishlist";

export type UserRole = "user" | "admin";

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  libraryPublic: boolean;
  shareSlug: string | null;
  createdAt: string;
}

export interface Game {
  id: string;
  name: string;
  summary: string | null;
  coverUrl: string | null;
  igdbId: number | null;
  launchboxId: number | null;
  metadataSource: string | null;
  developer: string | null;
  publisher: string | null;
  genres: string[];
  releaseDate: string | null;
  esrb: string | null;
}

export interface Product {
  id: string;
  gtin: string;
  code: string;
  format: string;
  title: string;
  platform: string | null;
  region: string | null;
  edition: string | null;
  source: string;
  confidence: number;
  verified: boolean;
}

export interface LibraryItem {
  id: string;
  platform: string;
  ownership: Ownership;
  status: ItemStatus;
  region: string | null;
  condition: string | null;
  notes: string | null;
  acquiredAt: string | null;
  createdAt: string;
  updatedAt: string;
  estimatedValueCents: number | null;
  game: Game;
  product: Product | null;
}

export interface WishlistItem {
  id: string;
  platform: string;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  game: Game;
  product: Product | null;
}

export interface WishlistGroup {
  platform: string;
  items: WishlistItem[];
}

export interface WishlistResponse {
  items: WishlistItem[];
  groups: WishlistGroup[];
}

export interface ShareSettings {
  public: boolean;
  slug: string | null;
}

export interface ValuationSummary {
  configured: boolean;
  source: string | null;
  currency: string;
  totalCents: number;
  totalPhysicalItems: number;
  valuedItems: number;
  unvaluedItems: number;
  updatedAt: string | null;
}

export type RegistrationMode = "open" | "invite" | "closed";

export interface Invitation {
  id: string;
  token: string;
  note: string | null;
  createdAt: string;
  usedAt: string | null;
  usedByEmail: string | null;
  status: "active" | "used";
}

export interface PriceSummary {
  count: number;
  platforms: string[];
  latestPriceDate: string | null;
  lastImport: {
    filename: string;
    totalRows: number;
    importedRows: number;
    skippedRows: number;
    createdAt: string;
  } | null;
}

export interface PriceImportErrorDetail {
  line: number;
  message: string;
}

export interface PriceImportResult {
  importedRows: number;
  skippedRows: number;
  totalRows: number;
  matchedRows: number;
  reviewRows: number;
  errors: PriceImportErrorDetail[];
  summary: PriceSummary;
}

export type PriceMatchStatus = "exact" | "alias" | "fuzzy" | "manual" | "unmatched";

export interface PriceMatchItem {
  id: string;
  title: string;
  platform: string;
  priceDate: string | null;
  looseCents: number | null;
  completeCents: number | null;
  newCents: number | null;
  matchStatus: PriceMatchStatus;
  matchScore: number | null;
  matchedTitle: string | null;
  matchedPlatform: string | null;
  resolvedSource: string | null;
  resolvedExternalId: string | null;
  resolvedGameId: string | null;
  resolutionUpdatedAt: string | null;
}

export interface PriceMatchList {
  items: PriceMatchItem[];
  counts: Record<PriceMatchStatus, number>;
}

export interface PublicProduct {
  id: string;
  gtin: string;
  code: string;
  format: string;
  title: string;
  platform: string | null;
  region: string | null;
  edition: string | null;
  verified: boolean;
}

export interface PublicLibraryItem {
  id: string;
  platform: string;
  ownership: Ownership;
  status: ItemStatus;
  region: string | null;
  condition: string | null;
  createdAt: string;
  estimatedValueCents: number | null;
  game: Game;
  product: PublicProduct | null;
}

export interface PublicLibrary {
  owner: { name: string };
  slug: string;
  items: PublicLibraryItem[];
  platformTotals: Record<string, number>;
}

export interface GameMetadataCandidate {
  source: string;
  externalId: string;
  name: string;
  summary: string | null;
  coverUrl: string | null;
  releaseDate: string | null;
  developer: string | null;
  publisher: string | null;
  genres: string[];
  platforms: string[];
  esrb?: string | null;
}

export interface TitleCodeInfo {
  code: string;
  normalizedCode: string;
  platform: string | null;
  region: string | null;
  releaseYear: number | null;
  source: string;
  gameId: string;
}

export interface LookupSuccess {
  found: true;
  kind: "barcode" | "title_code";
  code: string;
  normalizedCode?: string | null;
  gtin: string | null;
  format: string;
  cached: boolean;
  source: string;
  confidence: number;
  verified: boolean;
  product: Product | null;
  game: Game;
  titleCode: TitleCodeInfo | null;
}

export interface LookupNotFound {
  found: false;
  kind?: "barcode" | "title_code";
  code: string;
  gtin: string | null;
  format: string;
  cached: boolean;
}

export type LookupResult = LookupSuccess | LookupNotFound;

export class ApiError extends Error {
  status: number;
  code?: string;
  data: any;

  constructor(message: string, status: number, code?: string, data: any = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

// Remove tokens stored by older versions. Sessions now live in an HttpOnly
// cookie and are never accessible to JavaScript.
if (typeof window !== "undefined") {
  try {
    window.localStorage.removeItem("vgm.token");
  } catch {
    // Ignore unavailable localStorage.
  }
}

import { apiUrl } from "./runtimeConfig";
import { translateText } from "./i18n";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      ...init,
      headers,
      credentials: "include",
    });
  } catch {
    throw new ApiError(translateText("No s'ha pogut connectar amb l'API. Està en marxa?"), 0);
  }

  const text = await response.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && !path.startsWith("/auth/")) {
      window.dispatchEvent(new Event("vgm:unauthorized"));
    }
    const rawMessage =
      (data && typeof data === "object" && typeof data.message === "string" && data.message) ||
      `Error ${response.status}`;
    const message = translateText(rawMessage);
    throw new ApiError(message, response.status, data?.error, data);
  }

  return data as T;
}

export interface AddByCodeInput {
  code: string;
  ownership: Ownership;
  condition?: string;
  notes?: string;
  platform?: string;
  region?: string;
}

export interface AddManualInput {
  title: string;
  code?: string;
  platform?: string;
  ownership: Ownership;
  condition?: string;
  notes?: string;
  region?: string;
  edition?: string;
}

export const api = {
  register(input: { email: string; password: string; name?: string; invite?: string }) {
    return request<{ user: User }>("/auth/register", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  registrationMode() {
    return request<{ mode: RegistrationMode }>("/auth/registration");
  },

  login(input: { email: string; password: string }) {
    return request<{ user: User }>("/auth/login", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  me() {
    return request<{ user: User }>("/auth/me");
  },

  logout() {
    return request<{ ok: true }>("/auth/logout", { method: "POST" });
  },

  async lookup(code: string): Promise<LookupResult> {
    try {
      return await request<LookupSuccess>(`/lookup/${encodeURIComponent(code)}`);
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 404 &&
        error.code === "LOOKUP_NOT_FOUND" &&
        error.data
      ) {
        const data = error.data;
        return {
          found: false,
          kind: data.kind === "title_code" ? "title_code" : "barcode",
          code: typeof data.code === "string" ? data.code : code,
          gtin: typeof data.gtin === "string" ? data.gtin : null,
          format: typeof data.format === "string" ? data.format : "",
          cached: Boolean(data.cached),
        };
      }
      throw error;
    }
  },

  searchGames(query: string, platform?: string) {
    const params = new URLSearchParams({ q: query, limit: "8" });
    if (platform) params.set("platform", platform);
    return request<{ results: GameMetadataCandidate[]; source: string | null }>(
      `/search?${params.toString()}`,
    );
  },

  addByMetadata(input: {
    candidate: GameMetadataCandidate;
    platform?: string;
    ownership: Ownership;
    condition?: string;
    notes?: string;
    region?: string;
  }) {
    return request<{ item: LibraryItem }>("/library/items/metadata", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  listLibrary() {
    return request<{ items: LibraryItem[]; platformTotals: Record<string, number> }>("/library");
  },

  libraryValuation() {
    return request<ValuationSummary>("/library/valuation");
  },

  addByCode(input: AddByCodeInput) {
    return request<{ item: LibraryItem }>("/library/items", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  addManual(input: AddManualInput) {
    return request<{ item: LibraryItem }>("/library/items/manual", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateItem(
    id: string,
    input: {
      title?: string;
      platform?: string;
      ownership?: Ownership;
      status?: ItemStatus;
      region?: string | null;
      condition?: string | null;
      notes?: string | null;
    },
  ) {
    return request<{ item: LibraryItem }>(`/library/items/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  deleteItem(id: string) {
    return request<{ ok: true }>(`/library/items/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  listWishlist() {
    return request<WishlistResponse>("/wishlist");
  },

  addWishlistByCode(input: { code: string; platform?: string; notes?: string }) {
    return request<{ item: WishlistItem }>("/wishlist/items", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  addWishlistManual(input: {
    title: string;
    code?: string;
    platform?: string;
    notes?: string;
  }) {
    return request<{ item: WishlistItem }>("/wishlist/items/manual", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  addWishlistByMetadata(input: {
    candidate: GameMetadataCandidate;
    platform?: string;
    notes?: string;
  }) {
    return request<{ item: WishlistItem }>("/wishlist/items/metadata", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateWishlistItem(
    id: string,
    input: { title?: string; platform?: string; notes?: string | null },
  ) {
    return request<{ item: WishlistItem }>(`/wishlist/items/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  deleteWishlistItem(id: string) {
    return request<{ ok: true }>(`/wishlist/items/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  acquireWishlistItem(
    id: string,
    input: { ownership?: Ownership; condition?: string; notes?: string; region?: string } = {},
  ) {
    return request<{ item: LibraryItem }>(
      `/wishlist/items/${encodeURIComponent(id)}/acquire`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
  },

  getShare() {
    return request<ShareSettings>("/share");
  },

  updateShare(input: { public: boolean; slug?: string }) {
    return request<ShareSettings>("/share", {
      method: "PUT",
      body: JSON.stringify(input),
    });
  },

  publicLibrary(slug: string) {
    return request<PublicLibrary>(`/public/libraries/${encodeURIComponent(slug)}`);
  },

  publicLibraryValuation(slug: string) {
    return request<ValuationSummary>(
      `/public/libraries/${encodeURIComponent(slug)}/valuation`,
    );
  },

  adminRegistration() {
    return request<{ mode: RegistrationMode }>("/admin/registration");
  },

  updateAdminRegistration(mode: RegistrationMode) {
    return request<{ mode: RegistrationMode }>("/admin/registration", {
      method: "PUT",
      body: JSON.stringify({ mode }),
    });
  },

  adminInvitations() {
    return request<{ mode: RegistrationMode; invitations: Invitation[] }>(
      "/admin/invitations",
    );
  },

  createInvitation(note?: string) {
    return request<{ invitation: Invitation }>("/admin/invitations", {
      method: "POST",
      body: JSON.stringify(note ? { note } : {}),
    });
  },

  deleteInvitation(id: string) {
    return request<{ ok: true }>(`/admin/invitations/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  adminPrices() {
    return request<{ summary: PriceSummary }>("/admin/prices");
  },

  uploadPrices(filename: string, csv: string) {
    return request<PriceImportResult>("/admin/prices", {
      method: "POST",
      body: JSON.stringify({ filename, csv }),
    });
  },

  clearPrices() {
    return request<{ summary: PriceSummary }>("/admin/prices", {
      method: "DELETE",
    });
  },

  adminPriceMatches(status: "review" | "all" = "review", limit = 100) {
    const params = new URLSearchParams({ status, limit: String(limit) });
    return request<PriceMatchList>(`/admin/prices/matches?${params.toString()}`);
  },

  setPriceMatch(id: string, documentId: string, saveAlias = true) {
    return request<{ entry: PriceMatchItem; summary: PriceSummary }>(
      `/admin/prices/${encodeURIComponent(id)}/match`,
      {
        method: "PUT",
        body: JSON.stringify({ documentId, saveAlias }),
      },
    );
  },
};
