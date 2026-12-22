import type { Notam, NotamEffect, Operation, RunwayEnd } from "./types";
import { parseNotamDate } from "./time";

/* ------------------------------------------------------------------ parsing */

/** Parse one NOTAM in ICAO format (Q/A/B/C/D/E items) or the FAA domestic "!JFK 12/197 ..." format. */
export function parseNotam(raw: string): Notam {
  const text = raw.replace(/\r/g, "").replace(/[ \t]+/g, " ").trim();
  const flat = text.replace(/\n/g, " ");

  if (flat.startsWith("!")) return parseDomestic(flat);

  const head = flat.match(/^((?:[A-Z]\d{4}\/\d{2})|(?:\d{2}\/\d{3,4}))\s+(NOTAM[NRC])\b/);
  const item = (letter: string, next: string) => {
    const re = new RegExp(`\\b${letter}\\)\\s*(.*?)\\s*(?=\\b(?:${next})\\)|$)`);
    return flat.match(re)?.[1]?.trim();
  };
  const q = item("Q", "A");
  const a = item("A", "B");
  const b = item("B", "C|D|E");
  const c = item("C", "D|E");
  const d = item("D", "E");
  const e = flat.match(/\bE\)\s*([\s\S]*?)\s*(?=\b[FG]\)\s|$)/)?.[1]?.trim() ?? flat;

  const qCode = q?.match(/\/(Q[A-Z]{4})\//)?.[1];
  let end: Date | null | undefined;
  let endIsEstimate = false;
  if (c) {
    if (/^PERM/.test(c)) end = null;
    else {
      endIsEstimate = /EST$/.test(c);
      end = parseNotamDate(c.replace(/EST$/, "").trim());
    }
  }
  return {
    id: head?.[1] ?? fallbackId(flat),
    kind: (head?.[2] as Notam["kind"]) ?? "UNKNOWN",
    raw: text,
    qCode,
    location: a?.split(/\s+/)[0],
    start: b ? parseNotamDate(b) : undefined,
    end,
    endIsEstimate,
    schedule: d || undefined,
    text: e,
  };
}

function parseDomestic(flat: string): Notam {
  // !JFK 12/197 JFK RWY 13L RLLS U/S 2612091524-2701052359
  const m = flat.match(/^!(\S+)\s+(\d{2}\/\d{3,4})\s+(\S+)\s+(.*?)\s*(\d{10})-(\d{10}|PERM)(EST)?\s*$/);
  if (!m) return { id: fallbackId(flat), kind: "DOMESTIC", raw: flat, text: flat.replace(/^!\S+\s+\S+\s+\S+\s+/, "") };
  return {
    id: `${m[1]} ${m[2]}`,
    kind: "DOMESTIC",
    raw: flat,
    location: m[3],
    start: parseNotamDate(m[5]),
    end: m[6] === "PERM" ? null : parseNotamDate(m[6]),
    endIsEstimate: Boolean(m[7]),
    text: m[4],
  };
}

function fallbackId(flat: string): string {
  return flat.match(/\b[A-Z]\d{4}\/\d{2}\b/)?.[0] ?? flat.slice(0, 24);
}

/**
 * Split pasted text holding several NOTAMs into single NOTAMs.
 * A new NOTAM starts at a line that begins with a NOTAM number (A1234/26, 12/408), "!" or "Q)".
 */
export function splitNotams(text: string): string[] {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  let cur: string[] = [];
  for (const line of lines) {
    if (/^\s*(?:(?:[A-Z]\d{4}\/\d{2}|\d{2}\/\d{3,4})\s+NOTAM[NRC]|!\S+\s+\d{2}\/\d{3,4}|Q\)\s)/.test(line) && cur.length) {
      out.push(cur.join("\n"));
      cur = [];
    }
    if (line.trim()) cur.push(line);
  }
  if (cur.length) out.push(cur.join("\n"));
  return out;
}

/* ------------------------------------------------------------------ timing */

export function isActiveAt(n: Notam, at: Date): boolean {
  if (n.kind === "NOTAMC") return false;
  const t = at.getTime();
  if (n.start && t < n.start.getTime()) return false;
  if (n.end && t > n.end.getTime()) return false;
  return true;
}

/* ------------------------------------------------------------------ meaning */

/** "4L" -> "04L", "16" -> "16". */
export function normaliseIdent(ident: string): string {
  const m = ident.toUpperCase().match(/^(\d{1,2})([LRC]?)$/);
  if (!m) return ident.toUpperCase();
  return m[1].padStart(2, "0") + m[2];
}

