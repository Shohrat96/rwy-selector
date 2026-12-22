import SunCalc from "suncalc";

/**
 * ICAO night: from the end of evening civil twilight to the beginning of morning civil twilight,
 * i.e. the sun more than 6° below the horizon.
 */
export function isNightAt(at: Date, lat: number, lon: number): boolean {
  const pos = SunCalc.getPosition(at, lat, lon);
  return (pos.altitude * 180) / Math.PI < -6;
}
