import { describe, expect, it } from "vitest";
import { parseMetar } from "@/lib/core/metar";
import { parseTaf, tafWindsAt } from "@/lib/core/taf";
import { CAPTURED_AT, KJFK, UBBB } from "./fixtures/live-2026-12-22";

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

describe("TAF", () => {
  it("applies a finished BECMG change and lists a TEMPO", () => {
    const taf = parseTaf(UBBB.taf, CAPTURED_AT);
    expect(taf.validFrom?.toISOString()).toBe("2026-12-22T12:00:00.000Z");
    expect(taf.validTo?.toISOString()).toBe("2026-12-23T12:00:00.000Z");
    const w = tafWindsAt(taf, new Date("2026-12-22T21:00:00Z"));
    expect(w.prevailing?.wind).toMatchObject({ directionTrue: 90, speedKt: 5 });
    expect(w.alternatives.map((a) => a.description)).toContain("TAF TEMPO");
    expect(w.alternatives[0].wind.isVariable).toBe(true);
  });

  it("follows FM groups", () => {
    const taf = parseTaf(KJFK.taf, CAPTURED_AT);
    const w = tafWindsAt(taf, new Date("2026-12-23T17:30:00Z"));
    expect(w.prevailing?.wind).toMatchObject({ directionTrue: 150, speedKt: 17, gustKt: 26 });
  });

  it("keeps the old wind as an alternative during a BECMG transition", () => {
    const taf = parseTaf(UBBB.taf, CAPTURED_AT);
    const w = tafWindsAt(taf, new Date("2026-12-23T07:00:00Z"));
    expect(w.prevailing?.wind).toMatchObject({ directionTrue: 130, speedKt: 12 });
    expect(w.alternatives.some((a) => a.description.includes("before BECMG"))).toBe(true);
  });
});
