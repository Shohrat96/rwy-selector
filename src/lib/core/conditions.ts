import type { Metar, Taf, TafPeriod } from "./types";

/** Ceiling: the lowest BKN, OVC or VV layer. null means the group says there is none (CAVOK, NSC, FEW/SCT only…). */
export interface Ceiling {
  ft: number | null;
  text: string;
}
export interface Visibility {
  m: number;
  text: string;
}
export interface GroupConditions {
  ceiling?: Ceiling;
  visibility?: Visibility;
}

const SM_TO_M = 1609.34;

/** Read visibility and ceiling from the words of one METAR or TAF group. Absent = the group does not say. */
export function parseConditions(text: string): GroupConditions {
  const tokens = text.split(/\s+/);
  const stop = tokens.findIndex((t) => t === "RMK" || t === "NOSIG" || t === "BECMG" || t === "TEMPO" || /^PROB\d{2}$/.test(t));
  const words = (stop >= 0 && stop > 0 ? tokens.slice(0, stop) : tokens).filter(Boolean);
  const out: GroupConditions = {};
  const layers: { ft: number; text: string }[] = [];
  let noCeiling: string | undefined;
  for (let i = 0; i < words.length; i++) {
    const t = words[i];
    if (t === "CAVOK") {
      out.visibility ??= { m: 10000, text: "CAVOK" };
      noCeiling = "CAVOK";
      continue;
    }
    if (out.visibility === undefined && /^\d{4}(NDV)?$/.test(t)) {
      out.visibility = { m: +t.slice(0, 4), text: t };
      continue;
    }
    const sm = t.match(/^(P|M)?(\d+)(?:\/(\d+))?SM$/);
    if (out.visibility === undefined && sm) {
      let miles = sm[3] ? +sm[2] / +sm[3] : +sm[2];
      let shown = t;
      if (sm[3] && /^\d+$/.test(words[i - 1] ?? "")) {
        miles += +words[i - 1];
        shown = `${words[i - 1]} ${t}`;
      }
      out.visibility = { m: sm[1] === "P" ? Math.max(9999, Math.round(miles * SM_TO_M)) : Math.round(miles * SM_TO_M), text: shown };
      continue;
    }
    const cl = t.match(/^(FEW|SCT|BKN|OVC)(\d{3})(CB|TCU|\/\/\/)?$/);
    if (cl) {
      if (cl[1] === "BKN" || cl[1] === "OVC") layers.push({ ft: +cl[2] * 100, text: t });
      else noCeiling ??= t;
      continue;
    }
    const vv = t.match(/^VV(\d{3})$/);
    if (vv) {
      layers.push({ ft: +vv[1] * 100, text: t });
      continue;
    }
    if (/^(NSC|SKC|NCD|CLR)$/.test(t)) noCeiling ??= t;
  }
  if (layers.length) {
    const low = layers.reduce((a, b) => (b.ft < a.ft ? b : a));
    out.ceiling = { ft: low.ft, text: low.text };
  } else if (noCeiling) {
    out.ceiling = { ft: null, text: noCeiling };
  }
  return out;
}

export function metarConditions(m: Metar): GroupConditions {
  return parseConditions(m.raw.replace(/^(METAR|SPECI)\s+/, ""));
}

const periodWords = (p: TafPeriod) => p.text.replace(/^(FM\d{6}|BECMG|TEMPO|PROB\d{2}( TEMPO)?)\s*/, "").replace(/^\d{4}\/\d{4}\s*/, "");

/** How much worse b is than a: > 0 worse, < 0 better, 0 same. */
const ceilWorse = (a: Ceiling, b: Ceiling) => (a.ft ?? Infinity) - (b.ft ?? Infinity) > 0 ? 1 : (a.ft ?? Infinity) === (b.ft ?? Infinity) ? 0 : -1;
const visWorse = (a: Visibility, b: Visibility) => Math.sign(a.m - b.m);

interface Seg<T> {
  value: T;
  /** Group that gave the value. */
  by: string;
  /** Set when the value was carried from an earlier group because this one gives none. */
  carriedFrom?: string;
  from: Date;
  to: Date;
}

/**
 * The prevailing value of one element over time. BASE and FM set it (an FM that gives none
 * keeps the one before); BECMG changes it by the OM-A rule: worse from the start of the change,
 * better from the end. A group that does not give the element leaves it as it was.
 */
function timeline<T>(taf: Taf, get: (p: TafPeriod) => T | undefined, worse: (a: T, b: T) => number, label: (p: TafPeriod) => string): Seg<T>[] {
  const out: Seg<T>[] = [];
  const mains = taf.periods.filter((p) => p.change === "BASE" || p.change === "FM");
  let last: Seg<T> | undefined;
  for (const main of mains) {
    const own = get(main);
    if (own === undefined && !last) continue;
    let cur: Seg<T> = own !== undefined
      ? { value: own, by: label(main), from: main.from, to: main.to }
      : { value: last!.value, by: label(main), carriedFrom: last!.carriedFrom ?? last!.by, from: main.from, to: main.to };
    const becmgs = taf.periods
      .filter((p) => p.change === "BECMG" && get(p) !== undefined && p.from >= main.from && p.from < main.to)
      .sort((a, b) => a.from.getTime() - b.from.getTime());
    for (const b of becmgs) {
      const v = get(b)!;
      const w = worse(cur.value, v);
      const end = new Date(Math.min(b.to.getTime(), main.to.getTime()));
      const switchAt = w < 0 ? end : b.from;
      cur.to = new Date(Math.max(cur.from.getTime(), switchAt.getTime()));
      out.push(cur);
      cur = { value: v, by: label(b), from: switchAt, to: main.to };
    }
    out.push(cur);
    last = cur;
  }
  return out.filter((s) => s.to > s.from);
}

