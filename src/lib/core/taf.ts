import type { Taf, TafPeriod, Wind, WindScenario } from "./types";
import { parseWindGroup } from "./wind";
import { resolveDayHour } from "./time";

const PERIOD = /^(\d{2})(\d{2})\/(\d{2})(\d{2})$/;

/**
 * Parse a raw TAF into its change groups with their wind and validity.
 * Handles the base forecast, FMddhhmm, BECMG, TEMPO, PROB30/PROB40 and PROB30/40 TEMPO.
 */
export function parseTaf(raw: string, ref: Date = new Date()): Taf {
  const text = raw.trim().replace(/\s+/g, " ").replace(/=$/, "");
  const tokens = text.split(" ");
  let i = 0;
  while (i < tokens.length && /^(TAF|AMD|COR|CNL)$/.test(tokens[i])) i++;
  i++; // ICAO
  let issuedAt: Date | undefined;
  const issue = tokens[i]?.match(/^(\d{2})(\d{2})(\d{2})Z$/);
  if (issue) {
    issuedAt = resolveDayHour(+issue[1], +issue[2], +issue[3], ref);
    i++;
  }
  const anchor = issuedAt ?? ref;
  const vp = tokens[i]?.match(PERIOD);
  if (!vp) return { raw: text, issuedAt, periods: [] };
  const validFrom = resolveDayHour(+vp[1], +vp[2], 0, anchor);
  const validTo = resolveDayHour(+vp[3], +vp[4], 0, validFrom);
  i++;

  // Split the rest into groups that each start with a change indicator.
  type Seg = { head: string[]; body: string[] };
  const segs: Seg[] = [{ head: ["BASE"], body: [] }];
  for (; i < tokens.length; i++) {
    const t = tokens[i];
    if (/^FM\d{6}$/.test(t) || t === "BECMG" || t === "TEMPO" || /^PROB\d{2}$/.test(t)) {
      if (/^PROB\d{2}$/.test(t) && tokens[i + 1] === "TEMPO") {
        segs.push({ head: [t, "TEMPO"], body: [] });
        i++;
      } else {
        segs.push({ head: [t], body: [] });
      }
    } else {
      segs[segs.length - 1].body.push(t);
    }
  }

  const periods: TafPeriod[] = [];
  for (const seg of segs) {
    const h = seg.head[0];
    let from = validFrom;
    let to = validTo;
    let body = seg.body;
    const p = body[0]?.match(PERIOD);
    if (h.startsWith("FM")) {
      from = resolveDayHour(+h.slice(2, 4), +h.slice(4, 6), +h.slice(6, 8), validFrom);
    } else if (h !== "BASE" && p) {
      from = resolveDayHour(+p[1], +p[2], 0, validFrom);
      to = resolveDayHour(+p[3], +p[4], 0, from);
      body = body.slice(1);
    }
    const period: TafPeriod = {
      from,
      to,
      change: h === "BASE" ? "BASE" : h.startsWith("FM") ? "FM" : h.startsWith("PROB") ? "PROB" : (h as TafPeriod["change"]),
      wind: parseWindGroup(body.join(" ")),
      text: h === "BASE" ? `${vp[0]} ${seg.body.join(" ")}`.trim() : [...seg.head, ...seg.body].join(" "),
    };
    if (h.startsWith("PROB")) {
      period.probability = Number(h.slice(4));
      period.tempo = seg.head[1] === "TEMPO";
    }
    periods.push(period);
  }

  // BASE and FM groups last until the next FM group.
  const fms = periods.filter((x) => x.change === "BASE" || x.change === "FM");
  for (let k = 0; k < fms.length - 1; k++) fms[k].to = fms[k + 1].from;

  return { raw: text, issuedAt, validFrom, validTo, periods };
}

