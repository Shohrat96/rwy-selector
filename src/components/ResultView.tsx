import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { ConditionPick, EndAssessment, Notam, WindComponents } from "@/lib/core/types";

type Dated<T> = { [K in keyof T]: T[K] extends Date ? string : T[K] extends Date | null | undefined ? string | null | undefined : T[K] };

export interface BriefingJson {
  selection: {
    icao: string;
    operation: "departure" | "arrival";
    at: string;
    isNight?: boolean;
    limits: { maxTailwindKt: number; maxCrosswindKt: number; useGusts: boolean; includeTemporary: boolean; tafWindowMin: number };
    windUsed?: { source: string; description: string };
    windScenarios: { source: string; kind: "prevailing" | "temporary"; label: string; text: string; from?: string; to?: string }[];
    window: { from: string; to: string };
    weather: {
      metar?: { raw: string; observedAt?: string; used: boolean; reason: string };
      taf?: {
        raw: string;
        issuedAt?: string;
        validFrom?: string;
        validTo?: string;
        groups: {
          label: string;
          text: string;
          kind: "prevailing" | "temporary";
          from: string;
          to: string;
          applies: boolean;
          reason: string;
          ceiling?: ConditionPick & { counts: boolean };
          visibility?: ConditionPick & { counts: boolean };
        }[];
      };
    };
    conditions?: { ceiling?: ConditionPick; visibility?: ConditionPick };
    brief: { label: string; text: string }[];
    recommended?: EndAssessment;
    pickReasons: string[];
    ranked: EndAssessment[];
    aerodromeClosed?: { notamId: string; text: string };
    checked: { wind: boolean; notams: boolean };
    warnings: string[];
  };
  sources: { name: string; ok: boolean; detail: string }[];
  notams?: Dated<Notam>[];
  airportName?: string;
}

