import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { EndAssessment, Notam, WindComponents } from "@/lib/core/types";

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
    recommended?: EndAssessment;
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
            <Badge variant="outline">{s.at.slice(0, 16).replace("T", " ")}Z</Badge>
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
                {rec.components ? <> · worst case {wind(rec.components)}</> : null}
              </div>
            </div>
          ) : (
            <div className="text-destructive text-lg font-semibold">No runway meets the limits and NOTAMs</div>
          )}
          <div className="text-sm">
            <span className="font-medium">Wind: </span>
            {s.windUsed ? s.windUsed.description : "not checked"}
          </div>
          <div className="text-sm">
            <div className="font-medium">
              Weather checked {hm(s.window.from)} to {hm(s.window.to)}
            </div>
            <ul className="mt-1 space-y-1">
              {s.windScenarios.map((w, i) => (
                <li key={i} className="flex flex-wrap items-baseline gap-2">
                  <Badge variant={w.kind === "temporary" ? "outline" : "secondary"}>
                    {w.kind === "temporary" ? (s.limits.includeTemporary ? "temporary, counted" : "temporary, warning only") : "prevailing"}
                  </Badge>
                  <span className="font-mono text-xs">{w.text}</span>
                </li>
              ))}
              {s.windScenarios.length === 0 && <li className="text-muted-foreground">No METAR or TAF wind for this time.</li>}
            </ul>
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
                <th className="pr-3">Wind (worst)</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {s.ranked.map((r) => (
                <tr key={r.end.ident} className="border-t align-top">
                  <td className="py-2 pr-3 font-mono font-medium">{r.end.ident}</td>
                  <td className="pr-3 whitespace-nowrap">{r.end.lengthFt.toLocaleString()} ft</td>
                  <td className="pr-3">
                    <div className="whitespace-nowrap">{r.components ? wind(r.components) : "—"}</div>
                    {r.windDrivers && (
                      <div className="text-muted-foreground text-xs">
                        {r.windDrivers.tail === r.windDrivers.cross
                          ? `from ${r.windDrivers.tail}`
                          : `along: ${r.windDrivers.tail} · across: ${r.windDrivers.cross}`}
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
