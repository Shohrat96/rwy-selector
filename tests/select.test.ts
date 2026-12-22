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
    // Headwind ends first (longest first), then the tailwind ends.
    expect(s.ranked.filter((r) => r.usable).map((r) => r.end.ident)).toEqual(["16", "17", "34", "35"]);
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

describe("full TAF: TEMPO and PROB groups count against the limits", () => {
  const base = {
    icao: "UBBB",
    operation: "departure" as const,
    at: new Date("2026-12-23T06:00:00Z"), // METAR is too old, the TAF decides
    runways: index.get("UBBB")!,
    taf: parseTaf("TAF UBBB 221700Z 2218/2324 16010KT 9999 SCT030 PROB30 2220/2302 34018G30KT 3000 SHRA PROB40 TEMPO 2304/2308 36025G35KT 2000 TSRA FM231200 20008KT CAVOK", CAPTURED_AT),
    notams: [],
  };

  it("a PROB40 TEMPO northerly rules out 16 and 17, so 34 is picked", () => {
    const s = selectRunway(base);
    expect(s.windScenarios.map((w) => w.label)).toEqual(["TAF base", "TAF PROB40 TEMPO 2304/2308"]);
    const r16 = s.ranked.find((r) => r.end.ident === "16")!;
    expect(r16.usable).toBe(false);
    expect(r16.reasons[0]).toMatch(/Tailwind .* \(TAF PROB40 TEMPO 2304\/2308/);
    expect(s.recommended?.end.ident).toBe("34");
    expect(s.recommended?.windDrivers).toEqual({ tail: "TAF base", cross: "TAF PROB40 TEMPO 2304/2308" });
  });

  it("with TEMPO/PROB set to warn only, 16 stays usable with a warning", () => {
    const s = selectRunway({ ...base, limits: { includeTemporary: false } });
    expect(s.recommended?.end.ident).toBe("16");
    expect(s.recommended?.warnings.join(" ")).toMatch(/PROB40 TEMPO .* would exceed/);
  });

  it("with a recent METAR, the TAF groups around that time still count", () => {
    const s = ubbb("", UBBB.metar, new Date("2026-12-22T16:12:00Z"));
    // Window 15:12–17:12Z: the old base wind holds until the BECMG ends at 16Z.
    expect(s.windScenarios.map((w) => w.label)).toEqual(["METAR 2026-12-22 16:00Z", "TAF base", "TAF BECMG 2214/2216"]);
  });
});

describe("LTCG arrival 23 Dec 0220Z (Shohrat's report, real TAF 221640Z)", () => {
  // TAF LTCG: 210/12 from the first BECMG, and VRB02 while the second BECMG is under way (23–03Z).
  const s = selectRunway({
    icao: "LTCG",
    operation: "arrival",
    at: new Date("2026-12-23T02:20:00Z"),
    runways: index.get("LTCG")!,
    metar: parseMetar("METAR LTCG 221750Z 00000KT CAVOK 10/04 Q1020 NOSIG RMK RWY29 00000KT", CAPTURED_AT),
    taf: parseTaf("TAF LTCG 221640Z 2218/2318 VRB02KT CAVOK BECMG 2218/2222 21012KT BECMG 2223/2303 VRB02KT", CAPTURED_AT),
    notams: [],
  });

  it("picks 29, which has the headwind, not 11", () => {
    // Both ends get the same worst case (2 kt tail from VRB02), which used to fall back to 11 by name.
    expect(s.windUsed?.description).toBe("TAF BECMG 2218/2222: 210° 12 kt");
    expect(s.recommended?.end.ident).toBe("29");
    expect(s.recommended?.steadyComponents?.headwindKt).toBeGreaterThan(0);
    expect(s.ranked.map((r) => r.end.ident)).toEqual(["29", "11"]);
  });

  it("says why", () => {
    expect(s.pickReasons.join(" ")).toMatch(/gives RWY 29 1\.6 kt headwind/);
    expect(s.pickReasons.join(" ")).toMatch(/RWY 11, the other end of the same runway, has 1\.6 kt tailwind/);
  });
});

describe("ranking: never a tailwind end ahead of a headwind end", () => {
  it("UBBB, wind 340/08: 34 (headwind), not 16 (tailwind), on the same longest runway", () => {
    const s = ubbb("", "METAR UBBB 221600Z 34008KT 9999 FEW030 07/05 Q1032");
    expect(s.ranked.slice(0, 2).map((r) => r.end.ident)).toEqual(["34", "35"]);
  });

  it("if the into-wind end of the longest runway is closed for landing, a shorter headwind runway wins", () => {
    const s = ubbb(
      "A9998/26 NOTAMN Q) UBBA/QMRLT/IV/NBO/A /000/999/4028N05003E005 A) UBBB B) 2612220000 C) 2612240000 E) RWY 16 NOT AVBL FOR LDG",
      UBBB.metar,
      CAPTURED_AT,
      "arrival",
    );
    // wind 100/06: 16 (closed for landing) and 17/35 (closed at night) out, 34 has a tailwind
    expect(s.recommended?.end.ident).toBe("34");
    expect(s.pickReasons.join(" ")).toMatch(/Every usable runway has a tailwind/);
  });
});
