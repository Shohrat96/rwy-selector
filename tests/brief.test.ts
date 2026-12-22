import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { selectRunway } from "@/lib/core/select";
import { indexOurAirportsRunways } from "@/lib/core/runways";
import { parseTaf } from "@/lib/core/taf";
import { parseMetar } from "@/lib/core/metar";
import { describeWeather, parseConditions } from "@/lib/core/conditions";

const index = indexOurAirportsRunways(readFileSync(new URL("./fixtures/runways-subset.csv", import.meta.url), "utf8"));
const ref = new Date("2026-12-22T20:00:00Z");
const brief = (icao: string, taf: string, at: string, metar?: string) => {
  const s = selectRunway({
    icao,
    operation: "arrival",
    at: new Date(at),
    runways: index.get(icao)!,
    taf: parseTaf(taf, ref),
    metar: metar ? parseMetar(metar, ref) : undefined,
    notams: [],
  });
  return Object.fromEntries(s.brief.map((b) => [b.label, b.text]));
};

describe("weather codes", () => {
  it("reads weather, CB/TCU and wind shear; NSW and CAVOK mean no weather", () => {
    expect(parseConditions("25020G35KT 1500 +TSRA OVC008CB WS020/27045KT")).toMatchObject({
      weather: ["+TSRA"],
      convective: ["OVC008CB"],
      windShear: ["WS020/27045KT"],
    });
    expect(parseConditions("9999 NSW").weather).toEqual([]);
    expect(parseConditions("CAVOK").weather).toEqual([]);
    expect(parseConditions("27010KT 9999 BKN030").weather).toBeUndefined();
    expect(describeWeather("+TSRA")).toBe("heavy thunderstorm with rain");
    expect(describeWeather("BR")).toBe("mist");
    expect(describeWeather("-SHSN")).toBe("light showers of snow");
  });
});

describe("weather brief", () => {
  it("UBBN 0220Z: base values at ETA, the TEMPO's worse values and mist", () => {
    const b = brief(
      "UBBN",
      "TAF UBBN 221701Z 2218/2318 VRB04KT 7000 BKN020 OVC050 TX01/2312Z TNM05/2303Z TEMPO 2218/2223 35010KT 5000 BR OVC018 TEMPO 2300/2305 02008KT 1500 BR OVC012",
      "2026-12-23T02:20:00Z",
    );
    expect(b).toEqual({
      Wind: "020° 8 kt from TAF TEMPO 2300/2305. Prevailing at ETA: VRB 4 kt from TAF base.",
      Visibility: "1,500 m from TAF TEMPO 2300/2305. Prevailing at ETA: 7,000 m from TAF base.",
      Ceiling: "1,200 ft (OVC012) from TAF TEMPO 2300/2305. Prevailing at ETA: 2,000 ft (BKN020) from TAF base.",
      Weather: "Mist (BR) in TAF TEMPO 2300/2305.",
    });
  });

  it("LTCG 0220Z: CAVOK carried through the BECMG groups, no significant weather", () => {
    const b = brief("LTCG", "TAF LTCG 221640Z 2218/2318 VRB02KT CAVOK BECMG 2218/2222 21012KT BECMG 2223/2303 VRB02KT", "2026-12-23T02:20:00Z");
    expect(b.Wind).toBe("210° 12 kt from TAF BECMG 2218/2222.");
    expect(b.Ceiling).toBe("no ceiling (CAVOK) from TAF base.");
    expect(b.Weather).toBe("No significant weather forecast.");
    expect(b["CB / TCU"]).toBeUndefined();
  });

  const TAF =
    "TAF LTCG 222300Z 2300/2324 27010KT 9999 BKN030 BECMG 2302/2304 -RA BKN015 TEMPO 2304/2308 4000 SHRA FEW020CB PROB30 TEMPO 2304/2306 0800 TSRA VV002 PROB40 2306/2308 25020G35KT 1500 +TSRA OVC008CB WS020/27045KT TEMPO 2306/2308 NSW";

  it("PROB30 TEMPO never shows; PROB40 alone, TEMPO and a recent METAR do; same weather is listed once", () => {
    const b = brief("LTCG", TAF, "2026-12-23T06:30:00Z", "METAR LTCG 230620Z 27012KT 5000 -RA BKN015 08/06 Q1012 WS R29 RMK X");
    expect(b.Wind).toBe("250° 20 kt gusting 35 from TAF PROB40 2306/2308. Prevailing at ETA: 270° 12 kt from METAR 2026-12-23 06:20Z.");
    expect(b.Weather).toBe(
      "Light rain (-RA) in METAR 2026-12-23 06:20Z and TAF BECMG 2302/2304; showers of rain (SHRA) in TAF TEMPO 2304/2308; heavy thunderstorm with rain (+TSRA) in TAF PROB40 2306/2308.",
    );
    expect(b.Weather).not.toMatch(/TSRA\) in TAF PROB30|VV002/);
    expect(b["CB / TCU"]).toBe("FEW020CB in TAF TEMPO 2304/2308; OVC008CB in TAF PROB40 2306/2308.");
    expect(b["Wind shear"]).toBe("WS R29 in METAR 2026-12-23 06:20Z; WS020/27045KT in TAF PROB40 2306/2308.");
    expect(b.Ceiling).toBe("800 ft (OVC008CB) from TAF PROB40 2306/2308. Prevailing at ETA: 1,500 ft (BKN015) from METAR 2026-12-23 06:20Z.");
  });

  it("an old METAR is left out, and the BECMG rain counts from its start (a deterioration)", () => {
    const b = brief("LTCG", TAF, "2026-12-23T02:00:00Z", "METAR LTCG 222020Z 27012KT 9999 FG VV001 08/06 Q1012");
    expect(b.Weather).toBe("Light rain (-RA) in TAF BECMG 2302/2304.");
    expect(b.Visibility).toBe("10 km or more (9999) from TAF base.");
  });
});

