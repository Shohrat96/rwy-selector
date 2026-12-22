import type {
  EndAssessment,
  Limits,
  Metar,
  Notam,
  NotamEffect,
  Operation,
  RunwayEnd,
  Selection,
  Taf,
  Wind,
  WindScenario,
} from "./types";
import { DEFAULT_LIMITS } from "./types";
import { describeWind, steadyComponents, worstComponents } from "./wind";
import { bySpeed, tafGroupDecisions, tafWindScenarios, type BecmgClassifier } from "./taf";
import { interpretNotam, isActiveAt, restrictionApplies } from "./notam";
import { isNightAt } from "./night";
import { fmtUtc } from "./time";
import {
  applicableLists,
  describeCeiling,
  describeVisibility,
  describeWeather,
  metarConditions,
  windowConditions,
  type ApplicableItem,
  type Ceiling,
  type ElementPick,
  type Visibility,
} from "./conditions";
import { label as tafLabel } from "./taf";

export interface SelectionInput {
  icao: string;
  operation: Operation;
  at: Date;
  runways: RunwayEnd[];
  metar?: Metar;
  taf?: Taf;
  notams?: Notam[]; // undefined = NOTAMs were not checked
  limits?: Partial<Limits>;
  /** Fallback position for the night calculation. */
  position?: { lat: number; lon: number };
}

/**
 * OM-A rule for BECMG, judged on one runway end: a change is a deterioration if the wind or gust
 * gets stronger, or the tailwind or crosswind on that end grows; an improvement if none of these
 * grows and at least one shrinks. Better in one way and worse in another counts as both (mixed).
 * With a variable or calm wind on either side the direction is unknown, so wind strength decides.
 */
export function classifierFor(headingTrue: number, useGusts: boolean): BecmgClassifier {
  return (before, after) => {
    const directional = (w: Wind) => w.directionTrue !== null && !w.isVariable && !w.isCalm;
    if (!directional(before) || !directional(after)) return bySpeed(before, after);
    const peak = (w: Wind) => (useGusts ? Math.max(w.speedKt, w.gustKt ?? 0) : w.speedKt);
    const b = worstComponents(before, headingTrue, useGusts);
    const a = worstComponents(after, headingTrue, useGusts);
    const eps = 0.05;
    const tailB = Math.max(0, -b.headwindKt);
    const tailA = Math.max(0, -a.headwindKt);
    const worse = peak(after) > peak(before) || tailA > tailB + eps || a.crosswindKt > b.crosswindKt + eps;
    const better = peak(after) < peak(before) || tailA < tailB - eps || a.crosswindKt < b.crosswindKt - eps;
    return worse && better ? "mixed" : worse ? "deterioration" : better ? "improvement" : "same";
  };
}

/** METAR wind is used when the time asked for is this close to the observation. */
const METAR_WINDOW_MS = 90 * 60 * 1000;

