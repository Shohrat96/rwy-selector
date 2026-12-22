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
} from "./types";
import { DEFAULT_LIMITS } from "./types";
import { describeWind, steadyComponents, worstComponents } from "./wind";
import { tafWindsAt } from "./taf";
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
  let windUsed: Selection["windUsed"];
  const tempoWinds: Selection["tempoWinds"] = [];
  const metarFresh =
    input.metar?.wind &&
    input.metar.observedAt &&
    Math.abs(at.getTime() - input.metar.observedAt.getTime()) <= METAR_WINDOW_MS;
  const tafWinds = input.taf ? tafWindsAt(input.taf, at) : undefined;

  if (metarFresh) {
    windUsed = {
      source: "METAR",
      wind: input.metar!.wind!,
      description: `METAR ${fmtUtc(input.metar!.observedAt)}: ${describeWind(input.metar!.wind!)}`,
    };
  } else if (tafWinds?.prevailing) {
    windUsed = {
      source: "TAF",
      wind: tafWinds.prevailing.wind,
      description: `${tafWinds.prevailing.description} at ${fmtUtc(at)}: ${describeWind(tafWinds.prevailing.wind)}`,
    };
  } else {
    warnings.push(
      input.metar || input.taf
        ? `No METAR within 90 minutes of ${fmtUtc(at)} and no TAF wind for that time: wind was not checked.`
        : "No weather available: wind was not checked, runways are ranked by length only.",
    );
  }
  for (const alt of tafWinds?.alternatives ?? []) {
    tempoWinds.push({ wind: alt.wind, description: `${alt.description}: ${describeWind(alt.wind)}` });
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

    if (windUsed) {
      const worst = worstComponents(windUsed.wind, end.headingTrue, limits.useGusts);
      a.components = worst;
      a.steadyComponents = steadyComponents(windUsed.wind, end.headingTrue);
      if (-worst.headwindKt > limits.maxTailwindKt) {
        a.reasons.push(`Tailwind ${fmt(-worst.headwindKt)} kt over the ${limits.maxTailwindKt} kt limit`);
      }
      if (worst.crosswindKt > limits.maxCrosswindKt) {
        a.reasons.push(`Crosswind ${fmt(worst.crosswindKt)} kt over the ${limits.maxCrosswindKt} kt limit`);
      }
    }
    for (const t of tempoWinds) {
      const c = worstComponents(t.wind, end.headingTrue, limits.useGusts);
      if (!a.tempoComponents || c.crosswindKt > a.tempoComponents.crosswindKt || c.headwindKt < a.tempoComponents.headwindKt) {
        a.tempoComponents = c;
      }
      if (-c.headwindKt > limits.maxTailwindKt || c.crosswindKt > limits.maxCrosswindKt) {
        a.warnings.push(`${t.description} would exceed limits (tail ${fmt(Math.max(0, -c.headwindKt))} / cross ${fmt(c.crosswindKt)} kt)`);
      }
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
    tempoWinds,
    recommended,
    ranked,
    aerodromeClosed: adClosed ? { notamId: adClosed.notamId, text: adClosed.text } : undefined,
    checked: { wind: Boolean(windUsed), notams: input.notams !== undefined },
    warnings,
  };
}

const fmt = (n: number) => (Math.round(n * 10) / 10).toString();

export type { Wind };
