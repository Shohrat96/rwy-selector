import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { minimumFor, parseMinima } from "@/lib/core/minima";
import { selectRunway } from "@/lib/core/select";
import { indexOurAirportsRunways } from "@/lib/core/runways";
import { parseTaf } from "@/lib/core/taf";
import { CAPTURED_AT } from "./fixtures/live-2026-12-22";

const index = indexOurAirportsRunways(readFileSync(new URL("./fixtures/runways-subset.csv", import.meta.url), "utf8"));

describe("minima text", () => {
  it("reads runway, operation, ceiling ft and visibility m; notes and RWY are fine", () => {
    const { minima, errors } = parseMinima("# UBBN\nRWY 32R ARR 200/550\n14L arr 400 1500 m\nALL DEP 0 400\nnonsense");
    expect(minima.map((m) => [m.runway, m.operation, m.ceilingFt, m.visibilityM])).toEqual([
      ["32R", "arrival", 200, 550],
      ["14L", "arrival", 400, 1500],
      ["ALL", "departure", 0, 400],
    ]);
    expect(errors).toHaveLength(1);
  });

  it("picks the most specific line: runway + operation, then runway, then ALL", () => {
    const { minima } = parseMinima("ALL ALL 500 2000\nALL ARR 300 1000\n32R ALL 250 800\n32R ARR 200 550\n09 ARR 100 300");
    expect(minimumFor(minima, "32R", "arrival")?.line).toBe("32R ARR 200 550");
    expect(minimumFor(minima, "32R", "departure")?.line).toBe("32R ALL 250 800");
    expect(minimumFor(minima, "14L", "arrival")?.line).toBe("ALL ARR 300 1000");
    expect(minimumFor(minima, "14L", "departure")?.line).toBe("ALL ALL 500 2000");
    expect(minimumFor(minima, "09", "arrival")?.line).toBe("09 ARR 100 300");
  });
});

describe("UBBN 0220Z with minima: TEMPO OVC012 and 1500 m against each runway", () => {
  const TAF =
    "TAF UBBN 221701Z 2218/2318 VRB04KT 7000 BKN020 OVC050 TX01/2312Z TNM05/2303Z TEMPO 2218/2223 35010KT 5000 BR OVC018 TEMPO 2300/2305 02008KT 1500 BR OVC012";
  const run = (minimaText: string, limits: Record<string, unknown> = {}) =>
    selectRunway({
      icao: "UBBN",
      operation: "arrival",
      at: new Date("2026-12-23T02:20:00Z"),
      runways: index.get("UBBN")!,
      taf: parseTaf(TAF, CAPTURED_AT),
      notams: [],
      limits,
      minima: parseMinima(minimaText).minima,
    });

  it("32R and 32L below their minima drop out, so a 14 runway is picked despite its tailwind", () => {
    const s = run("32R ARR 1500 1600\n32L ARR 1300 1000\n14L ARR 400 1500\n14R ARR 400 1500");
    const r32r = s.ranked.find((r) => r.end.ident === "32R")!;
    expect(r32r.usable).toBe(false);
    expect(r32r.reasons).toContain("Ceiling 1,200 ft (OVC012) below the minimum 1500 ft (TAF TEMPO 2300/2305)");
    expect(r32r.reasons).toContain("Visibility 1,500 m below the minimum 1600 m (TAF TEMPO 2300/2305)");
    expect(s.ranked.find((r) => r.end.ident === "32L")!.reasons[0]).toMatch(/^Ceiling 1,200 ft/);
    expect(s.recommended?.end.ident).toBe("14L");
    expect(s.pickReasons.join(" ")).toMatch(/At or above the minima for RWY 14L: ceiling 400 ft, visibility 1500 m/);
  });

  it("at or above the minima nothing changes: 32R", () => {
    expect(run("ALL ARR 200 550").recommended?.end.ident).toBe("32R");
  });

  it("with TEMPO/PROB set to warn only, the TEMPO gives a warning; the base (BKN020, 7000) decides", () => {
    const s = run("ALL ARR 1500 1600", { includeTemporary: false });
    const r = s.ranked.find((x) => x.end.ident === "32R")!;
    expect(r.usable).toBe(true);
    expect(r.warnings.join(" ")).toMatch(/Ceiling 1,200 ft .* warn only/);
  });

  it("a runway with no line gets a warning, not a drop", () => {
    const s = run("32R ARR 200 550");
    expect(s.ranked.find((x) => x.end.ident === "14L")!.warnings).toContain("No minima given for RWY 14L arrival");
  });
});