export function selectRunway(input: SelectionInput): Selection {
  const limits: Limits = { ...DEFAULT_LIMITS, ...input.limits };
  const { at, operation } = input;
  const warnings: string[] = [];

  /* ---------- wind ---------- */
  // Every wind that can happen in the window: the METAR when it is recent, plus every TAF
  // group (base, FM, BECMG, TEMPO, PROB) that overlaps the window.
  const window = {
    from: new Date(at.getTime() - limits.tafWindowMin * 60_000),
    to: new Date(at.getTime() + limits.tafWindowMin * 60_000),
  };
  const windScenarios: WindScenario[] = [];
  const metarFresh =
    input.metar?.wind &&
    input.metar.observedAt &&
    Math.abs(at.getTime() - input.metar.observedAt.getTime()) <= METAR_WINDOW_MS;
  if (metarFresh) {
    windScenarios.push({
      source: "METAR",
      kind: "prevailing",
      wind: input.metar!.wind!,
      label: `METAR ${fmtUtc(input.metar!.observedAt)}`,
      text: input.metar!.raw,
      from: input.metar!.observedAt,
    });
  }
  const metarScenarios = [...windScenarios];
  // TAF winds per runway end: the BECMG rule can differ from one end to the other.
  const endScenarios = new Map<string, WindScenario[]>();
  for (const end of input.runways) {
    const taf = input.taf ? tafWindScenarios(input.taf, window.from, window.to, classifierFor(end.headingTrue, limits.useGusts)) : [];
    endScenarios.set(end.ident, [...metarScenarios, ...taf]);
    for (const sc of taf) {
      if (!windScenarios.some((w) => w.label === sc.label && w.from?.getTime() === sc.from?.getTime() && w.to?.getTime() === sc.to?.getTime())) {
        windScenarios.push(sc);
      }
    }
  }
  if (input.runways.length === 0 && input.taf) windScenarios.push(...tafWindScenarios(input.taf, window.from, window.to));

  const weather: Selection["weather"] = {};
  if (input.metar) {
    const obs = input.metar.observedAt;
    const ageMin = obs ? Math.round((at.getTime() - obs.getTime()) / 60_000) : undefined;
    weather.metar = {
      raw: input.metar.raw,
      observedAt: obs,
      used: Boolean(metarFresh),
      reason: !input.metar.wind
        ? "No wind group found in the report"
        : metarFresh
          ? `Observed ${fmtUtc(obs)}, within 90 minutes of ${fmtUtc(at)}`
          : `Observed ${fmtUtc(obs)}, ${Math.abs(ageMin ?? 0)} minutes ${ageMin! >= 0 ? "before" : "after"} ${fmtUtc(at)}: more than 90 minutes, so the TAF is used`,
    };
  }
  if (input.taf) {
    weather.taf = {
      raw: input.taf.raw,
      issuedAt: input.taf.issuedAt,
      validFrom: input.taf.validFrom,
      validTo: input.taf.validTo,
      groups: tafGroupDecisions(
        input.taf,
        window.from,
        window.to,
        input.runways.map((e) => ({ ident: e.ident, classify: classifierFor(e.headingTrue, limits.useGusts) })),
      ),
    };
  }

  /* ---------- ceiling and visibility ---------- */
  function metarArgOf() {
    return metarFresh && input.metar ? { conditions: metarConditions(input.metar), label: `METAR ${fmtUtc(input.metar.observedAt)}` } : undefined;
  }
  const cond = windowConditions(
    input.taf,
    metarFresh && input.metar ? { conditions: metarConditions(input.metar), label: `METAR ${fmtUtc(input.metar.observedAt)}` } : undefined,
    window.from,
    window.to,
    tafLabel,
  );
  const ceilPick = (c?: ElementPick<Ceiling>) =>
    c && { value: c.value.ft, text: c.value.text, description: describeCeiling(c.value), by: c.by, carriedFrom: c.carriedFrom };
  const visPick = (v?: ElementPick<Visibility>) =>
    v && { value: v.value.m, text: v.value.text, description: describeVisibility(v.value), by: v.by, carriedFrom: v.carriedFrom };
  const conditions = cond.ceiling || cond.visibility ? { ceiling: ceilPick(cond.ceiling), visibility: visPick(cond.visibility) } : undefined;
  const lists = applicableLists(input.taf, metarArgOf(), window.from, window.to, tafLabel);
  if (weather.taf && input.taf) {
    for (const g of weather.taf.groups) {
      const e = cond.groups.get(g.text);
      if (e?.ceiling) g.ceiling = { ...ceilPick(e.ceiling)!, counts: e.ceiling.counts };
      if (e?.visibility) g.visibility = { ...visPick(e.visibility)!, counts: e.visibility.counts };
      // A group applies when it makes any element worse in the window, not only the wind.
      if (g.reason.startsWith("PROB") || g.kind === "prevailing" && !g.reason.startsWith("Gives no wind")) continue;
      const worse: string[] = [];
      if (g.visibility?.counts && !g.visibility.carriedFrom) worse.push(`visibility ${g.visibility.description}`);
      if (g.ceiling?.counts && !g.ceiling.carriedFrom) worse.push(`ceiling ${g.ceiling.description}`);
      const wx = lists.weather.find((x) => x.by === g.label);
      if (wx) worse.push(wx.items.map((c) => `${describeWeather(c)} (${c})`).join(", "));
      const cb = lists.convective.find((x) => x.by === g.label);
      if (cb) worse.push(cb.items.join(", "));
      const ws = lists.windShear.find((x) => x.by === g.label);
      if (ws) worse.push(`wind shear ${ws.items.join(", ")}`);
      if (!worse.length) continue;
      const note = `Worse ${worse.join("; ")} in the window: counts`;
      if (g.applies) {
        g.reason += `. ${note}`;
      } else {
        g.applies = true;
        g.reason = g.reason.startsWith("Gives no wind")
          ? `Gives no wind, so the wind before it holds. ${note}`
          : `${g.reason}. ${note}`;
      }
    }
  }

  // The wind shown as "the" wind: the METAR if recent, else the TAF prevailing wind at the time.
  const atTime = input.taf ? tafWindScenarios(input.taf, at, at).find((w) => w.kind === "prevailing") : undefined;
  const main = metarFresh ? windScenarios[0] : atTime;
  let windUsed: Selection["windUsed"];
  if (main) {
    windUsed = { source: main.source, wind: main.wind, description: `${main.label}: ${describeWind(main.wind)}` };
  } else if (windScenarios.length === 0) {
    warnings.push(
      input.metar || input.taf
        ? `No METAR within 90 minutes of ${fmtUtc(at)} and no TAF wind for that time: wind was not checked.`
        : "No weather available: wind was not checked, runways are ranked by length only.",
    );
  }
  /* ---------- weather brief ---------- */
  const brief = buildBrief();
  function buildBrief(): { label: string; text: string }[] {
    const out: { label: string; text: string }[] = [];
    const etx = operation === "departure" ? "ETD" : "ETA";
    const metarArg =
      metarFresh && input.metar ? { conditions: metarConditions(input.metar), label: `METAR ${fmtUtc(input.metar.observedAt)}` } : undefined;
    // The applicable value is the worst one that applies in the window (a TEMPO/PROB that makes
    // it worse included); the prevailing value at ETD/ETA follows when it is different.
    if (windUsed) {
      const peak = (w: Wind) => Math.max(w.speedKt, w.gustKt ?? 0);
      const strongest = windScenarios.reduce<WindScenario | undefined>((m, w) => (!m || peak(w.wind) > peak(m.wind) ? w : m), undefined);
      const prevailingSrc = windUsed.description.split(": ")[0];
      const t =
        strongest && peak(strongest.wind) > peak(windUsed.wind)
          ? `${describeWind(strongest.wind)} from ${strongest.label}. Prevailing at ${etx}: ${describeWind(windUsed.wind)} from ${prevailingSrc}.`
          : `${describeWind(windUsed.wind)} from ${prevailingSrc}.`;
      out.push({ label: "Wind", text: t });
    }
    const now = windowConditions(input.taf, metarArg, at, at, tafLabel, false);
    const element = <T>(label: string, atEta: ElementPick<T> | undefined, low: ElementPick<T> | undefined, describe: (v: T) => string, same: (a: T, b: T) => boolean) => {
      const applicable = low ?? atEta;
      if (!applicable) return;
      const src = (x: ElementPick<T>) => `${x.by}${x.carriedFrom ? `, carried from ${x.carriedFrom}` : ""}`;
      let t = `${describe(applicable.value)} from ${src(applicable)}.`;
      if (atEta && !same(atEta.value, applicable.value)) t += ` Prevailing at ${etx}: ${describe(atEta.value)} from ${src(atEta)}.`;
      out.push({ label, text: t });
    };
    element("Visibility", now.visibility, cond.visibility, describeVisibility, (x, y) => x.m === y.m);
    element("Ceiling", now.ceiling, cond.ceiling, describeCeiling, (x, y) => x.ft === y.ft);
    // Same items from several groups are listed once, with every group that gives them.
    const line = (xs: ApplicableItem[], f: (code: string) => string) => {
      const byItems = new Map<string, string[]>();
      for (const x of xs) {
        const key = x.items.map(f).join(", ");
        byItems.set(key, [...(byItems.get(key) ?? []), x.by]);
      }
      return [...byItems].map(([items, by]) => `${items} in ${by.join(" and ")}`).join("; ");
    };
    if (input.taf || metarArg) {
      out.push({
        label: "Weather",
        text: lists.weather.length
          ? `${line(lists.weather, (c) => `${describeWeather(c)} (${c})`)}.`.replace(/^./, (c) => c.toUpperCase())
          : "No significant weather forecast.",
      });
    }
    if (lists.convective.length) out.push({ label: "CB / TCU", text: `${line(lists.convective, (c) => c)}.` });
    if (lists.windShear.length) out.push({ label: "Wind shear", text: `${line(lists.windShear, (c) => c)}.` });
    return out;
  }

  if (input.taf?.validTo && at > input.taf.validTo) {
    warnings.push(`${fmtUtc(at)} is after the TAF ends (${fmtUtc(input.taf.validTo)}).`);
  }

  /* ---------- night ---------- */
  const pos =
    input.runways.find((r) => r.lat !== undefined && r.lon !== undefined) ?? input.position;
  const isNight = pos?.lat !== undefined && pos.lon !== undefined ? isNightAt(at, pos.lat, pos.lon) : undefined;

  /* ---------- NOTAMs ---------- */
  const effects: NotamEffect[] = [];
  const notamById = new Map<string, Notam>();
  if (input.notams === undefined) {
    warnings.push("NOTAMs were not checked: a closed or restricted runway may still be recommended.");
  } else {
    for (const n of input.notams) {
      if (!isActiveAt(n, at)) continue;
      notamById.set(n.id, n);
      effects.push(...interpretNotam(n, input.runways));
    }
  }
  const adClosed = effects.find((e) => e.type === "aerodrome-closed");

  /* ---------- assess each runway end ---------- */
  const assessments: EndAssessment[] = input.runways.map((end) => {
    const a: EndAssessment = {
      end,
      usable: true,
      reasons: [],
      warnings: [],
      notes: [],
      notamIds: [],
      landingDistanceFt: end.lengthFt - (end.displacedThresholdFt ?? 0),
    };
    if (end.closedInDatabase) a.reasons.push("Marked closed in the runway database");
    if (adClosed) a.reasons.push(`Aerodrome closed (${adClosed.notamId})`);
    if (end.headingIsApprox) a.warnings.push("Heading estimated from the designator, not surveyed");

    for (const eff of effects) {
      if (!eff.runwayEnds.includes(end.ident)) continue;
      a.notamIds.push(eff.notamId);
      const n = notamById.get(eff.notamId);
      if (eff.type === "runway-closed") {
        a.reasons.push(`${eff.summary} (${eff.notamId})`);
      } else if (eff.type === "runway-restricted") {
        if (restrictionApplies(eff, operation, at, isNight)) {
          const nightNote = eff.nightOnly && isNight === undefined ? ", night state unknown so applied" : "";
          a.reasons.push(`${eff.summary} (${eff.notamId}${nightNote})`);
        } else {
          a.notes.push(`${eff.summary} (${eff.notamId}), not in force for this ${operation} at ${fmtUtc(at)}`);
        }
      } else if (eff.type === "declared-distances") {
        a.warnings.push(`Check declared distances: ${eff.notamId}`);
      } else {
        a.notes.push(`${eff.notamId}: ${eff.summary}`);
      }
      if (n?.schedule && eff.type !== "runway-info") {
        a.warnings.push(`${eff.notamId} has a schedule (D: ${n.schedule}); it was treated as in force all the time`);
      }
      if (n?.endIsEstimate && eff.type !== "runway-info") {
        a.notes.push(`${eff.notamId} end time is an estimate`);
      }
    }

    const scenariosHere = endScenarios.get(end.ident) ?? windScenarios;
    if (scenariosHere.length) {
      // Worst along the runway (least headwind) and worst across it, each with what caused it.
      let along: { head: number; by: WindScenario } | undefined;
      let across: { kt: number; from?: "left" | "right"; by: WindScenario } | undefined;
      let dirTail: { kt: number; by: WindScenario } | undefined;
      let warnTail: { kt: number; by: WindScenario } | undefined;
      for (const sc of scenariosHere) {
        const c = worstComponents(sc.wind, end.headingTrue, limits.useGusts);
        if (sc.kind === "temporary" && !limits.includeTemporary) {
          const tail = Math.max(0, -c.headwindKt);
          if (directional(sc.wind) && (!warnTail || tail > warnTail.kt)) warnTail = { kt: tail, by: sc };
          if (tail > limits.maxTailwindKt || c.crosswindKt > limits.maxCrosswindKt) {
            a.warnings.push(`${sc.label} (${describeWind(sc.wind)}) would exceed the limits: tail ${fmt(tail)} / cross ${fmt(c.crosswindKt)} kt`);
          }
          continue;
        }
        // On a tie, name the wind with a direction: it is the one that tells the ends apart.
        if (!along || c.headwindKt < along.head || (c.headwindKt === along.head && directional(sc.wind) && !directional(along.by.wind))) {
          along = { head: c.headwindKt, by: sc };
        }
        if (directional(sc.wind)) {
          const t = Math.max(0, -c.headwindKt);
          if (!dirTail || t > dirTail.kt) dirTail = { kt: t, by: sc };
        }
        if (!across || c.crosswindKt > across.kt) across = { kt: c.crosswindKt, from: c.crosswindFrom, by: sc };
      }
      if (along && across) {
        a.components = { headwindKt: along.head, crosswindKt: across.kt, crosswindFrom: across.from };
        a.windDrivers = { tail: along.by.label, cross: across.by.label };
        const tail = Math.max(0, -along.head);
        if (tail > limits.maxTailwindKt) {
          a.reasons.push(`Tailwind ${fmt(tail)} kt over the ${limits.maxTailwindKt} kt limit (${along.by.label}: ${describeWind(along.by.wind)})`);
        }
        if (across.kt > limits.maxCrosswindKt) {
          a.reasons.push(`Crosswind ${fmt(across.kt)} kt over the ${limits.maxCrosswindKt} kt limit (${across.by.label}: ${describeWind(across.by.wind)})`);
        }
      }
      if (dirTail) a.directionalTail = { kt: dirTail.kt, by: dirTail.by.label, wind: describeWind(dirTail.by.wind) };
      if (warnTail) a.warningOnlyTail = { kt: warnTail.kt, by: warnTail.by.label, wind: describeWind(warnTail.by.wind) };
      if (windUsed) a.steadyComponents = steadyComponents(windUsed.wind, end.headingTrue);
    }

    a.usable = a.reasons.length === 0;
    return a;
  });

  /* ---------- rank ----------
   * 1. usable before not usable
   * 2. no tailwind on the expected wind (METAR, or the TAF wind at the time) before tailwind
   * 3. no tailwind from any wind with a direction that counts (METAR, TAF base/FM/BECMG, and
   *    TEMPO/PROB when they count in the limits) before tailwind. VRB or calm wind gives every
   *    runway the same worst case, so it does not tell the ends apart.
   * 4. longest first (landing distance for an arrival, full length for a departure)
   * 5. least tailwind from those winds
   * 6. most headwind on the expected wind, then least worst-case tailwind, then least crosswind
   * 7. least tailwind from TEMPO/PROB groups set to warn only (they never make a runway unusable,
   *    but they still break a tie)
   */
  const lengthFor = (a: EndAssessment) => (operation === "arrival" ? (a.landingDistanceFt ?? a.end.lengthFt) : a.end.lengthFt);
  const head = (a: EndAssessment) => a.steadyComponents?.headwindKt ?? 0;
  const dirTail = (a: EndAssessment) => a.directionalTail?.kt ?? 0;
  const expectedTail = (a: EndAssessment) => Boolean(windUsed && directional(windUsed.wind) && head(a) < -0.05);
  const ranked = [...assessments].sort((x, y) => {
    if (x.usable !== y.usable) return x.usable ? -1 : 1;
    if (expectedTail(x) !== expectedTail(y)) return expectedTail(x) ? 1 : -1;
    if (hasTailwind(x) !== hasTailwind(y)) return hasTailwind(x) ? 1 : -1;
    if (lengthFor(y) !== lengthFor(x)) return lengthFor(y) - lengthFor(x);
    if (dirTail(x) !== dirTail(y)) return dirTail(x) - dirTail(y);
    if (head(y) !== head(x)) return head(y) - head(x);
    const wx = x.components?.headwindKt ?? 0;
    const wy = y.components?.headwindKt ?? 0;
    if (wy !== wx) return wy - wx;
    const cx = x.components?.crosswindKt ?? 0;
    const cy = y.components?.crosswindKt ?? 0;
    if (cx !== cy) return cx - cy;
    const tx = x.warningOnlyTail?.kt ?? 0;
    const ty = y.warningOnlyTail?.kt ?? 0;
    if (tx !== ty) return tx - ty;
    return x.end.ident.localeCompare(y.end.ident);
  });

  const recommended = ranked.find((r) => r.usable);
  const pickReasons = recommended ? explainPick(recommended, ranked, windUsed, windScenarios.length, input.notams !== undefined, lengthFor) : [];
  if (input.runways.length === 0) warnings.push(`No runways found for ${input.icao}.`);
  else if (!recommended) warnings.push("No runway meets the limits and NOTAMs. See the reasons for each runway.");

  return {
    icao: input.icao,
    operation,
    at,
    isNight,
    limits,
    windUsed,
    windScenarios,
    window,
    weather,
    conditions,
    brief,
    pickReasons,
    recommended,
    ranked,
    aerodromeClosed: adClosed ? { notamId: adClosed.notamId, text: adClosed.text } : undefined,
    checked: { wind: Boolean(windUsed), notams: input.notams !== undefined },
    warnings,
  };
}

