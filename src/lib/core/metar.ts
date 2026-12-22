import type { Metar } from "./types";
import { parseWindGroup } from "./wind";
import { resolveDayHour } from "./time";

/** Parse a raw METAR/SPECI. The reference date resolves the day/hour group to a full date. */
export function parseMetar(raw: string, ref: Date = new Date()): Metar {
  const text = raw.trim().replace(/\s+/g, " ");
  const time = text.match(/\b(\d{2})(\d{2})(\d{2})Z\b/);
  // Only look for the wind before any trend or remarks.
  const body = text.split(/\b(?:RMK|NOSIG|BECMG|TEMPO)\b/)[0];
  return {
    raw: text,
    observedAt: time ? resolveDayHour(+time[1], +time[2], +time[3], ref) : undefined,
    wind: parseWindGroup(body),
  };
}
