export type LibraryView = "grid" | "list";

export const LIBRARY_VIEW_KEY = "vgm.libraryView";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function parseLibraryView(value: string | null | undefined): LibraryView {
  return value === "list" ? "list" : "grid";
}

export function readLibraryView(storage?: StorageLike | null): LibraryView {
  const target = storage === undefined ? defaultStorage() : storage;
  if (!target) return "grid";
  try {
    return parseLibraryView(target.getItem(LIBRARY_VIEW_KEY));
  } catch {
    return "grid";
  }
}

export function writeLibraryView(view: LibraryView, storage?: StorageLike | null): void {
  if (view !== "grid" && view !== "list") return;
  const target = storage === undefined ? defaultStorage() : storage;
  if (!target) return;
  try {
    target.setItem(LIBRARY_VIEW_KEY, view);
  } catch {
    // A restricted or full localStorage must never break the library view.
  }
}