export interface ElementPick<T> {
  value: T;
  by: string;
  carriedFrom?: string;
}

export interface WindowConditions {
  ceiling?: ElementPick<Ceiling>;
  visibility?: ElementPick<Visibility>;
  /** Per TAF group (by its text): the values it gives or carries, and whether a TEMPO/PROB counts. */
  groups: Map<string, { ceiling?: ElementPick<Ceiling> & { counts: boolean }; visibility?: ElementPick<Visibility> & { counts: boolean } }>;
}

/** A PROB30/40 TEMPO group: left out in all cases (OM-A). */
export const isProbTempo = (p: TafPeriod) => p.change === "PROB" && Boolean(p.tempo);

/**
 * The lowest ceiling and visibility in the window: the METAR if it is used, the prevailing TAF
 * values, and TEMPO/PROB groups that make them worse. A TEMPO/PROB that gives no ceiling or
 * visibility keeps the prevailing one. PROB TEMPO groups are left out.
 */
export function windowConditions(
  taf: Taf | undefined,
  metar: { conditions: GroupConditions; label: string } | undefined,
  from: Date,
  to: Date,
  label: (p: TafPeriod) => string,
  /** false: TEMPO/PROB groups are reported but never lower the result. */
  includeTemporary = true,
): WindowConditions {
  const groups: WindowConditions["groups"] = new Map();
  const a = from.getTime();
  const b = to.getTime();
  const overlaps = (f: Date, t: Date) => (a === b ? f.getTime() <= a && a < t.getTime() : f.getTime() < b && t.getTime() > a);
  const picks = {
    ceiling: [] as ElementPick<Ceiling>[],
    visibility: [] as ElementPick<Visibility>[],
  };
  if (metar?.conditions.ceiling) picks.ceiling.push({ value: metar.conditions.ceiling, by: metar.label });
  if (metar?.conditions.visibility) picks.visibility.push({ value: metar.conditions.visibility, by: metar.label });

  if (taf) {
    const words = new Map(taf.periods.map((p) => [p, parseConditions(periodWords(p))]));
    const run = <T>(key: "ceiling" | "visibility", worse: (x: T, y: T) => number) => {
      const get = (p: TafPeriod) => words.get(p)![key] as T | undefined;
      const tl = timeline<T>(taf, get, worse, label);
      for (const s of tl) {
        if (overlaps(s.from, s.to)) (picks[key] as ElementPick<T>[]).push({ value: s.value, by: s.by, carriedFrom: s.carriedFrom });
      }
      for (const p of taf.periods) {
        const entry = groups.get(p.text) ?? {};
        if (p.change === "BASE" || p.change === "FM" || p.change === "BECMG") {
          const seg = tl.find((s) => s.by === label(p));
          if (seg) {
            (entry as Record<string, unknown>)[key] = { value: seg.value, by: seg.by, carriedFrom: seg.carriedFrom, counts: overlaps(seg.from, seg.to) };
          } else if (p.change === "BECMG") {
            // A BECMG that does not give this element leaves the one in force.
            const held = tl.find((s) => s.from <= p.from && p.from < s.to);
            if (held) (entry as Record<string, unknown>)[key] = { value: held.value, by: label(p), carriedFrom: held.carriedFrom ?? held.by, counts: false };
          }
          groups.set(p.text, entry);
          continue;
        }
        // TEMPO / PROB
        const inWin = overlaps(p.from, p.to);
        // The part of the group that falls in the window (or its start, when it misses the window).
        const f = inWin ? Math.max(p.from.getTime(), a) : p.from.getTime();
        const t = inWin ? (a === b ? a : Math.min(p.to.getTime(), b)) : f;
        const under = tl.filter((s) => (t === f ? s.from.getTime() <= f && f < s.to.getTime() : s.from.getTime() < t && s.to.getTime() > f));
        const own = get(p);
        const base = under[0];
        const pick: ElementPick<T> | undefined =
          own !== undefined ? { value: own, by: label(p) } : base ? { value: base.value, by: label(p), carriedFrom: base.carriedFrom ?? base.by } : undefined;
        if (!pick) continue;
        const worseThanPrevailing = own !== undefined && (under.length === 0 || under.some((s) => worse(s.value, own) > 0));
        const counts = inWin && !isProbTempo(p) && worseThanPrevailing;
        (entry as Record<string, unknown>)[key] = { ...pick, counts };
        groups.set(p.text, entry);
        if (counts && includeTemporary) (picks[key] as ElementPick<T>[]).push(pick);
      }
    };
    run<Ceiling>("ceiling", ceilWorse);
    run<Visibility>("visibility", visWorse);
  }

  const lowest = <T>(list: ElementPick<T>[], worse: (x: T, y: T) => number) =>
    list.reduce<ElementPick<T> | undefined>((acc, x) => (!acc || worse(acc.value, x.value) > 0 ? x : acc), undefined);
  return {
    ceiling: lowest(picks.ceiling, ceilWorse),
    visibility: lowest(picks.visibility, visWorse),
    groups,
  };
}

export function describeCeiling(c: Ceiling): string {
  return c.ft === null ? `no ceiling (${c.text})` : `${c.ft.toLocaleString("en-US")} ft (${c.text})`;
}
export function describeVisibility(v: Visibility): string {
  if (v.text === "CAVOK" || v.m >= 9999) return v.text === "CAVOK" ? "10 km or more (CAVOK)" : `10 km or more (${v.text})`;
  return `${v.m.toLocaleString("en-US")} m${/SM/.test(v.text) ? ` (${v.text})` : ""}`;
}