describe("a TEMPO that makes any element worse gives the applicable value (Shohrat's report: 9999 shown, TEMPO 0800)", () => {
  const T = "TAF UBBB 222300Z 2300/2324 13005KT 9999 BKN030 TEMPO 2302/2306 18015G25KT 0800 FG BKN002";
  const run = (limits: Record<string, unknown> = {}, metar?: string) =>
    Object.fromEntries(
      selectRunway({
        icao: "UBBB",
        operation: "arrival",
        at: new Date("2026-12-23T03:00:00Z"),
        runways: index.get("UBBB")!,
        taf: parseTaf(T, ref),
        metar: metar ? parseMetar(metar, ref) : undefined,
        notams: [],
        limits,
      }).brief.map((b) => [b.label, b.text]),
    );

  it("visibility 800 m, ceiling 200 ft, wind 180/15G25 and fog all from the TEMPO; the base 9999 is only the prevailing value", () => {
    const b = run();
    expect(b.Visibility).toBe("800 m from TAF TEMPO 2302/2306. Prevailing at ETA: 10 km or more (9999) from TAF base.");
    expect(b.Ceiling).toBe("200 ft (BKN002) from TAF TEMPO 2302/2306. Prevailing at ETA: 3,000 ft (BKN030) from TAF base.");
    expect(b.Wind).toBe("180° 15 kt gusting 25 from TAF TEMPO 2302/2306. Prevailing at ETA: 130° 5 kt from TAF base.");
    expect(b.Weather).toBe("Fog (FG) in TAF TEMPO 2302/2306.");
  });

  it("the same with the time window at ±0, with a recent METAR of 9999, and with TEMPO set to warn only in the limits", () => {
    for (const b of [run({ tafWindowMin: 0 }), run({}, "METAR UBBB 230250Z 13005KT 9999 BKN030 08/06 Q1012"), run({ includeTemporary: false })]) {
      expect(b.Visibility).toMatch(/^800 m from TAF TEMPO 2302\/2306\./);
    }
  });

  it("a PROB30 TEMPO with 0800 does not apply", () => {
    const s = selectRunway({
      icao: "UBBB",
      operation: "arrival",
      at: new Date("2026-12-23T03:00:00Z"),
      runways: index.get("UBBB")!,
      taf: parseTaf("TAF UBBB 222300Z 2300/2324 13005KT 9999 BKN030 PROB30 TEMPO 2302/2306 0800 FG", ref),
      notams: [],
    });
    expect(s.brief.find((x) => x.label === "Visibility")!.text).toBe("10 km or more (9999) from TAF base.");
  });
});

describe("TAF table: a TEMPO with no wind still applies when it makes visibility, ceiling or weather worse", () => {
  it("TEMPO 2302/2306 0800 FG BKN002 is used, not 'no'", () => {
    const s = selectRunway({
      icao: "UBBB",
      operation: "arrival",
      at: new Date("2026-12-23T03:00:00Z"),
      runways: index.get("UBBB")!,
      taf: parseTaf("TAF UBBB 222300Z 2300/2324 13005KT 9999 BKN030 TEMPO 2302/2306 0800 FG BKN002", ref),
      notams: [],
    });
    const g = s.weather.taf!.groups.find((x) => x.label === "TAF TEMPO 2302/2306")!;
    expect(g.applies).toBe(true);
    expect(g.reason).toBe(
      "Gives no wind, so the wind before it holds. Worse visibility 800 m; ceiling 200 ft (BKN002); fog (FG) in the window: counts",
    );
  });

  it("a TEMPO with weaker wind but fog: the wind is left out, the fog counts", () => {
    const s = selectRunway({
      icao: "UBBB",
      operation: "arrival",
      at: new Date("2026-12-23T03:00:00Z"),
      runways: index.get("UBBB")!,
      taf: parseTaf("TAF UBBB 222300Z 2300/2324 13015KT 9999 BKN030 TEMPO 2302/2306 13005KT 0800 FG", ref),
      notams: [],
    });
    expect(s.windScenarios.map((w) => w.label)).toEqual(["TAF base"]);
    const g = s.weather.taf!.groups.find((x) => x.label === "TAF TEMPO 2302/2306")!;
    expect(g.applies).toBe(true);
    expect(g.reason).toMatch(/Wind improvement for RWY .*: left out\. Worse visibility 800 m; fog \(FG\) in the window: counts$/);
  });
});
