import type { Operation } from "./types";

/** Operator minima for one runway end (or all) and one operation (or both). */
export interface Minimum {
  /** Runway end designator, e.g. "32R", or "ALL". */
  runway: string;
  operation: Operation | "both";
  /** Lowest ceiling allowed, ft. 0 means no ceiling minimum. */
  ceilingFt: number;
  /** Lowest visibility allowed, m. */
  visibilityM: number;
  /** The line as entered. */
  line: string;
}

/**
 * One minimum per line: runway, operation, ceiling in ft, visibility in m.
 *   32R ARR 200 550
 *   14L ARR 400 1500
 *   ALL DEP 0 400
 * Runway can be ALL; operation ARR, DEP or ALL; "RWY" in front and "/" or "," between are fine.
 * Lines starting with # are notes.
 */
export function parseMinima(text: string): { minima: Minimum[]; errors: string[] } {
  const minima: Minimum[] = [];
  const errors: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const t = line
      .toUpperCase()
      .replace(/[,/;]/g, " ")
      .replace(/\b(FT|M)\b/g, " ")
      .split(/\s+/)
      .filter((x) => x && x !== "RWY");
    const m = t.length === 4 && /^(\d{1,2}[LCR]?|ALL)$/.test(t[0]) && /^(ARR|DEP|ALL|LDG|TKOF|TO)$/.test(t[1]) && /^\d+$/.test(t[2]) && /^\d+$/.test(t[3]);
    if (!m) {
      errors.push(`Minima line not understood: "${line}". Use: runway operation ceiling-ft visibility-m, e.g. 32R ARR 200 550`);
      continue;
    }
    const op = t[1] === "ARR" || t[1] === "LDG" ? "arrival" : t[1] === "ALL" ? "both" : "departure";
    minima.push({ runway: t[0] === "ALL" ? "ALL" : normIdent(t[0]), operation: op, ceilingFt: +t[2], visibilityM: +t[3], line });
  }
  return { minima, errors };
}

const normIdent = (s: string) => s.replace(/^0(?=\d)/, "").toUpperCase();

/** The most specific minimum for this runway end and operation: runway+op, runway, ALL+op, ALL. */
export function minimumFor(minima: Minimum[], ident: string, operation: Operation): Minimum | undefined {
  const id = normIdent(ident);
  const score = (m: Minimum) =>
    (m.runway === id ? 2 : m.runway === "ALL" ? 0 : -10) + (m.operation === operation ? 1 : m.operation === "both" ? 0 : -10);
  return minima
    .map((m) => ({ m, s: score(m) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s)[0]?.m;
}
