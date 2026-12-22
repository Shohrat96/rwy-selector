import type { RunwayEnd } from "../core/types";
import { indexOurAirportsRunways } from "../core/runways";
import { fetchWithTimeout } from "./http";

/**
 * Runways from OurAirports (public domain, updated daily): https://ourairports.com/data/
 * The CSV is downloaded on every request, so closures and new runways show up as soon as
 * OurAirports publishes them. Nothing is cached or read from disk.
 */
const RUNWAYS_URL = process.env.RUNWAYS_CSV_URL || "https://davidmegginson.github.io/ourairports-data/runways.csv";

export async function getRunways(icao: string): Promise<{ runways: RunwayEnd[]; source: string }> {
  const id = icao.toUpperCase();
  const text = await (await fetchWithTimeout(RUNWAYS_URL, {}, 30000)).text();
  // Parse only the header and this airport's rows; the file holds every airport in the world.
  const nl = text.indexOf("\n");
  const header = text.slice(0, nl);
  const rows = text
    .slice(nl + 1)
    .split("\n")
    .filter((line) => line.includes(`,"${id}",`));
  const runways = indexOurAirportsRunways([header, ...rows].join("\n")).get(id) ?? [];
  return { runways, source: RUNWAYS_URL };
}
