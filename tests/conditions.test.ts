import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseConditions } from "@/lib/core/conditions";
import { parseTaf, tafWindScenarios } from "@/lib/core/taf";
import { selectRunway } from "@/lib/core/select";
import { indexOurAirportsRunways } from "@/lib/core/runways";
import { CAPTURED_AT } from "./fixtures/live-2026-12-22";

const index = indexOurAirportsRunways(readFileSync(new URL("./fixtures/runways-subset.csv", import.meta.url), "utf8"));

describe("ceiling and visibility from one group", () => {
  it("lowest BKN/OVC/VV is the ceiling; FEW/SCT, NSC and CAVOK mean none; no cloud group means the group does not say", () => {
    expect(parseConditions("27010KT 7000 BKN020 OVC050")).toMatchObject({ visibility: { m: 7000, text: "7000" }, ceiling: { ft: 2000, text: "BKN020" } });
    expect(parseConditions("0800 FG VV002").ceiling).toEqual({ ft: 200, text: "VV002" });
    expect(parseConditions("9999 FEW030 SCT050").ceiling).toEqual({ ft: null, text: "FEW030" });
    expect(parseConditions("CAVOK")).toMatchObject({ visibility: { m: 10000, text: "CAVOK" }, ceiling: { ft: null, text: "CAVOK" } });
    expect(parseConditions("4000 BR")).toEqual({ visibility: { m: 4000, text: "4000" }, weather: ["BR"] });
    expect(parseConditions("17008KT P6SM FEW150").visibility?.m).toBeGreaterThanOrEqual(9999);
    expect(parseConditions("1 1/2SM BR OVC004")).toMatchObject({ visibility: { m: 2414, text: "1 1/2SM" }, ceiling: { ft: 400, text: "OVC004" } });
  });
});

describe("OM-A: ceiling carried forward, PROB TEMPO left out, PROB alone like a TEMPO", () => {
  const RAW =
    "TAF LTCG 222300Z 2300/2324 27010KT 9999 BKN030 BECMG 2302/2304 BKN015 TEMPO 2304/2308 4000 BR PROB30 TEMPO 2304/2306 0800 FG VV002 25030KT PROB40 2306/2308 1500 BR OVC008";
  const pick = (at: string, tafWindowMin = 0) =>
    selectRunway({
      icao: "LTCG",
      operation: "arrival",
      at: new Date(at),
      runways: index.get("LTCG")!,
      taf: parseTaf(RAW, CAPTURED_AT),
      notams: [],
      limits: { tafWindowMin },
    });

  it("0500Z: ceiling 1,500 ft from the BECMG (a lower ceiling counts from the start), visibility 4000 m from the TEMPO", () => {
    const s = pick("2026-12-23T05:00:00Z");
    expect(s.conditions?.ceiling).toMatchObject({ value: 1500, text: "BKN015", by: "TAF BECMG 2302/2304" });
    expect(s.conditions?.visibility).toMatchObject({ value: 4000, by: "TAF TEMPO 2304/2308" });
  });

  it("a TEMPO with no cloud group keeps the prevailing ceiling, shown as carried", () => {
    const g = pick("2026-12-23T05:00:00Z").weather.taf!.groups.find((x) => x.label === "TAF TEMPO 2304/2308")!;
    expect(g.ceiling).toMatchObject({ value: 1500, text: "BKN015", carriedFrom: "TAF BECMG 2302/2304", counts: false });
    expect(g.visibility).toMatchObject({ value: 4000, counts: true });
  });

  it("a BECMG with no visibility keeps the base visibility", () => {
    const g = pick("2026-12-23T05:00:00Z").weather.taf!.groups.find((x) => x.label === "TAF BECMG 2302/2304")!;
    expect(g.visibility).toMatchObject({ value: 9999, carriedFrom: "TAF base" });
  });

  it("PROB30 TEMPO is left out in all cases: its VV002, 0800 and 250/30 never count", () => {
    const s = pick("2026-12-23T05:00:00Z");
    const g = s.weather.taf!.groups.find((x) => x.label === "TAF PROB30 TEMPO 2304/2306")!;
    expect(g.applies).toBe(false);
    expect(g.reason).toBe("PROB30 TEMPO: left out in all cases (OM-A)");
    expect(g.ceiling?.counts).toBe(false);
    expect(s.conditions?.ceiling?.value).toBe(1500);
    expect(s.windScenarios.map((w) => w.label)).not.toContain("TAF PROB30 TEMPO 2304/2306");
    expect(tafWindScenarios(parseTaf(RAW, CAPTURED_AT), new Date("2026-12-23T05:00:00Z"), new Date("2026-12-23T05:00:00Z")).map((w) => w.label)).toEqual([
      "TAF base",
    ]);
  });

  it("PROB40 alone counts like a TEMPO when it is worse: 0630Z gives OVC008 and 1500 m", () => {
    const s = pick("2026-12-23T06:30:00Z");
    expect(s.conditions?.ceiling).toMatchObject({ value: 800, by: "TAF PROB40 2306/2308" });
    expect(s.conditions?.visibility).toMatchObject({ value: 1500, by: "TAF PROB40 2306/2308" });
  });

  it("FM with no cloud group keeps the ceiling before it", () => {
    const s = selectRunway({
      icao: "LTCG",
      operation: "arrival",
      at: new Date("2026-12-23T07:00:00Z"),
      runways: index.get("LTCG")!,
      taf: parseTaf("TAF LTCG 222300Z 2300/2324 27010KT 9999 OVC012 FM230600 29012KT 6000", CAPTURED_AT),
      notams: [],
      limits: { tafWindowMin: 0 },
    });
    expect(s.conditions?.ceiling).toMatchObject({ value: 1200, carriedFrom: "TAF base" });
    expect(s.conditions?.visibility).toMatchObject({ value: 6000, by: "TAF FM230600" });
  });
});
