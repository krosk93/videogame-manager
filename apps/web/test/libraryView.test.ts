import { describe, expect, it } from "vitest";
import {
  LIBRARY_VIEW_KEY,
  parseLibraryView,
  readLibraryView,
  writeLibraryView,
  type StorageLike,
} from "../src/libraryView";

function memoryStorage(initial: Record<string, string> = {}): StorageLike & {
  values: Record<string, string>;
} {
  const values = { ...initial };
  return {
    values,
    getItem: (key) => (key in values ? values[key]! : null),
    setItem: (key, value) => {
      values[key] = value;
    },
  };
}

describe("library view preference", () => {
  it("falls back to grid for absent or invalid values", () => {
    expect(parseLibraryView(null)).toBe("grid");
    expect(parseLibraryView(undefined)).toBe("grid");
    expect(parseLibraryView("grid")).toBe("grid");
    expect(parseLibraryView("list")).toBe("list");
    expect(parseLibraryView("compact")).toBe("grid");
    expect(parseLibraryView("")).toBe("grid");
    expect(readLibraryView(null)).toBe("grid");
    expect(readLibraryView(memoryStorage())).toBe("grid");
    expect(readLibraryView(memoryStorage({ [LIBRARY_VIEW_KEY]: "list" }))).toBe("list");
    expect(readLibraryView(memoryStorage({ [LIBRARY_VIEW_KEY]: "bogus" }))).toBe("grid");
  });

  it("writes valid values under the contract key", () => {
    const storage = memoryStorage();
    writeLibraryView("list", storage);
    expect(storage.values[LIBRARY_VIEW_KEY]).toBe("list");
    writeLibraryView("grid", storage);
    expect(storage.values[LIBRARY_VIEW_KEY]).toBe("grid");
  });

  it("never throws when localStorage is unavailable or full", () => {
    const throwing: StorageLike = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("full");
      },
    };
    expect(readLibraryView(throwing)).toBe("grid");
    expect(() => writeLibraryView("list", throwing)).not.toThrow();
  });
});
