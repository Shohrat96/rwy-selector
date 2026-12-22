import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { interpretNotam, isActiveAt, parseNotam, splitNotams } from "@/lib/core/notam";
import { indexOurAirportsRunways } from "@/lib/core/runways";
import { CAPTURED_AT, KJFK, UBBB } from "./fixtures/live-2026-12-22";

const index = indexOurAirportsRunways(readFileSync(new URL("./fixtures/runways-subset.csv", import.meta.url), "utf8"));
const ubbb = index.get("UBBB")!;
const kjfk = index.get("KJFK")!;
const byId = (text: string) => Object.fromEntries(splitNotams(text).map(parseNotam).map((n) => [n.id, n]));

describe("NOTAM parsing", () => {
  it("splits and parses ICAO NOTAMs", () => {
    const n = byId(UBBB.notams)["A0337/26"];
    expect(n).toMatchObject({ kind: "NOTAMN", qCode: "QMRLT", location: "UBBB", text: "RWY 17/35 NOT AVBL FOR LDG AT NIGHT" });
    expect(n.start?.toISOString()).toBe("2026-12-21T15:00:00.000Z");
    expect(n.end?.toISOString()).toBe("2026-12-26T15:00:00.000Z");
    expect(Object.keys(byId(UBBB.notams))).toHaveLength(11);
  });

  it("parses the FAA domestic format", () => {
    const n = byId(KJFK.notams)["JFK 12/197"];
    expect(n).toMatchObject({ kind: "DOMESTIC", text: "RWY 13L RLLS U/S" });
    expect(n.end?.toISOString()).toBe("2027-01-05T23:59:00.000Z");
  });

  it("knows when a NOTAM is in force", () => {
    const n = byId(UBBB.notams)["A0338/26"]; // starts 23 Dec 04:00Z
    expect(isActiveAt(n, CAPTURED_AT)).toBe(false);
    expect(isActiveAt(n, new Date("2026-12-23T05:00:00Z"))).toBe(true);
  });
});

describe("NOTAM meaning", () => {
  it("reads a landing-at-night restriction on both ends", () => {
    const [eff] = interpretNotam(byId(UBBB.notams)["A0337/26"], ubbb);
    expect(eff).toMatchObject({ type: "runway-restricted", operations: ["arrival"], nightOnly: true });
    expect(eff.runwayEnds.sort()).toEqual(["17", "35"]);
  });

  it("does not treat a taxiway closure next to a runway as a runway closure", () => {
    const n = byId(KJFK.notams);
    for (const id of ["A0072/26", "12/408"]) {
      const effects = interpretNotam(n[id], kjfk);
      expect(effects.every((e) => e.type === "runway-info")).toBe(true);
    }
  });

  it("treats runway lighting outages as information", () => {
    const n = byId(KJFK.notams);
    for (const id of ["A0101/26", "A9760/26", "JFK 12/197", "A9751/26"]) {
      expect(interpretNotam(n[id], kjfk).map((e) => e.type)).toEqual(["runway-info"]);
    }
  });

  it("closes the whole runway for 'RWY xx CLSD'", () => {
    const n = parseNotam("A1234/26 NOTAMN Q) UBBA/QMRLC/IV/NBO/A /000/999/4028N05003E005 A) UBBB B) 2612220000 C) 2612240000 E) RWY 16 CLSD");
    const [eff] = interpretNotam(n, ubbb);
    expect(eff.type).toBe("runway-closed");
    expect(eff.runwayEnds.sort()).toEqual(["16", "34"]);
  });

  it("reads daily closure windows", () => {
    const n = parseNotam("A1235/26 NOTAMN Q) UBBA/QMRLC/IV/NBO/A /000/999/4028N05003E005 A) UBBB B) 2612220000 C) 2612240000 E) RWY 17/35 CLSD DAILY 2000-0400");
    const [eff] = interpretNotam(n, ubbb);
    expect(eff).toMatchObject({ type: "runway-restricted", dailyWindowUtc: { fromMin: 1200, toMin: 240 } });
  });

  it("closes everything for an aerodrome closure", () => {
    const n = parseNotam("A1236/26 NOTAMN Q) UBBA/QFALC/IV/NBO/A /000/999/4028N05003E005 A) UBBB B) 2612220000 C) 2612240000 E) AD CLSD");
    expect(interpretNotam(n, ubbb)[0].type).toBe("aerodrome-closed");
  });
});
