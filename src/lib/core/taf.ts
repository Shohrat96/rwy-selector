import type { Taf, TafPeriod, Wind } from "./types";
import { parseWindGroup } from "./wind";
import { resolveDayHour } from "./time";

const PERIOD = /^(\d{2})(\d{2})\/(\d{2})(\d{2})$/;

/**
 * Parse a raw TAF into change periods with their wind.
 * Handles FMddhhmm, BECMG, TEMPO, PROB30/40 (with or without TEMPO).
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

  // Split the rest into segments that each start with a change indicator.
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
    const wind: Wind | undefined = parseWindGroup(body.join(" "));
    const period: TafPeriod = {
      from,
      to,
      change: h === "BASE" ? "BASE" : h.startsWith("FM") ? "FM" : h.startsWith("PROB") ? "PROB" : (h as TafPeriod["change"]),
      wind,
    };
    if (h.startsWith("PROB")) {
      period.probability = Number(h.slice(4));
      period.tempo = seg.head[1] === "TEMPO";
    }
    periods.push(period);
  }

  // FM and BASE periods last until the next FM.
  const fms = periods.filter((p) => p.change === "BASE" || p.change === "FM");
  for (let k = 0; k < fms.length - 1; k++) fms[k].to = fms[k + 1].from;

  return { raw: text, issuedAt, validFrom, validTo, periods };
}

export interface TafWinds {
  prevailing?: { wind: Wind; description: string };
  alternatives: { wind: Wind; description: string }[];
}

/**
 * The winds a TAF forecasts at a given time.
 * prevailing: the BASE/FM period in force, replaced by a BECMG change once that change has started.
 * alternatives: TEMPO/PROB winds covering the time, and the old wind during a BECMG transition.
 */
export function tafWindsAt(taf: Taf, at: Date): TafWinds {
  const t = at.getTime();
  const covers = (p: TafPeriod) => p.from.getTime() <= t && t < p.to.getTime();
  const alternatives: TafWinds["alternatives"] = [];

  const main = taf.periods.filter((p) => (p.change === "BASE" || p.change === "FM") && covers(p)).pop();
  if (!main) return { alternatives };
  let prevailing = main.wind ? { wind: main.wind, description: `TAF ${main.change}` } : undefined;

  // BECMG groups that started after the main period began and before `at`.
  const becmgs = taf.periods
    .filter((p) => p.change === "BECMG" && p.wind && p.from.getTime() >= main.from.getTime() && p.from.getTime() <= t)
    .sort((a, b) => a.from.getTime() - b.from.getTime());
  for (const b of becmgs) {
    const inTransition = t < b.to.getTime();
    if (inTransition && prevailing) {
      alternatives.push({ wind: prevailing.wind, description: "TAF wind before BECMG change" });
    }
    prevailing = { wind: b.wind!, description: inTransition ? "TAF BECMG (in transition)" : "TAF BECMG" };
  }

  for (const p of taf.periods) {
    if ((p.change === "TEMPO" || p.change === "PROB") && p.wind && covers(p)) {
      const label = p.change === "PROB" ? `PROB${p.probability}${p.tempo ? " TEMPO" : ""}` : "TEMPO";
      alternatives.push({ wind: p.wind, description: `TAF ${label}` });
    }
  }
  return { prevailing, alternatives };
}
