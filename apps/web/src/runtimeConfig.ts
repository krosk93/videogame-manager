declare global {
  interface Window {
    __VGM_CONFIG__?: { apiBaseUrl?: string };
  }
}

function normalizeBaseUrl(value: string | undefined): string {
  if (!value) return "";
  return value.trim().replace(/\/+$/, "");
}

/**
 * Runtime API base URL injected by /config.js.
 * Empty string = same-origin, i.e. requests go to "/api/..." (default behind
 * the web container's nginx proxy).
 */
export const apiBaseUrl = normalizeBaseUrl(
  typeof window !== "undefined" ? window.__VGM_CONFIG__?.apiBaseUrl : "",
);

export function apiUrl(path: string): string {
  return `${apiBaseUrl}${path}`;
}