function along(c?: { headwindKt: number }): string {
  if (!c) return "no wind data";
  if (c.headwindKt > 0) return `${fmt(c.headwindKt)} kt headwind`;
  if (c.headwindKt < 0) return `${fmt(-c.headwindKt)} kt tailwind`;
  return "no head or tailwind";
}

/** A wind with a direction: VRB and calm give every runway the same worst case. */
function directional(w: Wind): boolean {
  return w.directionTrue !== null && !w.isCalm && w.speedKt > 0;
}

/** Tailwind from any wind with a direction that counts (0.05 kt tolerance for rounding). */
function hasTailwind(a: EndAssessment): boolean {
  return (a.directionalTail?.kt ?? 0) > 0.05;
}

function tailText(a: EndAssessment): string {
  const t = a.directionalTail;
  return t && t.kt > 0.05 ? `${fmt(t.kt)} kt tailwind from ${t.by} (${t.wind})` : "no tailwind from any wind with a direction";
}

/** Plain reasons why the recommended runway end came first. */
function explainPick(
  rec: EndAssessment,
  ranked: EndAssessment[],
  windUsed: Selection["windUsed"],
  windCount: number,
  notamsChecked: boolean,
  lengthFor: (a: EndAssessment) => number,
): string[] {
  const out: string[] = [];
  const usable = ranked.filter((r) => r.usable);
  out.push(
    `Usable: within the wind limits on all ${windCount} wind${windCount === 1 ? "" : "s"} checked` +
      (notamsChecked ? " and not closed or restricted by NOTAM." : " (NOTAMs not checked)."),
  );
  if (windUsed) {
    if (directional(windUsed.wind)) {
      out.push(`Expected wind ${windUsed.description} gives RWY ${rec.end.ident} ${along(rec.steadyComponents)}.`);
    } else {
      out.push(
        `Expected wind ${windUsed.description} has no direction, so it gives every runway the same worst case; the winds with a direction decide.`,
      );
    }
    out.push(`RWY ${rec.end.ident}: ${tailText(rec)}.`);
    const other = ranked.find((r) => r.end.runwayId === rec.end.runwayId && r.end.ident !== rec.end.ident);
    if (other) {
      out.push(
        `RWY ${other.end.ident}, the other end of the same runway: ${tailText(other)}` +
          (other.usable ? "." : `, and it is not usable: ${other.reasons[0] ?? ""}`),
      );
    }
  }
  const longer = ranked.filter((r) => lengthFor(r) > lengthFor(rec));
  if (longer.length === 0) {
    out.push(`Longest runway at the aerodrome: ${lengthFor(rec).toLocaleString("en-US")} ft${lengthFor(rec) !== rec.end.lengthFt ? " to land on" : ""}.`);
  } else {
    const why = longer.map((r) =>
      r.usable ? `RWY ${r.end.ident} is longer but gets ${tailText(r)}` : `RWY ${r.end.ident} is longer but not usable: ${r.reasons[0]}`,
    );
    out.push(`Longest usable runway without a tailwind. ${why.join("; ")}.`);
  }
  if (hasTailwind(rec)) {
    out.push("Every usable runway gets a tailwind from at least one wind that counts, so length and then the least tailwind decided.");
  }
  if (usable.length === 1) out.push("It is the only usable runway end.");
  return out;
}

const fmt = (n: number) => (Math.round(n * 10) / 10).toString();

export type { Wind };
