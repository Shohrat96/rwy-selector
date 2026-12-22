import type { BriefingRequest } from "./briefing";
import type { Limits, Operation } from "./core/types";

export class BadRequest extends Error {}

/** Shared validation for the API (query string or JSON body) and the CLI. */
export function toBriefingRequest(p: Record<string, unknown>): BriefingRequest {
  const icao = String(p.icao ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(icao)) throw new BadRequest("icao must be a 4-letter ICAO code, e.g. UBBB");
  const opRaw = String(p.op ?? p.operation ?? "departure").toLowerCase();
  const operation: Operation = opRaw.startsWith("arr") || opRaw === "landing" ? "arrival" : "departure";
  let at: Date | undefined;
  if (p.time) {
    at = new Date(String(p.time));
    if (Number.isNaN(at.getTime())) throw new BadRequest("time must be an ISO date, e.g. 2026-12-22T18:00Z");
  }
  const limits: Partial<Limits> = {};
  const n = (v: unknown) => (v === undefined || v === null || v === "" ? undefined : Number(v));
  const tail = n(p.maxTail);
  const cross = n(p.maxCross);
  if (tail !== undefined) {
    if (!(tail >= 0 && tail <= 30)) throw new BadRequest("maxTail must be 0–30 kt");
    limits.maxTailwindKt = tail;
  }
  if (cross !== undefined) {
    if (!(cross >= 0 && cross <= 60)) throw new BadRequest("maxCross must be 0–60 kt");
    limits.maxCrosswindKt = cross;
  }
  const win = n(p.tafWindow);
  if (win !== undefined) {
    if (!(win >= 0 && win <= 360)) throw new BadRequest("tafWindow must be 0–360 minutes");
    limits.tafWindowMin = win;
  }
  if (p.tempo !== undefined) limits.includeTemporary = !["0", "false", "no"].includes(String(p.tempo).toLowerCase());
  if (p.gusts !== undefined) limits.useGusts = !["0", "false", "no"].includes(String(p.gusts).toLowerCase());
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.slice(0, 200_000) : undefined);
  const pasted = { metar: str(p.metar), taf: str(p.taf), notams: str(p.notams) };
  return {
    icao,
    operation,
    at,
    limits,
    minima: typeof p.minima === "string" && p.minima.trim() ? p.minima.slice(0, 20_000) : undefined,
    pasted: pasted.metar || pasted.taf || pasted.notams ? pasted : undefined,
  };
}
