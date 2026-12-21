import { describe, expect, it } from "vitest";
import { initials, placeholderTone, safeCoverUrl } from "../src/format";

describe("cover selection", () => {
  it("accepts only CSP-allowed cover hosts and local paths", () => {
    expect(safeCoverUrl("https://images.igdb.com/igdb/image/upload/t_cover.jpg")).toBe(
      "https://images.igdb.com/igdb/image/upload/t_cover.jpg",
    );
    expect(safeCoverUrl("https://images.launchbox-app.com/abc.jpg")).toBe(
      "https://images.launchbox-app.com/abc.jpg",
    );
    expect(safeCoverUrl("/covers/local.jpg")).toBe("/covers/local.jpg");
    expect(safeCoverUrl("http://images.igdb.com/cover.jpg")).toBeNull();
    expect(safeCoverUrl("https://example.com/cover.jpg")).toBeNull();
    expect(safeCoverUrl("//example.com/cover.jpg")).toBeNull();
    expect(safeCoverUrl("javascript:alert(1)")).toBeNull();
    expect(safeCoverUrl(null)).toBeNull();
    expect(safeCoverUrl("  ")).toBeNull();
  });

  it("builds initials and deterministic placeholder tones", () => {
    expect(initials("Call of Duty: Black Ops 4")).toBe("CO");
    expect(initials("Forspoken")).toBe("F");
    expect(initials("")).toBe("?");
    const first = placeholderTone("Forspoken");
    expect(placeholderTone("Forspoken")).toBe(first);
    expect(["cyan", "magenta", "yellow", "neutral"]).toContain(first);
    expect(placeholderTone("Juiced")).toBe(placeholderTone("Juiced"));
  });
});
