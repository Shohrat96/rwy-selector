import { describe, expect, it } from "vitest";
import { componentsFor, parseWindGroup, worstComponents } from "@/lib/core/wind";

describe("wind components", () => {
  it("matches the textbook case: runway 27, wind 240/18", () => {
    const c = componentsFor(240, 18, 270);
    expect(c.headwindKt).toBeCloseTo(15.6, 1);
    expect(c.crosswindKt).toBeCloseTo(9, 1);
    expect(c.crosswindFrom).toBe("left");
  });

  it("gives a tailwind as negative headwind", () => {
    expect(componentsFor(90, 10, 270).headwindKt).toBe(-10);
  });

  it("treats VRB as the worst case", () => {
    const w = parseWindGroup("VRB05KT")!;
    expect(worstComponents(w, 120, true)).toEqual({ headwindKt: -5, crosswindKt: 5 });
  });

  it("counts gusts when asked", () => {
    const w = parseWindGroup("27015G25KT")!;
    expect(worstComponents(w, 360, true).crosswindKt).toBe(25);
    expect(worstComponents(w, 360, false).crosswindKt).toBe(15);
  });

  it("checks every direction of a variable arc", () => {
    const w = parseWindGroup("30010KT 270V330")!;
    // runway 30 (300°): at 270 or 330 the crosswind is 10*sin(30) = 5
    expect(worstComponents(w, 300, true).crosswindKt).toBeCloseTo(5, 1);
  });

  it("parses calm and metres per second", () => {
    expect(parseWindGroup("00000KT")!.isCalm).toBe(true);
    expect(parseWindGroup("09005MPS")!.speedKt).toBe(10);
  });
});
