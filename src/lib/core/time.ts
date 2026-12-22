/**
 * Resolve a day-of-month + hour (+ minute) found in a METAR/TAF/NOTAM to a full UTC date,
 * picking the month that puts it closest to the reference time.
 */
export function resolveDayHour(day: number, hour: number, minute: number, ref: Date): Date {
  let best: Date | undefined;
  for (const monthOffset of [-1, 0, 1]) {
    const d = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() + monthOffset, day, 0, minute));
    // Hour 24 means the end of that day.
    d.setUTCHours(hour);
    if (d.getUTCDate() !== day && hour !== 24) continue; // e.g. 31 in a 30-day month
    if (!best || Math.abs(d.getTime() - ref.getTime()) < Math.abs(best.getTime() - ref.getTime())) {
      best = d;
    }
  }
  return best ?? new Date(NaN);
}

/** NOTAM date-time group YYMMDDhhmm (UTC). */
export function parseNotamDate(group: string): Date | undefined {
  const m = group.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (!m) return undefined;
  const [, yy, mo, dd, hh, mi] = m.map(Number);
  const d = new Date(Date.UTC(2000 + yy, mo - 1, dd, hh, mi));
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export function fmtUtc(d?: Date | null): string {
  if (!d) return "—";
  return d.toISOString().slice(0, 16).replace("T", " ") + "Z";
}
