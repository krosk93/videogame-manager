declare global {
  interface Window {
    __VGM_CONFIG__?: { apiBaseUrl?: string };
  }
}

function normalizeBaseUrl(value: string | undefined): string {
  // No runtime config at all -> default public path.
  if (value === undefined) return "/api";
  const trimmed = value.trim();
  if (!trimmed || trimmed === "/") return "";
  return trimmed.replace(/\/+$/, "");
}

/**
 * Runtime API base URL injected by /config.js.
 * Default "/api": requests go to "/api/..." and the reverse proxy strips the
 * prefix before forwarding to the API (which serves routes at "/").
 * Empty string = API served directly at the origin root.
 */
export const apiBaseUrl = normalizeBaseUrl(
  typeof window !== "undefined" ? window.__VGM_CONFIG__?.apiBaseUrl : "",
);

export function apiUrl(path: string): string {
  return `${apiBaseUrl}${path}`;
}
