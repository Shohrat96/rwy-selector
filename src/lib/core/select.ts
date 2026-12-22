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
import { tafGroupDecisions, tafWindScenarios } from "./taf";
import { interpretNotam, isActiveAt, restrictionApplies } from "./notam";
import { isNightAt } from "./night";
import { fmtUtc } from "./time";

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
  if (input.taf) windScenarios.push(...tafWindScenarios(input.taf, window.from, window.to));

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
      groups: tafGroupDecisions(input.taf, window.from, window.to),
    };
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

    if (windScenarios.length) {
      // Worst along the runway (least headwind) and worst across it, each with what caused it.
      let along: { head: number; by: WindScenario } | undefined;
      let across: { kt: number; from?: "left" | "right"; by: WindScenario } | undefined;
      for (const sc of windScenarios) {
        const c = worstComponents(sc.wind, end.headingTrue, limits.useGusts);
        if (sc.kind === "temporary" && !limits.includeTemporary) {
          const tail = Math.max(0, -c.headwindKt);
          if (tail > limits.maxTailwindKt || c.crosswindKt > limits.maxCrosswindKt) {
            a.warnings.push(`${sc.label} (${describeWind(sc.wind)}) would exceed the limits: tail ${fmt(tail)} / cross ${fmt(c.crosswindKt)} kt`);
          }
          continue;
        }
        if (!along || c.headwindKt < along.head) along = { head: c.headwindKt, by: sc };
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
      if (windUsed) a.steadyComponents = steadyComponents(windUsed.wind, end.headingTrue);
    }

    a.usable = a.reasons.length === 0;
    return a;
  });

  /* ---------- rank: usable, longest, most headwind, least crosswind ---------- */
  const ranked = [...assessments].sort((x, y) => {
    if (x.usable !== y.usable) return x.usable ? -1 : 1;
    if (y.end.lengthFt !== x.end.lengthFt) return y.end.lengthFt - x.end.lengthFt;
    const hx = x.components?.headwindKt ?? 0;
    const hy = y.components?.headwindKt ?? 0;
    if (hy !== hx) return hy - hx;
    const cx = x.components?.crosswindKt ?? 0;
    const cy = y.components?.crosswindKt ?? 0;
    if (cx !== cy) return cx - cy;
    return x.end.ident.localeCompare(y.end.ident);
  });

  const recommended = ranked.find((r) => r.usable);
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
    recommended,
    ranked,
    aerodromeClosed: adClosed ? { notamId: adClosed.notamId, text: adClosed.text } : undefined,
    checked: { wind: Boolean(windUsed), notams: input.notams !== undefined },
    warnings,
  };
}

const fmt = (n: number) => (Math.round(n * 10) / 10).toString();

export type { Wind };
