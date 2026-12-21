export type AppRoute =
  | { name: "home"; path: "/" }
  | { name: "library"; path: "/library" }
  | { name: "wishlist"; path: "/wishlist" }
  | { name: "share"; path: "/share" }
  | { name: "admin"; path: "/admin" }
  | { name: "register"; path: "/register"; invite: string | null }
  | { name: "public"; slug: string };

export type RouteUser = { role: "user" | "admin" };

export const AUTHENTICATED_PATHS = ["/", "/library", "/wishlist", "/share", "/admin"] as const;

function normalizePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed || "/";
}

function inviteFromSearch(search: string): string | null {
  const raw = search.startsWith("?") ? search.slice(1) : search;
  if (!raw) return null;
  const token = new URLSearchParams(raw).get("invite");
  const trimmed = token?.trim();
  return trimmed ? trimmed : null;
}

export function parseAppRoute(pathname: string, search: string): AppRoute | null {
  const path = normalizePath(pathname);
  if (path === "/") return { name: "home", path: "/" };
  if (path === "/library") return { name: "library", path: "/library" };
  if (path === "/wishlist") return { name: "wishlist", path: "/wishlist" };
  if (path === "/share") return { name: "share", path: "/share" };
  if (path === "/admin") return { name: "admin", path: "/admin" };
  if (path === "/register") {
    return { name: "register", path: "/register", invite: inviteFromSearch(search) };
  }
  const publicMatch = path.match(/^\/u\/([^/]+)$/);
  if (publicMatch) {
    try {
      const slug = decodeURIComponent(publicMatch[1]!);
      if (!slug) return null;
      return { name: "public", slug };
    } catch {
      return null;
    }
  }
  return null;
}

export function routePath(route: AppRoute): string {
  if (route.name === "public") return `/u/${encodeURIComponent(route.slug)}`;
  if (route.name === "register") {
    return route.invite
      ? `/register?invite=${encodeURIComponent(route.invite)}`
      : route.path;
  }
  return route.path;
}

/**
 * Only known internal sections are accepted as post-login destinations.
 * External URLs, protocol-relative URLs, unknown paths and auth routes are rejected.
 */
export function safeReturnDestination(value: string | null | undefined): string | null {
  const raw = value?.trim();
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("?") || raw.includes("#")) {
    return null;
  }
  const parsed = parseAppRoute(raw, "");
  if (!parsed) return null;
  if (parsed.name === "public" || parsed.name === "register") return null;
  if ((AUTHENTICATED_PATHS as readonly string[]).includes(parsed.path)) return parsed.path;
  return null;
}

export type RouteDecision =
  | {
      kind: "render";
      view: "public" | "register" | "home" | "library" | "wishlist" | "share" | "admin";
      invite: string | null;
    }
  | {
      kind: "auth";
      initialRegister: boolean;
      invite: string | null;
      returnTo: string | null;
    }
  | { kind: "redirect"; to: string };

export function guardRoute(route: AppRoute, user: RouteUser | null): RouteDecision {
  if (route.name === "public") {
    return { kind: "render", view: "public", invite: null };
  }
  if (route.name === "register") {
    if (user) return { kind: "redirect", to: "/" };
    return { kind: "render", view: "register", invite: route.invite };
  }
  if (!user) {
    return {
      kind: "auth",
      initialRegister: false,
      invite: null,
      returnTo: route.path,
    };
  }
  if (route.name === "admin") {
    if (user.role !== "admin") return { kind: "redirect", to: "/" };
    return { kind: "render", view: "admin", invite: null };
  }
  return { kind: "render", view: route.name, invite: null };
}
