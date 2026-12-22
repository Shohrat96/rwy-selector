import type { Wind, WindComponents } from "./types";

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Signed angle a - b folded into [-180, 180). */
export function angleDiff(a: number, b: number): number {
  return ((((a - b) % 360) + 540) % 360) - 180;
}

/**
 * Head/crosswind for one wind direction and speed on a runway heading (both degrees true).
 * Headwind is negative for a tailwind.
 */
export function componentsFor(
  windDirTrue: number,
  speedKt: number,
  runwayHeadingTrue: number,
): WindComponents {
  const angle = angleDiff(windDirTrue, runwayHeadingTrue);
  const head = speedKt * Math.cos(toRad(angle));
  const cross = speedKt * Math.sin(toRad(angle));
  const round = (n: number) => Math.round(n * 10) / 10 + 0; // +0 turns -0 into 0
  return {
    headwindKt: round(head),
    crosswindKt: round(Math.abs(cross)),
    crosswindFrom: Math.abs(cross) < 0.05 ? undefined : cross < 0 ? "left" : "right",
  };
}

/**
 * Worst-case components of a reported wind on a runway.
 * - calm: zero
 * - VRB: the wind can come from anywhere, so the full speed is both tailwind and crosswind
 * - dddVddd: every direction in the arc is checked
 * Worst means the least headwind (most tailwind) and the most crosswind, taken separately.
 */
export function worstComponents(
  wind: Wind,
  runwayHeadingTrue: number,
  useGusts: boolean,
): WindComponents {
  const speed = useGusts && wind.gustKt ? Math.max(wind.gustKt, wind.speedKt) : wind.speedKt;
  if (wind.isCalm || speed === 0) return { headwindKt: 0, crosswindKt: 0 };
  if (wind.directionTrue === null || wind.isVariable) {
    return { headwindKt: -speed, crosswindKt: speed };
  }
  const directions = arcDirections(wind);
  let worstHead = Infinity;
  let worstCross: WindComponents | undefined;
  for (const d of directions) {
    const c = componentsFor(d, speed, runwayHeadingTrue);
    if (c.headwindKt < worstHead) worstHead = c.headwindKt;
    if (!worstCross || c.crosswindKt > worstCross.crosswindKt) worstCross = c;
  }
  return {
    headwindKt: worstHead,
    crosswindKt: worstCross!.crosswindKt,
    crosswindFrom: worstCross!.crosswindFrom,
  };
}

/** The mean wind's components (no gusts, no variability) for display. */
export function steadyComponents(wind: Wind, runwayHeadingTrue: number): WindComponents {
  if (wind.isCalm || wind.speedKt === 0) return { headwindKt: 0, crosswindKt: 0 };
  if (wind.directionTrue === null) return { headwindKt: -wind.speedKt, crosswindKt: wind.speedKt };
  return componentsFor(wind.directionTrue, wind.speedKt, runwayHeadingTrue);
}

function arcDirections(wind: Wind): number[] {
  const base = wind.directionTrue as number;
  if (wind.variableFrom === undefined || wind.variableTo === undefined) return [base];
  const span = (wind.variableTo - wind.variableFrom + 360) % 360;
  const out: number[] = [];
  for (let s = 0; s <= span; s += 5) out.push((wind.variableFrom + s) % 360);
  out.push(wind.variableTo);
  out.push(base);
  return out;
}

export function describeWind(w: Wind): string {
  if (w.isCalm) return "calm";
  const dir = w.directionTrue === null ? "VRB" : String(w.directionTrue).padStart(3, "0") + "°";
  const gust = w.gustKt ? ` gusting ${w.gustKt}` : "";
  const varArc =
    w.variableFrom !== undefined && w.variableTo !== undefined
      ? ` (varying ${pad(w.variableFrom)}–${pad(w.variableTo)}°)`
      : "";
  return `${dir} ${w.speedKt} kt${gust}${varArc}`;
}

const pad = (n: number) => String(n).padStart(3, "0");

/** Parse a wind group such as 24015G25KT, VRB03KT, 00000KT, 12008MPS plus an optional 090V150. */
export function parseWindGroup(text: string): Wind | undefined {
  const m = text.match(/\b(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS|KMH)\b(?:\s+(\d{3})V(\d{3})\b)?/);
  if (!m) return undefined;
  const factor = m[4] === "MPS" ? 1.943844 : m[4] === "KMH" ? 0.539957 : 1;
  const speed = Math.round(Number(m[2]) * factor);
  const gust = m[3] ? Math.round(Number(m[3]) * factor) : undefined;
  const isVrb = m[1] === "VRB";
  const dir = isVrb ? null : Number(m[1]) % 360;
  const wind: Wind = {
    directionTrue: dir,
    speedKt: speed,
    gustKt: gust,
    isVariable: isVrb,
    isCalm: !isVrb && Number(m[1]) === 0 && speed === 0,
  };
  if (m[5] && m[6]) {
    wind.variableFrom = Number(m[5]);
    wind.variableTo = Number(m[6]);
  }
  return wind;
}
