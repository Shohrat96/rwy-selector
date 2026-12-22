import { describe, expect, it } from "vitest";
import { parseMetar } from "@/lib/core/metar";
import { parseTaf, tafGroupDecisions, tafWindScenarios } from "@/lib/core/taf";
import { CAPTURED_AT, KJFK, UBBB } from "./fixtures/live-2026-12-22";
import { PROB_TAF } from "./fixtures/taf-groups";

const t = (iso: string) => new Date(iso);
const at = (taf: ReturnType<typeof parseTaf>, iso: string, windowMin = 0) =>
  tafWindScenarios(taf, new Date(t(iso).getTime() - windowMin * 60_000), new Date(t(iso).getTime() + windowMin * 60_000));
const labels = (s: ReturnType<typeof at>) => s.map((x) => x.label);

describe("METAR", () => {
  it("reads the wind and time of a real report", () => {
    const m = parseMetar(UBBB.metar, CAPTURED_AT);
    expect(m.observedAt?.toISOString()).toBe("2026-12-22T16:00:00.000Z");
    expect(m.wind).toMatchObject({ directionTrue: 100, speedKt: 6 });
  });

  it("ignores wind-like groups in remarks", () => {
    expect(parseMetar(KJFK.metar, CAPTURED_AT).wind).toMatchObject({ directionTrue: 330, speedKt: 4 });
  });
});

describe("TAF parsing", () => {
  it("splits every change group with its own validity and text", () => {
    const taf = parseTaf(UBBB.taf, CAPTURED_AT);
    expect(taf.validFrom?.toISOString()).toBe("2026-12-22T12:00:00.000Z");
    expect(taf.validTo?.toISOString()).toBe("2026-12-23T12:00:00.000Z");
    expect(taf.periods.map((p) => p.change)).toEqual(["BASE", "TEMPO", "BECMG", "TEMPO", "BECMG"]);
    expect(taf.periods[3].text).toBe("TEMPO 2220/2305 VRB04KT 3000 BR SCT005");
    expect(taf.periods[3].to.toISOString()).toBe("2026-12-23T05:00:00.000Z");
  });

  it("reads PROB30, PROB40 TEMPO and FM groups", () => {
    const taf = parseTaf(PROB_TAF, CAPTURED_AT);
    expect(taf.periods.map((p) => [p.change, p.probability ?? null, p.tempo ?? false])).toEqual([
      ["BASE", null, false],
      ["PROB", 30, false],
      ["PROB", 40, true],
      ["FM", null, false],
    ]);
    // The base forecast ends where the FM group starts.
    expect(taf.periods[0].to.toISOString()).toBe("2026-12-23T12:00:00.000Z");
  });
});

describe("TAF groups at a time (UBBB, real TAF 221103Z)", () => {
  const taf = parseTaf(UBBB.taf, CAPTURED_AT);

  it("after a finished BECMG: only the new wind; a weaker TEMPO (VRB04 over 09005KT) is left out", () => {
    const s = at(taf, "2026-12-22T21:00:00Z");
    expect(labels(s)).toEqual(["TAF BECMG 2214/2216"]);
    expect(s[0].wind).toMatchObject({ directionTrue: 90, speedKt: 5 });
  });

  it("a stronger TEMPO (14012KT over 11008KT) counts", () => {
    const s = at(taf, "2026-12-22T13:00:00Z");
    expect(labels(s)).toEqual(["TAF base", "TAF TEMPO 2212/2214"]);
    expect(s[1]).toMatchObject({ kind: "temporary", temporaryRule: "deterioration" });
  });

  it("an improving BECMG (11008KT to 09005KT) counts only from the end of its change", () => {
    expect(labels(at(taf, "2026-12-22T15:00:00Z"))).toEqual(["TAF base"]);
    expect(labels(at(taf, "2026-12-22T15:59:00Z"))).toEqual(["TAF base"]);
    expect(labels(at(taf, "2026-12-22T16:00:00Z"))).toEqual(["TAF BECMG 2214/2216"]);
  });

  it("a deteriorating BECMG (09005KT to 13012KT) counts from the start of its change", () => {
    expect(labels(at(taf, "2026-12-23T05:59:00Z"))).toEqual(["TAF BECMG 2214/2216"]);
    expect(labels(at(taf, "2026-12-23T06:00:00Z"))).toEqual(["TAF BECMG 2306/2308"]);
  });

  it("a group's end time is not part of it", () => {
    expect(labels(at(taf, "2026-12-22T13:59:00Z"))).toContain("TAF TEMPO 2212/2214");
    expect(labels(at(taf, "2026-12-22T14:00:00Z"))).not.toContain("TAF TEMPO 2212/2214");
  });

  it("a ±60 minute window picks up groups that start or end close by", () => {
    expect(labels(at(taf, "2026-12-22T14:30:00Z"))).not.toContain("TAF TEMPO 2212/2214");
    expect(labels(at(taf, "2026-12-22T14:30:00Z", 60))).toContain("TAF TEMPO 2212/2214");
  });
});

