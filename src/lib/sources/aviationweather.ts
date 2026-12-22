import type { Metar, Taf } from "../core/types";
import { parseMetar } from "../core/metar";
import { parseTaf } from "../core/taf";
import { fetchWithTimeout } from "./http";

/** NOAA Aviation Weather Center data API (free, no key): https://aviationweather.gov/data/api/ */
const BASE = process.env.AWC_BASE_URL || "https://aviationweather.gov/api/data";

interface AwcMetar {
  rawOb?: string;
  reportTime?: string;
  obsTime?: number;
  lat?: number;
  lon?: number;
  name?: string;
}
interface AwcTaf {
  rawTAF?: string;
  issueTime?: string;
}

export async function getMetar(icao: string): Promise<Metar | undefined> {
  const res = await fetchWithTimeout(`${BASE}/metar?ids=${encodeURIComponent(icao)}&format=json`);
  const text = await res.text();
  if (!text.trim()) return undefined; // AWC answers 204/empty when there is no report
  const list = JSON.parse(text) as AwcMetar[];
  const m = list[0];
  if (!m?.rawOb) return undefined;
  const observed = m.obsTime ? new Date(m.obsTime * 1000) : m.reportTime ? new Date(m.reportTime) : new Date();
  const parsed = parseMetar(m.rawOb, observed);
  return { ...parsed, observedAt: parsed.observedAt ?? observed, lat: m.lat, lon: m.lon, name: m.name };
}

export async function getTaf(icao: string): Promise<Taf | undefined> {
  const res = await fetchWithTimeout(`${BASE}/taf?ids=${encodeURIComponent(icao)}&format=json`);
  const text = await res.text();
  if (!text.trim()) return undefined;
  const list = JSON.parse(text) as AwcTaf[];
  const t = list[0];
  if (!t?.rawTAF) return undefined;
  return parseTaf(t.rawTAF, t.issueTime ? new Date(t.issueTime) : new Date());
}
