import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getRunways } from "@/lib/sources/ourairports";

const csv = readFileSync(new URL("./fixtures/runways-subset.csv", import.meta.url), "utf8");

afterEach(() => vi.unstubAllGlobals());

describe("runway source", () => {
  it("downloads the runway file on every request, with caching off", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(csv, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const a = await getRunways("UBBB");
    const b = await getRunways("ubbb");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: "no-store" });
    expect(a.runways.map((r) => r.ident)).toEqual(["16", "34", "17", "35"]);
    expect(b.runways).toHaveLength(4);
  });

  it("fails loudly when the download fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    await expect(getRunways("UBBB")).rejects.toThrow(/HTTP 503/);
  });
});
