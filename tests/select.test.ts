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

describe("full TAF: PROB groups (OM-A: PROB TEMPO left out, PROB alone like a TEMPO)", () => {
  const base = {
    icao: "UBBB",
    operation: "departure" as const,
    at: new Date("2026-12-23T06:00:00Z"), // METAR is too old, the TAF decides
    runways: index.get("UBBB")!,
    taf: parseTaf("TAF UBBB 221700Z 2218/2324 16010KT 9999 SCT030 PROB30 2220/2302 34018G30KT 3000 SHRA PROB40 TEMPO 2304/2308 36025G35KT 2000 TSRA FM231200 20008KT CAVOK", CAPTURED_AT),
    notams: [],
  };

  it("PROB40 TEMPO is left out in all cases (OM-A): its northerly never counts, so 16 stays", () => {
    const s = selectRunway(base);
    expect(s.windScenarios.map((w) => w.label)).toEqual(["TAF base"]);
    expect(s.recommended?.end.ident).toBe("16");
    expect(s.weather.taf!.groups.find((g) => g.label === "TAF PROB40 TEMPO 2304/2308")!.reason).toBe(
      "PROB40 TEMPO: left out in all cases (OM-A)",
    );
  });

  it("PROB30 alone counts like a TEMPO: its 340/18G30 rules out 16 and 17, so 34 is picked", () => {
    const s = selectRunway({ ...base, at: new Date("2026-12-22T23:00:00Z") });
    expect(s.windScenarios.map((w) => w.label)).toEqual(["TAF base", "TAF PROB30 2220/2302"]);
    const r16 = s.ranked.find((r) => r.end.ident === "16")!;
    expect(r16.usable).toBe(false);
    expect(r16.reasons[0]).toMatch(/Tailwind .* \(TAF PROB30 2220\/2302/);
    expect(s.recommended?.end.ident).toBe("34");
  });

  it("with TEMPO/PROB set to warn only, 16 stays usable with a warning", () => {
    const s = selectRunway({ ...base, at: new Date("2026-12-22T23:00:00Z"), limits: { includeTemporary: false } });
    expect(s.recommended?.end.ident).toBe("16");
    expect(s.recommended?.warnings.join(" ")).toMatch(/PROB30 2220\/2302 .* would exceed/);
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
    expect(s.pickReasons.join(" ")).toMatch(/RWY 11, the other end of the same runway: 1\.6 kt tailwind from TAF BECMG 2218\/2222 \(210° 12 kt\)/);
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
    expect(s.pickReasons.join(" ")).toMatch(/Every usable runway gets a tailwind/);
  });
});

describe("BECMG rule from the OM-A: deterioration from the start, improvement from the end", () => {
  const ltcg = (taf: string, at: string, tafWindowMin = 0) =>
    selectRunway({
      icao: "LTCG",
      operation: "arrival",
      at: new Date(at),
      runways: index.get("LTCG")!,
      taf: parseTaf(taf, CAPTURED_AT),
      notams: [],
      limits: { tafWindowMin },
    });
  const labels = (s: ReturnType<typeof ltcg>) => s.windScenarios.map((w) => `${w.label} ${w.wind.speedKt}`);

  it("LTCG 23 Dec 0220Z: 210/12 to VRB02 is an improvement, so 210/12 holds until 0300Z", () => {
    const taf = "TAF LTCG 221640Z 2218/2318 VRB02KT CAVOK BECMG 2218/2222 21012KT BECMG 2223/2303 VRB02KT";
    expect(labels(ltcg(taf, "2026-12-23T02:20:00Z"))).toEqual(["TAF BECMG 2218/2222 12"]);
    // ±60 min reaches past 0300Z, where VRB02 takes over.
    expect(labels(ltcg(taf, "2026-12-23T02:20:00Z", 60))).toEqual(["TAF BECMG 2218/2222 12", "TAF BECMG 2223/2303 2"]);
    const s = ltcg(taf, "2026-12-23T02:20:00Z");
    expect(s.recommended?.end.ident).toBe("29");
    const g = s.weather.taf!.groups.find((x) => x.label === "TAF BECMG 2223/2303")!;
    expect(g.applies).toBe(false);
    expect(g.reason).toMatch(/Improvement for RWY 11, 29: counts from the end of the change, 23 0300Z/);
  });

  it("pure improvement 27025G35KT to 27010KT: only the old wind during the change", () => {
    const s = ltcg("TAF LTCG 222300Z 2300/2324 27025G35KT BECMG 2302/2304 27010KT", "2026-12-23T03:00:00Z");
    expect(labels(s)).toEqual(["TAF base 25"]);
    expect(ltcg("TAF LTCG 222300Z 2300/2324 27025G35KT BECMG 2302/2304 27010KT", "2026-12-23T04:00:00Z").windScenarios.map((w) => w.label)).toEqual([
      "TAF BECMG 2302/2304",
    ]);
  });

  it("deterioration 27010KT to 27025G35KT: the new wind from the start of the change", () => {
    const s = ltcg("TAF LTCG 222300Z 2300/2324 27010KT BECMG 2302/2304 27025G35KT", "2026-12-23T02:00:00Z");
    expect(labels(s)).toEqual(["TAF BECMG 2302/2304 25"]);
    const g = s.weather.taf!.groups.find((x) => x.label === "TAF BECMG 2302/2304")!;
    expect(g.reason).toMatch(/Deterioration for RWY 11, 29: counts from the start of the change, 23 0200Z/);
  });

  it("judged per runway end: same speed, direction 290 to 330", () => {
    const taf = "TAF LTCG 222300Z 2300/2324 29010KT BECMG 2302/2304 33010KT";
    const s = ltcg(taf, "2026-12-23T03:00:00Z");
    // RWY 29: crosswind grows, nothing improves → deterioration, new wind from 0200Z.
    // RWY 11: tailwind shrinks but crosswind grows → mixed, both winds during the change.
    expect(labels(s).sort()).toEqual(["TAF BECMG 2302/2304 10", "TAF base 10"]);
    const end = (id: string) => s.ranked.find((r) => r.end.ident === id)!;
    expect(end("29").windDrivers?.tail).toBe("TAF BECMG 2302/2304");
    expect(end("11").windDrivers?.tail).toBe("TAF base"); // 290/10 still counts on 11: 10 kt tail
    expect(end("11").components?.headwindKt).toBe(-10);
    const reason = s.weather.taf!.groups.find((x) => x.label === "TAF BECMG 2302/2304")!.reason;
    expect(reason).toMatch(/Deterioration for RWY 29/);
    expect(reason).toMatch(/Better in one way and worse in another for RWY 11: both the old and the new wind count during the change/);
  });
});

describe("UBBN arrival 23 Dec 0220Z (Shohrat's report): TEMPO 020/08 over VRB04 decides", () => {
  const TAF =
    "TAF UBBN 221701Z 2218/2318 VRB04KT 7000 BKN020 OVC050 TX01/2312Z TNM05/2303Z TEMPO 2218/2223 35010KT 5000 BR OVC018 TEMPO 2300/2305 02008KT 1500 BR OVC012";
  const ubbn = (limits: Record<string, unknown> = {}) =>
    selectRunway({
      icao: "UBBN",
      operation: "arrival",
      at: new Date("2026-12-23T02:20:00Z"),
      runways: index.get("UBBN")!,
      metar: parseMetar("METAR UBBN 221900Z 36006KT 9000 OVC023 M01/M05 Q1032 NOSIG RMK MT OBSC QFE698", CAPTURED_AT),
      taf: parseTaf(TAF, CAPTURED_AT),
      notams: [],
      limits,
    });

  it("lands on 32R: the TEMPO gives 14L/14R a tailwind, and 32L is shorter to land on", () => {
    const s = ubbn();
    expect(s.windScenarios.map((w) => w.label)).toEqual(["TAF base", "TAF TEMPO 2300/2305"]);
    expect(s.recommended?.end.ident).toBe("32R");
    expect(s.ranked.map((r) => r.end.ident)).toEqual(["32R", "32L", "14L", "14R"]);
    const e14 = s.ranked.find((r) => r.end.ident === "14L")!;
    expect(e14.directionalTail?.by).toBe("TAF TEMPO 2300/2305");
    expect(e14.directionalTail?.kt).toBeCloseTo(4, 0);
    expect(e14.windDrivers?.tail).toBe("TAF base"); // VRB 4 counts as 4 kt tail everywhere
    const why = s.pickReasons.join(" ");
    expect(why).toMatch(/VRB 4 kt has no direction/);
    expect(why).toMatch(/RWY 14L, the other end of the same runway: 3\.6 kt tailwind from TAF TEMPO 2300\/2305 \(020° 8 kt\)/);
  });

  it("the TEMPO is stronger than VRB04, so it is a deterioration on every runway and counts", () => {
    const g = ubbn().weather.taf!.groups.find((x) => x.label === "TAF TEMPO 2300/2305")!;
    expect(g.applies).toBe(true);
    expect(g.reason).toMatch(/Wind deterioration for RWY 14L, 32R, 14R, 32L: counts\. Worse visibility 1,500 m; ceiling 1,200 ft \(OVC012\); mist \(BR\) in the window: counts$/);
  });

  it("with TEMPO/PROB set to warn only, the TEMPO still breaks the tie", () => {
    expect(ubbn({ includeTemporary: false }).recommended?.end.ident).toBe("32R");
  });

  it("with a ±0 window too", () => {
    expect(ubbn({ tafWindowMin: 0 }).recommended?.end.ident).toBe("32R");
  });
});

describe("TEMPO/PROB per OM-A: an improvement is left out, judged per runway end", () => {
  const ltcg = (taf: string) =>
    selectRunway({
      icao: "LTCG",
      operation: "arrival",
      at: new Date("2026-12-23T03:00:00Z"),
      runways: index.get("LTCG")!,
      taf: parseTaf(taf, CAPTURED_AT),
      notams: [],
      limits: { tafWindowMin: 0 },
    });

  it("a weaker TEMPO (29015KT, TEMPO 29005KT) is left out on both ends", () => {
    const s = ltcg("TAF LTCG 222300Z 2300/2324 29015KT TEMPO 2302/2306 29005KT");
    expect(s.windScenarios.map((w) => w.label)).toEqual(["TAF base"]);
    const g = s.weather.taf!.groups.find((x) => x.label === "TAF TEMPO 2302/2306")!;
    expect(g.applies).toBe(false);
    expect(g.reason).toBe(
      "In force 23 0200Z–23 0600Z, overlaps the time asked, 23 0300Z, but it improves the wind on every runway. Wind improvement for RWY 11, 29: left out",
    );
  });

  it("320/10 then TEMPO 290/10: an improvement on 29 (less crosswind), mixed on 11 (more tailwind), so it counts on 11 only", () => {
    const s = ltcg("TAF LTCG 222300Z 2300/2324 32010KT TEMPO 2302/2306 29010KT");
    const end = (id: string) => s.ranked.find((r) => r.end.ident === id)!;
    expect(end("29").windDrivers).toEqual({ tail: "TAF base", cross: "TAF base" });
    expect(end("11").windDrivers?.tail).toBe("TAF TEMPO 2302/2306");
    expect(end("11").components?.headwindKt).toBeCloseTo(-10, 0);
    const g = s.weather.taf!.groups.find((x) => x.label === "TAF TEMPO 2302/2306")!;
    expect(g.applies).toBe(true);
    expect(g.reason).toMatch(/Wind better in one way and worse in another for RWY 11: counts\. Wind improvement for RWY 29: left out$/);
    expect(s.recommended?.end.ident).toBe("29");
  });
});