const DESIGNATOR = String.raw`\d{1,2}[LRC]?(?:\/\d{1,2}[LRC]?)?`;

/** Runway designators named right after RWY/RWYS at the start of a clause, e.g. "RWY 17/35", "RWYS 16/34 AND 17/35". */
function leadingRunways(e: string): string[][] {
  const m = e.match(new RegExp(`^\\s*RWYS?\\s+((?:${DESIGNATOR})(?:\\s*(?:,|AND|&)\\s*(?:${DESIGNATOR}))*)`));
  if (!m) return [];
  return m[1]
    .split(/\s*(?:,|AND|&)\s*/)
    .filter(Boolean)
    .map((d) => d.split("/").map(normaliseIdent));
}

/** Every runway designator mentioned anywhere in the text (for informational notes). */
function mentionedRunways(e: string): string[][] {
  const out: string[][] = [];
  const re = new RegExp(`\\bRWYS?\\s+(${DESIGNATOR})`, "g");
  for (const m of e.matchAll(re)) out.push(m[1].split("/").map(normaliseIdent));
  return out;
}

const CLOSED = /\b(CLSD|CLOSED)\b/;
const NOT_AVBL = /\b(NOT\s+AVBL|NOT\s+AVAILABLE|U\/S|UNSERVICEABLE)\b/;
const LANDING = /\b(LDG|LANDING|ARR|ARRIVALS?|APCH)\b/;
const TAKEOFF = /\b(TKOF|TAKE-?OFF|DEP|DEPARTURES?)\b/;
const NIGHT = /\b(AT\s+NIGHT|NIGHT\s+TIME|DURING\s+NIGHT|NGT)\b/;
const DISTANCES = /\b(TORA|TODA|ASDA|LDA|DECLARED\s+DIST|THR\s+DISPLACED|DTHR|DISPLACED\s+THR|SHORTENED|REDUCED\s+LEN)/;

/**
 * Work out what an active NOTAM means for the runways.
 * The Q-code subject comes first (MR = runway, MX = taxiway, FA = aerodrome), then the text.
 * A runway is only taken as closed or restricted when the E) item is *about* the runway
 * ("RWY 17/35 CLSD"), so "TWY Y BTN TWY FB AND RWY 13L/31R CLSD" stays a taxiway closure.
 */
export function interpretNotam(n: Notam, runwayEnds: RunwayEnd[]): NotamEffect[] {
  const e = n.text.toUpperCase().replace(/\s+/g, " ");
  const subject = n.qCode?.slice(1, 3);
  const condition = n.qCode?.slice(3, 5);
  const base = { notamId: n.id, text: n.raw };

  if (/^Q[A-Z]{2}TT$/.test(n.qCode ?? "") || /^TRIGGER NOTAM/.test(e)) {
    // AIRAC trigger NOTAMs point at AIP changes; list them, never act on them.
    const named = expand(mentionedRunways(e), runwayEnds);
    return named.length ? [{ ...base, type: "runway-info", runwayEnds: named, summary: "AIP change (trigger NOTAM)" }] : [];
  }

  if ((subject === "FA" && condition === "LC") || /^(AD|AERODROME|ARPT|AIRPORT)\s+(CLSD|CLOSED)\b/.test(e)) {
    return [{ ...base, type: "aerodrome-closed", runwayEnds: [], summary: "Aerodrome closed" }];
  }

  const lead = leadingRunways(e);
  const aboutRunway = lead.length > 0 && (subject === undefined || subject === "MR" || subject === "XX" || subject === "MD" || subject === "FA");
  if (aboutRunway) {
    const ends = expand(lead, runwayEnds);
    const afterDesignator = e.replace(/^\s*RWYS?\s+\S+(?:\s*(?:,|AND|&)\s*\S+)*/, "");
    const ops: Operation[] | undefined =
      LANDING.test(afterDesignator) && !TAKEOFF.test(afterDesignator)
        ? ["arrival"]
        : TAKEOFF.test(afterDesignator) && !LANDING.test(afterDesignator)
          ? ["departure"]
          : undefined;
    const night = NIGHT.test(afterDesignator);
    const window = dailyWindow(afterDesignator);

    const closesRunway =
      (subject === "MR" && condition === "LC") ||
      new RegExp(`^\\s*(${CLOSED.source}|NOT\\s+AVBL|NOT\\s+AVAILABLE)`).test(afterDesignator);
    const limits = (subject === "MR" && (condition === "LT" || condition === "AU")) || NOT_AVBL.test(afterDesignator) || CLOSED.test(afterDesignator);

    if (closesRunway && !ops && !night && !window && !lighting(afterDesignator)) {
      // A closure of one designator closes the whole physical runway.
      return [{ ...base, type: "runway-closed", runwayEnds: physical(ends, runwayEnds), summary: "Runway closed" }];
    }
    if (limits && !lighting(afterDesignator)) {
      const parts = [
        ops ? `not for ${ops[0] === "arrival" ? "landing" : "take-off"}` : "closed/not available",
        night ? "at night" : "",
        window ? `daily ${mins(window.fromMin)}–${mins(window.toMin)}Z` : "",
      ].filter(Boolean);
      return [{
        ...base,
        type: "runway-restricted",
        runwayEnds: physicalIfPair(lead, ends, runwayEnds),
        operations: ops,
        nightOnly: night || undefined,
        dailyWindowUtc: window,
        summary: `Runway ${parts.join(" ")}`,
      }];
    }
    if (DISTANCES.test(afterDesignator)) {
      return [{ ...base, type: "declared-distances", runwayEnds: ends, summary: "Declared distances or threshold changed" }];
    }
    return [{ ...base, type: "runway-info", runwayEnds: ends, summary: summarise(afterDesignator) }];
  }

  // Anything else that names a runway (lights, ILS, taxiways next to a runway): informational.
  const named = expand(mentionedRunways(e), runwayEnds);
  if (named.length) return [{ ...base, type: "runway-info", runwayEnds: named, summary: summarise(e) }];
  return [];
}