describe("TAF FM groups (KJFK, real TAF 221430Z)", () => {
  const taf = parseTaf(KJFK.taf, CAPTURED_AT);

  it("an FM group starts at its own minute and ends the one before", () => {
    const s = at(taf, "2026-12-23T17:00:00Z");
    expect(labels(s)).toEqual(["TAF FM231700"]);
    expect(s[0].wind).toMatchObject({ directionTrue: 150, speedKt: 17, gustKt: 26 });
    expect(labels(at(taf, "2026-12-23T16:59:00Z"))).toEqual(["TAF FM231400"]);
  });

  it("a TEMPO inside the base period", () => {
    expect(labels(at(taf, "2026-12-22T16:00:00Z"))).toEqual(["TAF base", "TAF TEMPO 2215/2217"]);
  });
});

describe("TAF PROB groups", () => {
  const taf = parseTaf(PROB_TAF, CAPTURED_AT);

  it("PROB30 overnight", () => {
    const s = at(taf, "2026-12-22T23:00:00Z");
    expect(labels(s)).toEqual(["TAF base", "TAF PROB30 2220/2302"]);
    expect(s[1].wind).toMatchObject({ directionTrue: 340, speedKt: 18, gustKt: 30 });
  });

  it("PROB40 TEMPO in the morning is left out in all cases (OM-A)", () => {
    expect(labels(at(taf, "2026-12-23T06:00:00Z"))).toEqual(["TAF base"]);
  });

  it("FM replaces everything after it", () => {
    expect(labels(at(taf, "2026-12-23T12:00:00Z"))).toEqual(["TAF FM231200"]);
  });
});

describe("why each TAF group is used or left out", () => {
  const taf = parseTaf(UBBB.taf, CAPTURED_AT);

  it("gives a reason for every group, in Zulu", () => {
    const d = tafGroupDecisions(taf, t("2026-12-23T05:00:00Z"), t("2026-12-23T07:00:00Z"));
    expect(d).toHaveLength(5);
    const byText = Object.fromEntries(d.map((g) => [g.label, g]));
    expect(byText["TAF base"]).toMatchObject({ applies: false });
    expect(byText["TAF base"].reason).toBe("Ends 22 1600Z (replaced by a BECMG change), before the window 23 0500Z–23 0700Z");
    expect(byText["TAF BECMG 2214/2216"].reason).toBe(
      "In force 22 1600Z–23 0600Z, overlaps the window 23 0500Z–23 0700Z. Improvement: counts from the end of the change, 22 1600Z; the wind before it holds until then",
    );
    expect(byText["TAF BECMG 2306/2308"].reason).toMatch(/Deterioration: counts from the start of the change, 23 0600Z$/);
    expect(byText["TAF TEMPO 2220/2305"].reason).toBe("Ends 23 0500Z, before the window 23 0500Z–23 0700Z. Wind improvement: left out");
    expect(byText["TAF BECMG 2306/2308"]).toMatchObject({ applies: true });
  });

  it("says when a later group has not started yet", () => {
    const d = tafGroupDecisions(taf, t("2026-12-22T13:00:00Z"), t("2026-12-22T13:00:00Z"));
    expect(d.find((g) => g.label === "TAF BECMG 2306/2308")!.reason).toMatch(/^Starts 23 0600Z, after the time asked, 22 1300Z\. Deterioration/);
  });

  it("explains a group that gives no wind", () => {
    const noWind = parseTaf("TAF UBBB 221103Z 2212/2312 11008KT 9999 BKN030 TEMPO 2220/2305 3000 BR", CAPTURED_AT);
    const d = tafGroupDecisions(noWind, t("2026-12-22T21:00:00Z"), t("2026-12-22T21:00:00Z"));
    expect(d[1]).toMatchObject({ applies: false, reason: "Gives no wind, so the wind before it still holds" });
  });
});