const hhmm = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}${String(d.getUTCHours()).padStart(2, "0")}${String(d.getUTCMinutes()).padStart(2, "0")}`;

function label(p: TafPeriod): string {
  switch (p.change) {
    case "BASE":
      return "TAF base";
    case "FM":
      return `TAF FM${hhmm(p.from)}`;
    case "PROB":
      return `TAF PROB${p.probability}${p.tempo ? " TEMPO" : ""} ${p.text.match(/\d{4}\/\d{4}/)?.[0] ?? ""}`.trim();
    default:
      return `TAF ${p.change} ${p.text.match(/\d{4}\/\d{4}/)?.[0] ?? ""}`.trim();
  }
}

/**
 * The prevailing wind as a timeline: each BASE/FM group, cut by any BECMG change inside it.
 * During a BECMG transition both the old and the new wind are possible, so they overlap there;
 * after the transition only the new wind holds, until the next FM group.
 */
function prevailingTimeline(taf: Taf): WindScenario[] {
  const out: WindScenario[] = [];
  const mains = taf.periods.filter((p) => p.change === "BASE" || p.change === "FM");
  for (const main of mains) {
    if (!main.wind) continue;
    let current: WindScenario = {
      source: "TAF",
      kind: "prevailing",
      wind: main.wind,
      label: label(main),
      text: main.text,
      from: main.from,
      to: main.to,
    };
    const becmgs = taf.periods
      .filter((p) => p.change === "BECMG" && p.wind && p.from >= main.from && p.from < main.to)
      .sort((a, b) => a.from.getTime() - b.from.getTime());
    for (const b of becmgs) {
      current.to = new Date(Math.min(b.to.getTime(), main.to.getTime()));
      out.push(current);
      current = { source: "TAF", kind: "prevailing", wind: b.wind!, label: label(b), text: b.text, from: b.from, to: main.to };
    }
    out.push(current);
  }
  return out;
}

/**
 * Every wind the TAF gives for a time window: the prevailing wind(s) and every TEMPO / PROB
 * group whose validity overlaps it. A group covers [from, to): it starts at its first minute
 * and ends just before its last.
 */
export function tafWindScenarios(taf: Taf, windowFrom: Date, windowTo: Date): WindScenario[] {
  const a = windowFrom.getTime();
  const b = windowTo.getTime();
  const overlaps = (s: { from?: Date; to?: Date }) => {
    const f = s.from!.getTime();
    const t = s.to!.getTime();
    return a === b ? f <= a && a < t : f < b && t > a;
  };
  const prevailing = prevailingTimeline(taf).filter(overlaps);
  const temporary: WindScenario[] = taf.periods
    .filter((p) => (p.change === "TEMPO" || p.change === "PROB") && p.wind && overlaps(p))
    .map((p) => ({ source: "TAF", kind: "temporary", wind: p.wind!, label: label(p), text: p.text, from: p.from, to: p.to }));
  return [...prevailing, ...temporary];
}

export interface TafGroupDecision {
  label: string;
  text: string;
  kind: "prevailing" | "temporary";
  /** When the group is in force (for BASE/FM: until the next FM; cut short by a BECMG). */
  from: Date;
  to: Date;
  applies: boolean;
  reason: string;
}

const z = (d: Date) =>
  `${String(d.getUTCDate()).padStart(2, "0")} ${String(d.getUTCHours()).padStart(2, "0")}${String(d.getUTCMinutes()).padStart(2, "0")}Z`;

/**
 * For every group of the TAF: does it count for this window, and why (or why not).
 */
export function tafGroupDecisions(taf: Taf, windowFrom: Date, windowTo: Date): TafGroupDecision[] {
  const a = windowFrom.getTime();
  const b = windowTo.getTime();
  const win = a === b ? `the time asked, ${z(windowFrom)}` : `the window ${z(windowFrom)}–${z(windowTo)}`;
  const timeline = prevailingTimeline(taf);
  const out: TafGroupDecision[] = [];

  for (const p of taf.periods) {
    const kind = p.change === "TEMPO" || p.change === "PROB" ? "temporary" : "prevailing";
    // Effective span: from the timeline for prevailing groups (BECMG cuts the wind before it).
    const span = kind === "prevailing" ? timeline.find((s) => s.text === p.text) : undefined;
    const from = span?.from ?? p.from;
    const to = span?.to ?? p.to;
    const base = { label: label(p), text: p.text, kind, from, to } as const;
    if (!p.wind) {
      out.push({ ...base, applies: false, reason: "Gives no wind, so the wind before it still holds" });
      continue;
    }
    const f = from.getTime();
    const t = to.getTime();
    const overlaps = a === b ? f <= a && a < t : f < b && t > a;
    if (overlaps) {
      const how =
        p.change === "BECMG" && t > p.to.getTime() && a < p.to.getTime()
          ? `; the wind is changing ${z(p.from)}–${z(p.to)}, so the wind before it counts too`
          : "";
      out.push({ ...base, applies: true, reason: `In force ${z(from)}–${z(to)}, overlaps ${win}${how}` });
    } else if (t <= a) {
      const cut = span && t < p.to.getTime() ? " (replaced by a BECMG change)" : "";
      out.push({ ...base, applies: false, reason: `Ends ${z(to)}${cut}, before ${win}` });
    } else {
      out.push({ ...base, applies: false, reason: `Starts ${z(from)}, after ${win}` });
    }
  }
  return out;
}
