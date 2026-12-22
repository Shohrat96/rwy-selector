import type { RunwayEnd } from "./types";
import { parseCsv } from "./csv";
import { normaliseIdent } from "./notam";

/** Build runway ends from OurAirports runways.csv rows, keyed by airport ident. */
export function indexOurAirportsRunways(csvText: string): Map<string, RunwayEnd[]> {
  const rows = parseCsv(csvText);
  const header = rows[0];
  const col = (name: string) => header.indexOf(name);
  const c = {
    airport: col("airport_ident"),
    length: col("length_ft"),
    width: col("width_ft"),
    surface: col("surface"),
    lighted: col("lighted"),
    closed: col("closed"),
    le: col("le_ident"),
    leLat: col("le_latitude_deg"),
    leLon: col("le_longitude_deg"),
    leElev: col("le_elevation_ft"),
    leHdg: col("le_heading_degT"),
    leDthr: col("le_displaced_threshold_ft"),
    he: col("he_ident"),
    heLat: col("he_latitude_deg"),
    heLon: col("he_longitude_deg"),
    heElev: col("he_elevation_ft"),
    heHdg: col("he_heading_degT"),
    heDthr: col("he_displaced_threshold_ft"),
  };
  const num = (v: string | undefined) => (v === undefined || v === "" ? undefined : Number(v));
  const map = new Map<string, RunwayEnd[]>();

  for (const r of rows.slice(1)) {
    if (r.length < header.length) continue;
    const airport = r[c.airport]?.toUpperCase();
    const length = num(r[c.length]);
    if (!airport || !length) continue;
    const le = r[c.le] ? normaliseIdent(r[c.le]) : "";
    const he = r[c.he] ? normaliseIdent(r[c.he]) : "";
    if (!/^\d{2}[LRC]?$/.test(le)) continue; // helipads, water lanes, "N/S" etc.
    const runwayId = he ? `${le}/${he}` : le;
    const shared = {
      runwayId,
      lengthFt: length,
      widthFt: num(r[c.width]),
      surface: r[c.surface] || undefined,
      lighted: r[c.lighted] === "1",
      closedInDatabase: r[c.closed] === "1",
    };
    const leHdg = num(r[c.leHdg]);
    const heHdg = num(r[c.heHdg]);
    const ends: RunwayEnd[] = [];
    ends.push({
      ...shared,
      ident: le,
      headingTrue: leHdg ?? designatorHeading(le),
      headingIsApprox: leHdg === undefined,
      displacedThresholdFt: num(r[c.leDthr]),
      elevationFt: num(r[c.leElev]),
      lat: num(r[c.leLat]),
      lon: num(r[c.leLon]),
    });
    if (/^\d{2}[LRC]?$/.test(he)) {
      ends.push({
        ...shared,
        ident: he,
        headingTrue: heHdg ?? (leHdg !== undefined ? (leHdg + 180) % 360 : designatorHeading(he)),
        headingIsApprox: heHdg === undefined && leHdg === undefined,
        displacedThresholdFt: num(r[c.heDthr]),
        elevationFt: num(r[c.heElev]),
        lat: num(r[c.heLat]),
        lon: num(r[c.heLon]),
      });
    }
    const list = map.get(airport) ?? [];
    list.push(...ends);
    map.set(airport, list);
  }
  return map;
}

/** Rough heading from the designator: "16" -> 160°. Magnetic, so only a last resort. */
export function designatorHeading(ident: string): number {
  return (Number(ident.slice(0, 2)) * 10) % 360;
}
