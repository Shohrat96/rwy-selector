import type { Notam } from "../core/types";
import { parseNotam } from "../core/notam";
import { env, fetchWithTimeout } from "./http";

/**
 * FAA NOTAM Search (free, no key). It carries international NOTAMs as well as US ones,
 * and it is the source e6bx.com shows on its airport pages.
 */
const SEARCH_URL = env("FAA_NOTAM_URL") || "https://notams.aim.faa.gov/notamSearch/search";
const MAX_PAGES = 20;

interface FaaNotam {
  icaoMessage?: string;
  traditionalMessage?: string;
  traditionalMessageFrom4thWord?: string;
  notamNumber?: string;
  cancelledOrExpired?: boolean;
}
interface FaaResponse {
  notamList?: FaaNotam[];
  totalNotamCount?: number;
  error?: string;
}

export async function getNotams(icao: string): Promise<Notam[]> {
  const out: Notam[] = [];
  const seen = new Set<string>();
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = new URLSearchParams({
      searchType: "0",
      designatorsForLocation: icao.toUpperCase(),
      offset: String(out.length),
      notamsOnly: "false",
    });
    const res = await fetchWithTimeout(SEARCH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const data = (await res.json()) as FaaResponse;
    if (data.error) throw new Error(`FAA NOTAM search: ${data.error}`);
    const list = data.notamList ?? [];
    let added = 0;
    for (const n of list) {
      if (n.cancelledOrExpired) continue;
      const raw = n.icaoMessage?.trim() || n.traditionalMessage?.trim();
      if (!raw || seen.has(raw)) continue;
      seen.add(raw);
      out.push(parseNotam(raw));
      added++;
    }
    const total = data.totalNotamCount ?? 0;
    if (added === 0 || list.length === 0 || seen.size >= total) break;
  }
  return out;
}
