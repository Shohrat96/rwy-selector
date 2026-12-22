import { readFile } from "node:fs/promises";
import type { RunwayEnd } from "../core/types";
import { indexOurAirportsRunways } from "../core/runways";
import { fetchWithTimeout } from "./http";

/**
 * Runways from OurAirports (public domain, updated daily):
 * https://ourairports.com/data/ . The ~4 MB CSV is downloaded once and kept in memory for 12 hours.
 * Set RUNWAYS_CSV_PATH to read a local copy instead (offline use, tests).
 */
const DEFAULT_URL = "https://davidmegginson.github.io/ourairports-data/runways.csv";
const TTL_MS = 12 * 60 * 60 * 1000;

let cache: { at: number; index: Map<string, RunwayEnd[]>; source: string } | undefined;
let inflight: Promise<NonNullable<typeof cache>> | undefined;

async function load(): Promise<NonNullable<typeof cache>> {
  const path = process.env.RUNWAYS_CSV_PATH;
  const url = process.env.RUNWAYS_CSV_URL || DEFAULT_URL;
  const text = path ? await readFile(path, "utf8") : await (await fetchWithTimeout(url, {}, 30000)).text();
  return { at: Date.now(), index: indexOurAirportsRunways(text), source: path ? `file ${path}` : url };
}

export async function getRunways(icao: string): Promise<{ runways: RunwayEnd[]; source: string }> {
  if (!cache || Date.now() - cache.at > TTL_MS) {
    inflight ??= load().finally(() => (inflight = undefined));
    cache = await inflight;
  }
  return { runways: cache.index.get(icao.toUpperCase()) ?? [], source: cache.source };
}