function lighting(s: string): boolean {
  return /^\s*(REDL|RCLL|RCL|TDZ|TDZL|ALS|RLLS|PAPI|VASIS?|THR\s+LGT|EDGE\s+LGT|LGT|LIGHTS?|LEAD\s+(ON|OFF)|CL\s+LGT|ILS|LOC|GP|DME|GUARD)/.test(s);
}

function summarise(s: string): string {
  const t = s.trim().replace(/\s+/g, " ");
  return t.length > 80 ? t.slice(0, 77) + "…" : t;
}

function dailyWindow(s: string): { fromMin: number; toMin: number } | undefined {
  const m = s.match(/\b(?:BTN|DAILY|FROM)\s*(\d{2})(\d{2})\s*(?:-|TO|AND)\s*(\d{2})(\d{2})\b/);
  if (!m) return undefined;
  return { fromMin: +m[1] * 60 + +m[2], toMin: +m[3] * 60 + +m[4] };
}

const mins = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}${String(m % 60).padStart(2, "0")}`;

/** Designator groups -> runway end idents that exist at this aerodrome. */
function expand(groups: string[][], ends: RunwayEnd[]): string[] {
  const known = new Set(ends.map((e) => e.ident));
  const out = new Set<string>();
  for (const g of groups) for (const id of g) if (known.has(id)) out.add(id);
  return [...out];
}

/** Both ends of every physical runway touched by these ends. */
function physical(idents: string[], ends: RunwayEnd[]): string[] {
  const runways = new Set(ends.filter((e) => idents.includes(e.ident)).map((e) => e.runwayId));
  return ends.filter((e) => runways.has(e.runwayId)).map((e) => e.ident);
}

/** "RWY 17/35 ..." covers both ends; "RWY 16 ..." covers only that end. */
function physicalIfPair(groups: string[][], idents: string[], ends: RunwayEnd[]): string[] {
  return groups.some((g) => g.length > 1) ? physical(idents, ends) : idents;
}

export function restrictionApplies(
  eff: NotamEffect,
  op: Operation,
  at: Date,
  isNight: boolean | undefined,
): boolean {
  if (eff.operations && !eff.operations.includes(op)) return false;
  if (eff.nightOnly && isNight === false) return false; // unknown night state => apply (conservative)
  if (eff.dailyWindowUtc) {
    const m = at.getUTCHours() * 60 + at.getUTCMinutes();
    const { fromMin, toMin } = eff.dailyWindowUtc;
    const inside = fromMin <= toMin ? m >= fromMin && m < toMin : m >= fromMin || m < toMin;
    if (!inside) return false;
  }
  return true;
}
