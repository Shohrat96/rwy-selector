import type { Metar, Notam, Operation, RunwayEnd, Selection, Taf, Limits } from "./core/types";
import { selectRunway } from "./core/select";
import { parseMinima } from "./core/minima";
import { getRunways } from "./sources/ourairports";
import { getMetar, getTaf } from "./sources/aviationweather";
import { getNotams } from "./sources/faaNotams";
import { parseNotam, splitNotams } from "./core/notam";
import { parseMetar } from "./core/metar";
import { parseTaf } from "./core/taf";

export interface BriefingRequest {
  icao: string;
  operation: Operation;
  at?: Date;
  limits?: Partial<Limits>;
  /** Operator minima, one per line: runway operation ceiling-ft visibility-m. */
  minima?: string;
  /** Text the user pasted. When given, it replaces that live source. */
  pasted?: { metar?: string; taf?: string; notams?: string };
}

export interface SourceStatus {
  name: string;
  ok: boolean;
  detail: string;
}

export interface Briefing {
  selection: Selection;
  sources: SourceStatus[];
  metar?: Metar;
  taf?: Taf;
  notams?: Notam[];
  runways: RunwayEnd[];
  airportName?: string;
}

export async function buildBriefing(req: BriefingRequest): Promise<Briefing> {
  const icao = req.icao.trim().toUpperCase();
  const at = req.at ?? new Date();
  const sources: SourceStatus[] = [];

  const [rwy, metar, taf, notams] = await Promise.allSettled([
    getRunways(icao),
    req.pasted?.metar ? Promise.resolve(parseMetar(req.pasted.metar, at)) : getMetar(icao),
    req.pasted?.taf ? Promise.resolve(parseTaf(req.pasted.taf, at)) : getTaf(icao),
    req.pasted?.notams ? Promise.resolve(splitNotams(req.pasted.notams).map(parseNotam)) : getNotams(icao),
  ]);

  const runways = rwy.status === "fulfilled" ? rwy.value.runways : [];
  sources.push(
    rwy.status === "fulfilled"
      ? { name: "Runways (OurAirports)", ok: runways.length > 0, detail: runways.length ? `${runways.length} runway ends` : `no runways for ${icao}` }
      : { name: "Runways (OurAirports)", ok: false, detail: errorText(rwy.reason) },
  );
  const m = metar.status === "fulfilled" ? metar.value : undefined;
  sources.push(
    metar.status === "fulfilled"
      ? { name: req.pasted?.metar ? "METAR (pasted)" : "METAR (aviationweather.gov)", ok: Boolean(m), detail: m ? m.raw : "no current METAR" }
      : { name: "METAR (aviationweather.gov)", ok: false, detail: errorText(metar.reason) },
  );
  const t = taf.status === "fulfilled" ? taf.value : undefined;
  sources.push(
    taf.status === "fulfilled"
      ? { name: req.pasted?.taf ? "TAF (pasted)" : "TAF (aviationweather.gov)", ok: Boolean(t), detail: t ? t.raw : "no current TAF" }
      : { name: "TAF (aviationweather.gov)", ok: false, detail: errorText(taf.reason) },
  );
  const n = notams.status === "fulfilled" ? notams.value : undefined;
  sources.push(
    notams.status === "fulfilled"
      ? { name: req.pasted?.notams ? "NOTAMs (pasted)" : "NOTAMs (FAA NOTAM Search)", ok: true, detail: `${n!.length} NOTAMs` }
      : { name: "NOTAMs (FAA NOTAM Search)", ok: false, detail: errorText(notams.reason) },
  );

  const parsedMinima = req.minima ? parseMinima(req.minima) : undefined;
  const selection = selectRunway({
    icao,
    operation: req.operation,
    at,
    runways,
    metar: m,
    taf: t,
    notams: n,
    limits: req.limits,
    minima: parsedMinima?.minima,
    position: m?.lat !== undefined && m?.lon !== undefined ? { lat: m.lat, lon: m.lon } : undefined,
  });

  if (parsedMinima?.errors.length) selection.warnings.push(...parsedMinima.errors);
  return { selection, sources, metar: m, taf: t, notams: n, runways, airportName: m?.name };
}

function errorText(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === "TimeoutError") return "timed out";
    if (typeof window !== "undefined" && e instanceof TypeError) {
      return "the browser could not read it (the site does not allow cross-origin requests, or the network failed)";
    }
    const cause = (e as Error & { cause?: { code?: string; message?: string } }).cause;
    return cause?.code || cause?.message ? `${e.message} (${cause.code ?? cause.message})` : e.message;
  }
  return String(e);
}
