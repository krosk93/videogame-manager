import { describe, expect, it, vi } from "vitest";
import {
  createFlareSolverrPriceProvider,
  parseFlareSolverrRows,
} from "../src/flaresolverrScraper";

const SEARCH_HTML = `<!doctype html><html><head><title>Forspoken PlayStation 5 Prices</title></head><body>
<table>
  <thead><tr><th>Title</th><th>Set</th><th>Loose Price</th><th>CIB Price</th><th>New Price</th></tr></thead>
  <tbody>
    <tr>
      <td class="image"><a title="4654019" href="https://www.pricecharting.com/game/playstation-5/forspoken"><img></a></td>
      <td class="title"><a href="https://www.pricecharting.com/game/playstation-5/forspoken">Forspoken</a></td>
      <td class="console phone-landscape-hidden"><a href="/console/playstation-5">Playstation 5</a></td>
      <td class="price numeric used_price">$8.98</td>
      <td class="price numeric cib_price">$10.97</td>
      <td class="price numeric new_price">$14.97</td>
    </tr>
    <tr>
      <td class="image"><a title="4949976" href="https://www.pricecharting.com/game/pal-playstation-5/forspoken"><img></a></td>
      <td class="title"><a href="https://www.pricecharting.com/game/pal-playstation-5/forspoken">Forspoken</a></td>
      <td class="console phone-landscape-hidden"><a href="/console/pal-playstation-5">PAL Playstation 5</a></td>
      <td class="price numeric used_price">$5.50</td>
      <td class="price numeric cib_price">$7.41</td>
      <td class="price numeric new_price">$10.46</td>
    </tr>
  </tbody>
</table>
</body></html>`;

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("FlareSolverr PriceCharting scraper", () => {
  it("parses PriceCharting search rows from solved HTML", () => {
    const rows = parseFlareSolverrRows(SEARCH_HTML);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      id: "4654019",
      productName: "Forspoken",
      consoleName: "Playstation 5",
      usedText: "$8.98",
      cibText: "$10.97",
      newText: "$14.97",
      url: "https://www.pricecharting.com/game/playstation-5/forspoken",
    });
    expect(rows[1]).toMatchObject({
      id: "4949976",
      consoleName: "PAL Playstation 5",
      cibText: "$7.41",
    });
  });

  it("creates a FlareSolverr session, reuses it and picks the regional variant", async () => {
    const commands: Array<Record<string, unknown>> = [];
    let created = 0;
    const fetchImpl = vi.fn(async (_input: string, init?: RequestInit) => {
      const command = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      commands.push(command);
      if (command.cmd === "sessions.create") {
        created += 1;
        return jsonResponse({ status: "ok", message: "Session created", session: command.session });
      }
      if (command.cmd === "request.get") {
        return jsonResponse({
          status: "ok",
          message: "Challenge solved!",
          solution: { url: command.url, status: 200, response: SEARCH_HTML },
        });
      }
      if (command.cmd === "sessions.destroy") {
        return jsonResponse({ status: "ok", message: "The session has been removed." });
      }
      return jsonResponse({ status: "error", message: "unknown cmd" });
    }) as unknown as typeof fetch;

    const provider = createFlareSolverrPriceProvider({
      solverUrl: "http://flaresolverr:8191/v1/",
      session: "vgm-scraper-test",
      timeoutMs: 5_000,
      fetchImpl,
    });

    const first = await provider.lookup({
      title: "Forspoken",
      platform: "PlayStation 5",
      region: "PAL ES",
      upc: null,
    });
    expect(first).toMatchObject({
      source: "pricecharting",
      productId: "4949976",
      productName: "Forspoken",
      consoleName: "PAL Playstation 5",
      loosePriceCents: 550,
      cibPriceCents: 741,
      newPriceCents: 1046,
      currency: "USD",
    });
    expect(String(commands.find((command) => command.cmd === "request.get")?.url)).toContain(
      "pricecharting.com/search-products?q=Forspoken%20PlayStation%205&type=prices",
    );

    await provider.lookup({ title: "Forspoken", platform: "PlayStation 5", region: "PAL ES" });
    expect(created).toBe(1);
    expect(commands.filter((command) => command.cmd === "request.get")).toHaveLength(2);
    expect(commands.filter((command) => command.cmd === "sessions.create")).toHaveLength(1);

    await provider.close?.();
    expect(commands.at(-1)).toMatchObject({
      cmd: "sessions.destroy",
      session: "vgm-scraper-test",
    });
  });
});
