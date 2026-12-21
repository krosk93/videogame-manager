import { describe, expect, it } from "vitest";
import {
  guardRoute,
  parseAppRoute,
  routePath,
  safeReturnDestination,
  type AppRoute,
} from "../src/routes";

describe("parseAppRoute", () => {
  it("parses the authenticated sections and root", () => {
    expect(parseAppRoute("/", "")).toEqual({ name: "home", path: "/" });
    expect(parseAppRoute("/library", "")).toEqual({ name: "library", path: "/library" });
    expect(parseAppRoute("/wishlist/", "")).toEqual({ name: "wishlist", path: "/wishlist" });
    expect(parseAppRoute("/share", "")).toEqual({ name: "share", path: "/share" });
    expect(parseAppRoute("/admin", "")).toEqual({ name: "admin", path: "/admin" });
  });

  it("keeps invitation tokens and decodes public slugs", () => {
    expect(parseAppRoute("/register", "?invite=%20abc123%20")).toEqual({
      name: "register",
      path: "/register",
      invite: "abc123",
    });
    expect(parseAppRoute("/register", "")).toEqual({
      name: "register",
      path: "/register",
      invite: null,
    });
    expect(parseAppRoute("/u/la-meva-prestatgeria", "")).toEqual({
      name: "public",
      slug: "la-meva-prestatgeria",
    });
    expect(parseAppRoute("/u/foo%20bar/", "")).toEqual({ name: "public", slug: "foo bar" });
  });

  it("returns null for unknown paths and malformed slugs", () => {
    expect(parseAppRoute("/unknown", "")).toBeNull();
    expect(parseAppRoute("/library/extra", "")).toBeNull();
    expect(parseAppRoute("/u/", "")).toBeNull();
    expect(parseAppRoute("/u/%E0%A4%A", "")).toBeNull();
  });
});

describe("routePath", () => {
  it("builds paths including register invite queries", () => {
    expect(routePath({ name: "register", path: "/register", invite: "tok" })).toBe(
      "/register?invite=tok",
    );
    expect(routePath({ name: "public", slug: "foo bar" })).toBe("/u/foo%20bar");
  });
});

describe("safeReturnDestination", () => {
  it("accepts only known internal authenticated routes", () => {
    expect(safeReturnDestination("/")).toBe("/");
    expect(safeReturnDestination("/library")).toBe("/library");
    expect(safeReturnDestination("/library/")).toBe("/library");
    expect(safeReturnDestination("/wishlist")).toBe("/wishlist");
    expect(safeReturnDestination("/share")).toBe("/share");
    expect(safeReturnDestination("/admin")).toBe("/admin");
  });

  it("rejects external URLs, auth/public paths and unknown paths", () => {
    expect(safeReturnDestination(null)).toBeNull();
    expect(safeReturnDestination("https://evil.example/library")).toBeNull();
    expect(safeReturnDestination("//evil.example/library")).toBeNull();
    expect(safeReturnDestination("/register?invite=x")).toBeNull();
    expect(safeReturnDestination("/u/someone")).toBeNull();
    expect(safeReturnDestination("/library?x=1")).toBeNull();
    expect(safeReturnDestination("/nope")).toBeNull();
  });
});

describe("guardRoute", () => {
  const adminRoute: AppRoute = { name: "admin", path: "/admin" };
  const shareRoute: AppRoute = { name: "share", path: "/share" };
  const registerRoute: AppRoute = {
    name: "register",
    path: "/register",
    invite: "invite-token",
  };
  const publicRoute: AppRoute = { name: "public", slug: "owner" };

  it("asks unauthenticated users to sign in and keeps the requested destination", () => {
    expect(guardRoute(shareRoute, null)).toEqual({
      kind: "auth",
      initialRegister: false,
      invite: null,
      returnTo: "/share",
    });
    expect(guardRoute(adminRoute, null)).toEqual({
      kind: "auth",
      initialRegister: false,
      invite: null,
      returnTo: "/admin",
    });
  });

  it("renders public and register routes appropriately", () => {
    expect(guardRoute(publicRoute, null)).toEqual({
      kind: "render",
      view: "public",
      invite: null,
    });
    expect(guardRoute(registerRoute, null)).toEqual({
      kind: "render",
      view: "register",
      invite: "invite-token",
    });
    expect(guardRoute(registerRoute, { role: "user" })).toEqual({
      kind: "redirect",
      to: "/",
    });
  });

  it("redirects authenticated non-admin users away from admin", () => {
    expect(guardRoute(adminRoute, { role: "user" })).toEqual({
      kind: "redirect",
      to: "/",
    });
    expect(guardRoute(adminRoute, { role: "admin" })).toEqual({
      kind: "render",
      view: "admin",
      invite: null,
    });
  });
});
