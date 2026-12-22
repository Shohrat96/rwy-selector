export const USER_AGENT = "runway-selector/0.1 (+https://github.com/Shohrat96/rwy-selector)";

const inBrowser = typeof window !== "undefined";

export async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = 15000): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    // Browsers don't let a page set User-Agent, and an extra header would force a CORS preflight.
    headers: inBrowser ? init.headers : { "User-Agent": USER_AGENT, ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(ms),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`${new URL(url).host} answered HTTP ${res.status}`);
  return res;
}

/** Server-side setting; undefined in the browser. */
export function env(name: string): string | undefined {
  return typeof process !== "undefined" && process.env ? process.env[name] : undefined;
}
