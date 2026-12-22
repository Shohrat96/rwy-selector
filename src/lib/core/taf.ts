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

export function label(p: TafPeriod): string {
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

export type BecmgRule = "deterioration" | "improvement" | "mixed" | "same";

/** Decides whether a BECMG change makes the wind worse or better. */
export type BecmgClassifier = (before: Wind, after: Wind) => BecmgRule;

const peak = (w: Wind) => Math.max(w.speedKt, w.gustKt ?? 0);

/**
 * The OM-A rule by wind speed alone: stronger wind or gust is a deterioration, weaker an improvement.
 * Used for the "expected" wind and wherever no runway is in view.
 */
export const bySpeed: BecmgClassifier = (before, after) =>
  peak(after) > peak(before) ? "deterioration" : peak(after) < peak(before) ? "improvement" : "same";

/**
 * The prevailing wind as a timeline: each BASE/FM group, cut by any BECMG change inside it.
 * A BECMG that makes things worse applies from the start of its change period; one that makes
 * them better applies only from the end, and the wind before it holds until then. A mixed
 * change (better in one way, worse in another) is treated as both: the old wind holds until
 * the end and the new one counts from the start.
 */
function prevailingTimeline(taf: Taf, classify: BecmgClassifier): WindScenario[] {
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
      const rule = classify(current.wind, b.wind!);
      const end = new Date(Math.min(b.to.getTime(), main.to.getTime()));
      const oldUntil = rule === "improvement" || rule === "mixed" ? end : b.from;
      const newFrom = rule === "improvement" ? end : b.from;
      current.to = new Date(Math.max(current.from!.getTime(), Math.min(current.to!.getTime(), oldUntil.getTime())));
      out.push(current);
      current = {
        source: "TAF",
        kind: "prevailing",
        wind: b.wind!,
        label: label(b),
        text: b.text,
        from: newFrom,
        to: main.to,
        becmgRule: rule,
      };
    }
    out.push(current);
  }
  return out.filter((s) => s.to!.getTime() > s.from!.getTime());
}

/**
 * Every wind the TAF gives for a time window: the prevailing wind(s) and every TEMPO / PROB
 * group whose validity overlaps it. A group covers [from, to): it starts at its first minute
 * and ends just before its last. `classify` decides, per BECMG, whether it is a deterioration
 * (applies from its start) or an improvement (applies from its end).
 */
export function tafWindScenarios(
  taf: Taf,
  windowFrom: Date,
  windowTo: Date,
  classify: BecmgClassifier = bySpeed,
): WindScenario[] {
  const a = windowFrom.getTime();
  const b = windowTo.getTime();
  const overlaps = (s: { from?: Date; to?: Date }) => {
    const f = s.from!.getTime();
    const t = s.to!.getTime();
    return a === b ? f <= a && a < t : f < b && t > a;
  };
  const timeline = prevailingTimeline(taf, classify);
  const prevailing = timeline.filter(overlaps);
  const temporary: WindScenario[] = [];
  for (const p of taf.periods) {
    if ((p.change !== "TEMPO" && p.change !== "PROB") || !p.wind || !overlaps(p)) continue;
    if (p.change === "PROB" && p.tempo) continue; // OM-A: PROB30/40 TEMPO is left out in all cases
    const rule = temporaryRule(timeline, p, windowFrom, windowTo, classify);
    if (rule === "improvement") continue; // OM-A: a temporary improvement is left out
    temporary.push({ source: "TAF", kind: "temporary", wind: p.wind, label: label(p), text: p.text, from: p.from, to: p.to, temporaryRule: rule });
  }
  return [...prevailing, ...temporary];
}

/**
 * How a TEMPO/PROB group compares with the prevailing wind it would replace, over the part of
 * the window it covers (or its whole period when the window misses it). An improvement against
 * every prevailing wind in that time is left out; anything else counts.
 */
