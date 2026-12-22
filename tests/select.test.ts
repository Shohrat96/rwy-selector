import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { selectRunway } from "@/lib/core/select";
import { indexOurAirportsRunways } from "@/lib/core/runways";
import { parseMetar } from "@/lib/core/metar";
import { parseTaf } from "@/lib/core/taf";
import { parseNotam, splitNotams } from "@/lib/core/notam";
import { CAPTURED_AT, KJFK, UBBB, UGTB } from "./fixtures/live-2026-12-22";

const index = indexOurAirportsRunways(readFileSync(new URL("./fixtures/runways-subset.csv", import.meta.url), "utf8"));
const notams = (t: string) => splitNotams(t).map(parseNotam);
const ubbb = (extraNotams = "", metar = UBBB.metar, at = CAPTURED_AT, operation: "departure" | "arrival" = "departure") =>
  selectRunway({
    icao: "UBBB",
    operation,
    at,
    runways: index.get("UBBB")!,
    metar: parseMetar(metar, at),
    taf: parseTaf(UBBB.taf, CAPTURED_AT),
    notams: notams(UBBB.notams + "\n" + extraNotams),
  });

describe("UBBB, real data 22 Dec 2026 16:12Z (wind 100/06, night)", () => {
  it("departure: longest runway, into wind → 16", () => {
    const s = ubbb();
    expect(s.isNight).toBe(true);
    expect(s.recommended?.end.ident).toBe("16");
    expect(s.recommended?.components?.headwindKt).toBeGreaterThan(0);
    expect(s.ranked.filter((r) => r.usable).map((r) => r.end.ident)).toEqual(["16", "34", "17", "35"]);
  });

  it("arrival at night: 17/35 drops out on NOTAM A0337/26", () => {
    const s = ubbb("", UBBB.metar, CAPTURED_AT, "arrival");
    expect(s.recommended?.end.ident).toBe("16");
    for (const id of ["17", "35"]) {
      const r = s.ranked.find((x) => x.end.ident === id)!;
      expect(r.usable).toBe(false);
      expect(r.reasons.join(" ")).toContain("A0337/26");
    }
  });

  it("arrival by day: the night restriction is only a note", () => {
    const at = new Date("2026-12-23T10:00:00Z");
    const s = ubbb("", UBBB.metar, at, "arrival");
    expect(s.windUsed?.source).toBe("TAF"); // METAR is 18 h old
    const r17 = s.ranked.find((x) => x.end.ident === "17")!;
    expect(r17.usable).toBe(true);
    expect(r17.notes.join(" ")).toContain("A0337/26");
  });

  it("a runway closure moves the choice to 17", () => {
    const s = ubbb("A9999/26 NOTAMN Q) UBBA/QMRLC/IV/NBO/A /000/999/4028N05003E005 A) UBBB B) 2612220000 C) 2612240000 E) RWY 16/34 CLSD");
    expect(s.recommended?.end.ident).toBe("17");
  });

  it("a strong northerly makes 16 a tailwind runway → 34", () => {
    const s = ubbb("", "METAR UBBB 221600Z 34020KT 9999 FEW030 07/05 Q1032");
    expect(s.ranked.find((r) => r.end.ident === "16")!.reasons[0]).toMatch(/Tailwind/);
    expect(s.recommended?.end.ident).toBe("34");
  });

  it("over the crosswind limit on every runway → no recommendation", () => {
    const s = ubbb("", "METAR UBBB 221600Z 07035KT 9999 FEW030 07/05 Q1032");
    expect(s.recommended).toBeUndefined();
    expect(s.warnings.join(" ")).toMatch(/No runway/);
  });

  it("warns when NOTAMs were not checked", () => {
    const s = selectRunway({ icao: "UBBB", operation: "departure", at: CAPTURED_AT, runways: index.get("UBBB")!, metar: parseMetar(UBBB.metar, CAPTURED_AT) });
    expect(s.warnings.join(" ")).toMatch(/NOTAMs were not checked/);
  });
});

describe("KJFK, real data (wind 330/04)", () => {
  it("picks 31L, the longest runway into wind, and keeps 13L/31R despite the taxiway closure", () => {
    const s = selectRunway({
      icao: "KJFK",
      operation: "departure",
      at: CAPTURED_AT,
      runways: index.get("KJFK")!,
      metar: parseMetar(KJFK.metar, CAPTURED_AT),
      taf: parseTaf(KJFK.taf, CAPTURED_AT),
      notams: notams(KJFK.notams),
    });
    expect(s.recommended?.end.ident).toBe("31L");
    expect(s.ranked.find((r) => r.end.ident === "31R")!.usable).toBe(true);
  });
});

describe("UGTB, real data (calm)", () => {
  it("skips 13L/31R, which the database marks closed", () => {
    const s = selectRunway({
      icao: "UGTB",
      operation: "departure",
      at: CAPTURED_AT,
      runways: index.get("UGTB")!,
      metar: parseMetar(UGTB.metar, CAPTURED_AT),
      notams: notams(UGTB.notams),
    });
    expect(s.recommended?.end.runwayId).toBe("13R/31L");
    expect(s.ranked.find((r) => r.end.ident === "13L")!.usable).toBe(false);
  });
});
