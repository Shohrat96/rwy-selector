/** One usable direction of a physical runway, e.g. "16" of "16/34". */
export interface RunwayEnd {
  ident: string; // normalised, e.g. "04L", "16"
  runwayId: string; // physical runway, e.g. "16/34"
  headingTrue: number; // degrees true
  headingIsApprox?: boolean; // true when derived from magnetic alignment or the designator
  lengthFt: number; // full physical length
  widthFt?: number;
  surface?: string;
  lighted?: boolean;
  closedInDatabase?: boolean; // OurAirports "closed" flag
  displacedThresholdFt?: number;
  elevationFt?: number;
  lat?: number;
  lon?: number;
}

export interface Wind {
  /** Degrees true. null for variable (VRB) or calm. */
  directionTrue: number | null;
  speedKt: number;
  gustKt?: number;
  /** Variable between two directions, e.g. 240V300. */
  variableFrom?: number;
  variableTo?: number;
  isVariable?: boolean;
  isCalm?: boolean;
}

export type TafChange = "BASE" | "FM" | "BECMG" | "TEMPO" | "PROB";

export interface TafPeriod {
  from: Date;
  to: Date;
  change: TafChange;
  probability?: number;
  /** For PROB30 TEMPO and similar. */
  tempo?: boolean;
  wind?: Wind;
  /** The group as written, e.g. "TEMPO 2218/2305 12005KT 3000 BR BKN005". */
  text: string;
}

/** One wind the weather says can happen around the time asked. */
export interface WindScenario {
  source: "METAR" | "TAF";
  /** prevailing: METAR, TAF base, FM, BECMG. temporary: TEMPO, PROB30/40. */
  kind: "prevailing" | "temporary";
  wind: Wind;
  /** Short name, e.g. "TAF TEMPO 2218/2305". */
  label: string;
  /** The group or report as written. */
  text: string;
  from?: Date;
  to?: Date;
  /** For a BECMG group: how its change was judged, which sets when it starts to count. */
  becmgRule?: "deterioration" | "improvement" | "mixed" | "same";
  /** For a TEMPO/PROB group: how it compares with the prevailing wind. Improvements are left out. */
  temporaryRule?: "deterioration" | "mixed" | "same";
}

export interface Metar {
  raw: string;
  observedAt?: Date;
  wind?: Wind;
  lat?: number;
  lon?: number;
  name?: string;
}

export interface Taf {
  raw: string;
  issuedAt?: Date;
  validFrom?: Date;
  validTo?: Date;
  periods: TafPeriod[];
}

export type Operation = "departure" | "arrival";

export interface Notam {
  id: string; // e.g. "A0337/26"
  raw: string;
  qCode?: string; // e.g. "QMRLC"
  location?: string; // A)
  start?: Date; // B)
  end?: Date | null; // C), null = PERM
  endIsEstimate?: boolean;
  schedule?: string; // D)
  text: string; // E)
  kind?: "NOTAMN" | "NOTAMR" | "NOTAMC" | "DOMESTIC" | "UNKNOWN";
}

export type NotamEffectType =
  | "aerodrome-closed"
  | "runway-closed"
  | "runway-restricted"
  | "declared-distances"
  | "runway-info";

export interface NotamEffect {
  notamId: string;
  type: NotamEffectType;
  /** Runway ends the effect applies to. Empty for aerodrome-wide effects. */
  runwayEnds: string[];
  /** Operations the restriction applies to. Undefined = both. */
  operations?: Operation[];
  /** Restriction only applies at night (ICAO: between evening and morning civil twilight). */
  nightOnly?: boolean;
  /** Restriction only during daily hours, e.g. "BTN 2000-0400" (UTC, minutes from midnight). */
  dailyWindowUtc?: { fromMin: number; toMin: number };
  summary: string;
  text: string;
}

export interface Limits {
  maxTailwindKt: number;
  maxCrosswindKt: number;
  /** Count gusts in the components (conservative). */
  useGusts: boolean;
  /** TEMPO and PROB groups count against the limits (otherwise they only warn). */
  includeTemporary: boolean;
  /** Minutes either side of the time asked in which TAF groups count (planning window). */
  tafWindowMin: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxTailwindKt: 10,
  maxCrosswindKt: 25,
  useGusts: true,
  includeTemporary: true,
  tafWindowMin: 60,
};

export interface WindComponents {
  headwindKt: number; // negative = tailwind
  crosswindKt: number; // absolute value
  crosswindFrom?: "left" | "right";
}

export interface EndAssessment {
  end: RunwayEnd;
  usable: boolean;
  reasons: string[]; // why it was rejected
  warnings: string[];
  notes: string[]; // informational NOTAMs etc.
  /** Components for the wind used in the check (worst case of the considered wind). */
  components?: WindComponents;
  /** Components for the steady wind, for display. */
  steadyComponents?: WindComponents;
  /** Which weather item gave the worst tailwind and the worst crosswind. */
  windDrivers?: { tail?: string; cross?: string };
  /**
   * Worst tailwind from a wind with a direction (not VRB or calm) among the winds that count.
   * VRB gives the same worst case on every runway, so this is what tells the ends apart.
   */
  directionalTail?: { kt: number; by: string; wind: string };
  /** Operator minima that applied to this end, if any were given. */
  minimum?: { ceilingFt: number; visibilityM: number; line: string };
  /** Same, from TEMPO/PROB groups set to warn only: used last, to break a tie. */
  warningOnlyTail?: { kt: number; by: string; wind: string };
  landingDistanceFt?: number; // length minus displaced threshold, rough LDA
  notamIds: string[];
}

export interface Selection {
  icao: string;
  operation: Operation;
  at: Date;
  isNight?: boolean;
  limits: Limits;
  windUsed?: { source: "METAR" | "TAF"; wind: Wind; description: string };
  /** Every wind considered in the window, prevailing and temporary. */
  windScenarios: WindScenario[];
  window: { from: Date; to: Date };
  /** The full reports and, for each part, whether it was used and why. */
  weather: {
    metar?: { raw: string; observedAt?: Date; used: boolean; reason: string };
    taf?: {
      raw: string;
      issuedAt?: Date;
      validFrom?: Date;
      validTo?: Date;
      groups: {
        label: string;
        text: string;
        kind: "prevailing" | "temporary";
        from: Date;
        to: Date;
        applies: boolean;
        reason: string;
        /** Ceiling and visibility the group gives, or carries from the prevailing group when it gives none. */
        ceiling?: ConditionPick & { counts: boolean };
        visibility?: ConditionPick & { counts: boolean };
      }[];
    };
  };
  /** Lowest ceiling and visibility in the window (METAR if used, TAF prevailing, worse TEMPO/PROB). */
  conditions?: { ceiling?: ConditionPick; visibility?: ConditionPick };
  recommended?: EndAssessment;
  /** Why the recommended runway end came first, in plain sentences. */
  pickReasons: string[];
  ranked: EndAssessment[]; // usable first, best first
  aerodromeClosed?: { notamId: string; text: string };
  /** What the recommendation was checked against. */
  checked: { wind: boolean; notams: boolean };
  warnings: string[];
}

/** A ceiling or visibility and the report group it came from. */
export interface ConditionPick {
  /** Ceiling in ft (null: no ceiling) or visibility in m. */
  value: number | null;
  /** As written, e.g. "BKN005", "1500", "CAVOK". */
  text: string;
  /** Plain words, e.g. "500 ft (BKN005)". */
  description: string;
  by: string;
  /** Set when the group gives none and the value is carried from an earlier group. */
  carriedFrom?: string;
}