export function temporaryRule(
  timeline: WindScenario[],
  p: { from: Date; to: Date; wind?: Wind },
  windowFrom: Date,
  windowTo: Date,
  classify: BecmgClassifier,
): BecmgRule {
  let f = Math.max(p.from.getTime(), windowFrom.getTime());
  let t = Math.min(p.to.getTime(), windowTo.getTime());
  const point = windowFrom.getTime() === windowTo.getTime();
  if (point ? !(p.from.getTime() <= f && f < p.to.getTime()) : t <= f) {
    f = p.from.getTime();
    t = p.to.getTime();
  }
  const under = timeline.filter((s) =>
    t === f ? s.from!.getTime() <= f && f < s.to!.getTime() : s.from!.getTime() < t && s.to!.getTime() > f,
  );
  if (!p.wind || under.length === 0) return "deterioration";
  const rules = under.map((s) => classify(s.wind, p.wind!));
  if (rules.every((r) => r === "improvement")) return "improvement";
  if (rules.every((r) => r === "same")) return "same";
  if (rules.includes("mixed") || (rules.includes("improvement") && rules.includes("deterioration"))) return "mixed";
  return "deterioration";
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
export function tafGroupDecisions(
  taf: Taf,
  windowFrom: Date,
  windowTo: Date,
  /** Per runway end: how a BECMG change is judged on that end. Without it, wind speed alone. */
  ends: { ident: string; classify: BecmgClassifier }[] = [],
): TafGroupDecision[] {
  const a = windowFrom.getTime();
  const b = windowTo.getTime();
  const win = a === b ? `the time asked, ${z(windowFrom)}` : `the window ${z(windowFrom)}–${z(windowTo)}`;
  const overlapsWin = (f: number, t: number) => (a === b ? f <= a && a < t : f < b && t > a);
  const shown = prevailingTimeline(taf, bySpeed);
  const perEnd = (ends.length ? ends : [{ ident: "", classify: bySpeed }]).map((e) => ({
    ...e,
    timeline: prevailingTimeline(taf, e.classify),
  }));
  const out: TafGroupDecision[] = [];

  for (const p of taf.periods) {
    const kind = p.change === "TEMPO" || p.change === "PROB" ? "temporary" : "prevailing";
    const span = kind === "prevailing" ? shown.find((s) => s.text === p.text) : undefined;
    const from = span?.from ?? p.from;
    const to = span?.to ?? p.to;
    const base = { label: label(p), text: p.text, kind, from, to } as const;
    if (p.change === "PROB" && p.tempo) {
      out.push({ ...base, applies: false, reason: `PROB${p.probability} TEMPO: left out in all cases (OM-A)` });
      continue;
    }
    if (!p.wind) {
      out.push({ ...base, applies: false, reason: "Gives no wind, so the wind before it still holds" });
      continue;
    }

    // BECMG: say which rule applied, per runway end.
    let rule = "";
    if (p.change === "BECMG") {
      const groups = new Map<BecmgRule, string[]>();
      for (const e of perEnd) {
        const seg = e.timeline.find((s) => s.text === p.text);
        const r = seg?.becmgRule ?? "same";
        groups.set(r, [...(groups.get(r) ?? []), e.ident]);
      }
      const parts = [...groups.entries()].map(([r, ids]) => {
        const who = ids.filter(Boolean).length ? ` for RWY ${ids.join(", ")}` : "";
        switch (r) {
          case "improvement":
            return `Improvement${who}: counts from the end of the change, ${z(p.to)}; the wind before it holds until then`;
          case "deterioration":
            return `Deterioration${who}: counts from the start of the change, ${z(p.from)}`;
          case "mixed":
            return `Better in one way and worse in another${who}: both the old and the new wind count during the change, ${z(p.from)}–${z(p.to)}`;
          default:
            return `No change in wind strength${who}: counts from ${z(p.from)}`;
        }
      });
      rule = ". " + parts.join(". ");
    }

    // TEMPO / PROB: a deterioration counts, an improvement is left out, per runway end.
    let allImprove = false;
    if (kind === "temporary") {
      const groups = new Map<BecmgRule, string[]>();
      for (const e of perEnd) {
        const r = temporaryRule(e.timeline, p, windowFrom, windowTo, e.classify);
        groups.set(r, [...(groups.get(r) ?? []), e.ident]);
      }
      allImprove = groups.size === 1 && groups.has("improvement");
      const order: BecmgRule[] = ["deterioration", "mixed", "same", "improvement"];
      const parts = order
        .filter((r) => groups.has(r))
        .map((r) => {
          const ids = groups.get(r)!;
          const who = ids.filter(Boolean).length ? ` for RWY ${ids.join(", ")}` : "";
          switch (r) {
            case "improvement":
              return `Wind improvement${who}: left out`;
            case "deterioration":
              return `Wind deterioration${who}: counts`;
            case "mixed":
              return `Wind better in one way and worse in another${who}: counts`;
            default:
              return `No change in the wind${who}: counts`;
          }
        });
      rule = ". " + parts.join(". ");
    }

    // Used if it overlaps the window for any runway end.
    const spans = kind === "prevailing" ? perEnd.map((e) => e.timeline.find((s) => s.text === p.text)).filter(Boolean) : [p];
    const inWindow = spans.some((sp) => overlapsWin(sp!.from!.getTime(), sp!.to!.getTime()));
    const used = inWindow && !allImprove;
    const f = from.getTime();
    const t = to.getTime();
    if (inWindow && allImprove) {
      out.push({ ...base, applies: false, reason: `In force ${z(from)}–${z(to)}, overlaps ${win}, but it improves the wind on every runway${rule}` });
    } else if (used) {
      out.push({ ...base, applies: true, reason: `In force ${z(from)}–${z(to)}, overlaps ${win}${rule}` });
    } else if (t <= a) {
      const cut = span && t < p.to.getTime() ? " (replaced by a BECMG change)" : "";
      out.push({ ...base, applies: false, reason: `Ends ${z(to)}${cut}, before ${win}${rule}` });
    } else {
      out.push({ ...base, applies: false, reason: `Starts ${z(from)}, after ${win}${rule}` });
    }
    void f;
  }
  return out;
}