export function ResultView({ data }: { data: BriefingJson }) {
  const s = data.selection;
  const rec = s.recommended;
  const runwayNotamIds = new Set(s.ranked.flatMap((r) => r.notamIds));
  const runwayNotams = (data.notams ?? []).filter((n) => runwayNotamIds.has(n.id));

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            {s.icao} {data.airportName ? <span className="text-muted-foreground text-sm font-normal">{data.airportName}</span> : null}
            <Badge variant="secondary">{s.operation}</Badge>
            <Badge variant="outline">{s.operation === "departure" ? "ETD" : "ETA"} {hm(s.at)}</Badge>
            {s.isNight !== undefined && <Badge variant="outline">{s.isNight ? "night" : "day"}</Badge>}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {rec ? (
            <div>
              {s.checked.wind && s.checked.notams ? (
                <div className="text-muted-foreground text-sm">Recommended runway</div>
              ) : (
                <div className="text-sm font-medium text-amber-600">
                  Longest runway only: not checked against {[!s.checked.wind && "wind", !s.checked.notams && "NOTAMs"].filter(Boolean).join(" or ")}
                </div>
              )}
              <div className="text-4xl font-semibold">RWY {rec.end.ident}</div>
              <div className="text-sm">
                {rec.end.lengthFt.toLocaleString()} ft ({Math.round(rec.end.lengthFt * 0.3048).toLocaleString()} m)
                {rec.steadyComponents ? <> · expected {wind(rec.steadyComponents)}</> : null}
                {rec.components ? <> · worst case {wind(rec.components)}</> : null}
              </div>
              {s.pickReasons.length > 0 && (
                <div className="mt-2 text-sm">
                  <div className="font-medium">Why RWY {rec.end.ident}</div>
                  <ul className="text-muted-foreground list-disc pl-5">
                    {s.pickReasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <div className="text-destructive text-lg font-semibold">No runway meets the limits and NOTAMs</div>
          )}
          <div className="text-sm">
            <span className="font-medium">Wind: </span>
            {s.windUsed ? s.windUsed.description : "not checked"}
          </div>
          <div className="text-sm">
            <span className="font-medium">Weather window: </span>
            {hm(s.window.from)} to {hm(s.window.to)} ({s.operation === "departure" ? "ETD" : "ETA"} ±{s.limits.tafWindowMin} min).{" "}
            {s.windScenarios.length} wind{s.windScenarios.length === 1 ? "" : "s"} checked, see Weather below.
          </div>
          <div className="text-muted-foreground text-xs">
            Limits: tailwind {s.limits.maxTailwindKt} kt, crosswind {s.limits.maxCrosswindKt} kt, gusts{" "}
            {s.limits.useGusts ? "counted" : "not counted"}, TAF window ±{s.limits.tafWindowMin} min.
          </div>
          {s.warnings.map((w, i) => (
            <p key={i} className="text-destructive text-sm">⚠ {w}</p>
          ))}
        </CardContent>
      </Card>

      {s.brief?.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Weather brief</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="text-muted-foreground text-xs">
              {hm(s.window.from)} to {hm(s.window.to)}. Only what applies by the OM-A rules: BECMG worse from its start and better
              from its end, TEMPO/PROB only when worse, PROB TEMPO left out, a group with no value keeps the one before, METAR only
              within 90 minutes.
            </div>
            <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1">
              {s.brief.map((b) => (
                <div key={b.label} className="contents">
                  <dt className="font-medium">{b.label}</dt>
                  <dd>{b.text}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>All runways</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-muted-foreground text-left">
              <tr>
                <th className="py-1 pr-3">RWY</th>
                <th className="pr-3">Length</th>
                <th className="pr-3">Expected wind</th>
                <th className="pr-3">Worst case</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {s.ranked.map((r) => (
                <tr key={r.end.ident} className="border-t align-top">
                  <td className="py-2 pr-3 font-mono font-medium">{r.end.ident}</td>
                  <td className="pr-3 whitespace-nowrap">
                    {r.end.lengthFt.toLocaleString()} ft
                    {s.operation === "arrival" && r.landingDistanceFt !== undefined && r.landingDistanceFt !== r.end.lengthFt && (
                      <div className="text-muted-foreground text-xs">{r.landingDistanceFt.toLocaleString()} ft to land</div>
                    )}
                  </td>
                  <td className="pr-3 whitespace-nowrap">{r.steadyComponents ? wind(r.steadyComponents) : "—"}</td>
                  <td className="pr-3">
                    <div className="whitespace-nowrap">{r.components ? wind(r.components) : "—"}</div>
                    {r.windDrivers && (
                      <div className="text-muted-foreground text-xs">
                        {r.windDrivers.tail === r.windDrivers.cross
                          ? `from ${r.windDrivers.tail}`
                          : `along: ${r.windDrivers.tail} · across: ${r.windDrivers.cross}`}
                      </div>
                    )}
                    {r.directionalTail && r.directionalTail.kt > 0.05 && (
                      <div className="text-xs text-amber-600">
                        tailwind {Math.round(r.directionalTail.kt * 10) / 10} kt from {r.directionalTail.by} ({r.directionalTail.wind})
                      </div>
                    )}
                    {r.warningOnlyTail && r.warningOnlyTail.kt > 0.05 && (
                      <div className="text-muted-foreground text-xs">
                        warning only: tailwind {Math.round(r.warningOnlyTail.kt * 10) / 10} kt from {r.warningOnlyTail.by}
                      </div>
                    )}
                  </td>
                  <td className="space-y-1 py-2">
                    <Badge variant={r.usable ? "default" : "destructive"}>{r.usable ? "usable" : "not usable"}</Badge>
                    {r.reasons.map((x, i) => <div key={i} className="text-destructive">✗ {x}</div>)}
                    {r.warnings.map((x, i) => <div key={i} className="text-amber-600">! {x}</div>)}
                    {r.notes.map((x, i) => <div key={i} className="text-muted-foreground">· {x}</div>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Weather</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {s.conditions && (
            <div className="space-y-1">
              <div className="font-medium">Applicable in the window, worst case ({hm(s.window.from)} to {hm(s.window.to)})</div>
              {s.conditions.ceiling && (
                <div>
                  Ceiling: <span className="font-medium">{s.conditions.ceiling.description}</span>{" "}
                  <span className="text-muted-foreground text-xs">{pickSource(s.conditions.ceiling)}</span>
                </div>
              )}
              {s.conditions.visibility && (
                <div>
                  Visibility: <span className="font-medium">{s.conditions.visibility.description}</span>{" "}
                  <span className="text-muted-foreground text-xs">{pickSource(s.conditions.visibility)}</span>
                </div>
              )}
              <div className="text-muted-foreground text-xs">
                Shown for your check against the minima; the runway pick uses wind and NOTAMs only.
              </div>
            </div>
          )}
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">METAR</span>
              {s.weather.metar && (
                <Badge variant={s.weather.metar.used ? "default" : "outline"}>{s.weather.metar.used ? "used" : "not used"}</Badge>
              )}
            </div>
            {s.weather.metar ? (
              <>
                <pre className="bg-muted overflow-x-auto rounded p-2 text-xs whitespace-pre-wrap">{s.weather.metar.raw}</pre>
                <div className="text-muted-foreground text-xs">{s.weather.metar.reason}</div>
              </>
            ) : (
              <div className="text-muted-foreground">No METAR.</div>
            )}
          </div>
          <div className="space-y-1">
            <div className="font-medium">TAF</div>
            {s.weather.taf ? (
              <>
                <pre className="bg-muted overflow-x-auto rounded p-2 text-xs whitespace-pre-wrap">
                  {formatTaf(s.weather.taf.raw)}
                </pre>
                <div className="text-muted-foreground text-xs">
                  Issued {s.weather.taf.issuedAt ? hm(s.weather.taf.issuedAt) : "?"}, valid {s.weather.taf.validFrom ? hm(s.weather.taf.validFrom) : "?"} to{" "}
                  {s.weather.taf.validTo ? hm(s.weather.taf.validTo) : "?"}. A group counts from its start time, not at its end time.
                </div>
                <div className="overflow-x-auto">
                  <table className="mt-2 w-full text-xs">
                    <thead className="text-muted-foreground text-left">
                      <tr>
                        <th className="py-1 pr-2">Group</th>
                        <th className="pr-2">In force</th>
                        <th className="pr-2">Used?</th>
                        <th>Why</th>
                      </tr>
                    </thead>
                    <tbody>
                      {s.weather.taf.groups.map((g, i) => (
                        <tr key={i} className="border-t align-top">
                          <td className="py-1 pr-2">
                            <div className="font-mono">{g.text}</div>
                            {(g.ceiling || g.visibility) && (
                              <div className="text-muted-foreground mt-1">
                                {g.ceiling && <div>Ceiling {g.ceiling.description}{g.ceiling.carriedFrom ? `, carried from ${g.ceiling.carriedFrom}` : ""}</div>}
                                {g.visibility && <div>Vis {g.visibility.description}{g.visibility.carriedFrom ? `, carried from ${g.visibility.carriedFrom}` : ""}</div>}
                              </div>
                            )}
                          </td>
                          <td className="pr-2 whitespace-nowrap">
                            {hm(g.from)}
                            <br />
                            to {hm(g.to)}
                          </td>
                          <td className="pr-2">
                            <Badge variant={g.applies ? "default" : "outline"}>
                              {g.applies ? (g.kind === "temporary" ? (s.limits.includeTemporary ? "yes, worst case" : "warning only") : "yes") : "no"}
                            </Badge>
                          </td>
                          <td>
                            {g.reason.split(/\. (?=[A-Z])/).map((part, i) =>
                              i === 0 ? (
                                <div key={i}>{part}</div>
                              ) : (
                                <div key={i} className="mt-1 text-xs">
                                  <Badge variant="secondary" className="mr-1">OM-A</Badge>
                                  {part}
                                </div>
                              ),
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="text-muted-foreground">No TAF.</div>
            )}
          </div>
        </CardContent>
      </Card>

      {runwayNotams.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>NOTAMs about the runways</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {runwayNotams.map((n) => (
              <pre key={n.id} className="bg-muted overflow-x-auto rounded p-2 text-xs whitespace-pre-wrap">{n.raw}</pre>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Sources</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          {data.sources.map((src) => (
            <div key={src.name}>
              {src.ok ? "✓" : "✗"} <span className="font-medium">{src.name}</span>:{" "}
              <span className="text-muted-foreground font-mono text-xs">{src.detail}</span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function wind(c: WindComponents): string {
  const along = c.headwindKt >= 0 ? `${c.headwindKt} kt head` : `${-c.headwindKt} kt tail`;
  const across = c.crosswindKt ? `${c.crosswindKt} kt cross${c.crosswindFrom ? ` from ${c.crosswindFrom}` : ""}` : "no cross";
  return `${along}, ${across}`;
}

function hm(iso: string): string {
  return iso.slice(0, 16).replace("T", " ") + "Z";
}

/** One TAF group per line, as briefings print it. PROB30 TEMPO stays on one line. */
function formatTaf(raw: string): string {
  const tokens = raw.split(" ");
  return tokens
    .map((t, i) => {
      const startsGroup = /^(FM\d{6}|BECMG|TEMPO|PROB\d{2})$/.test(t) && !/^PROB\d{2}$/.test(tokens[i - 1] ?? "");
      return (startsGroup ? "\n  " : i ? " " : "") + t;
    })
    .join("");
}

function pickSource(p: ConditionPick): string {
  return p.carriedFrom ? `from ${p.by}, which gives none, so ${p.carriedFrom} holds` : `from ${p.by}`;
}
