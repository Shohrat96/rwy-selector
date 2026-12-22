"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ResultView, type BriefingJson } from "./ResultView";

export function RunwayApp() {
  const [icao, setIcao] = useState("UBBB");
  const [op, setOp] = useState<"departure" | "arrival">("departure");
  const [time, setTime] = useState(""); // UTC, from <input type="datetime-local">
  const [maxTail, setMaxTail] = useState("10");
  const [maxCross, setMaxCross] = useState("25");
  const [gusts, setGusts] = useState(true);
  const [tafWindow, setTafWindow] = useState("60");
  const [tempo, setTempo] = useState(true);
  const [showPaste, setShowPaste] = useState(false);
  const [metar, setMetar] = useState("");
  const [taf, setTaf] = useState("");
  const [notams, setNotams] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [data, setData] = useState<BriefingJson>();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(undefined);
    try {
      const params = {
        icao,
        op,
        time: time ? `${time}Z` : undefined,
        maxTail,
        maxCross,
        gusts,
        tafWindow,
        tempo,
        metar: showPaste ? metar : undefined,
        taf: showPaste ? taf : undefined,
        notams: showPaste ? notams : undefined,
      };
      let json: BriefingJson;
      if (process.env.NEXT_PUBLIC_STATIC === "1") {
        // Static build (GitHub Pages): no server, the browser fetches every source itself.
        const [{ buildBriefing }, { toBriefingRequest }] = await Promise.all([
          import("@/lib/briefing"),
          import("@/lib/request"),
        ]);
        const briefing = await buildBriefing(toBriefingRequest(params));
        json = JSON.parse(JSON.stringify(briefing)); // same shape as the API answer
      } else {
        const res = await fetch("/api/runway", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(params),
        });
        json = await res.json();
        if (!res.ok) throw new Error((json as unknown as { error?: string }).error ?? `HTTP ${res.status}`);
      }
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Aerodrome</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-[8rem_auto_1fr]">
              <label className="space-y-1 text-sm">
                <span className="font-medium">ICAO</span>
                <Input
                  value={icao}
                  onChange={(e) => setIcao(e.target.value.toUpperCase())}
                  maxLength={4}
                  placeholder="UBBB"
                  className="font-mono uppercase"
                  required
                />
              </label>
              <div className="space-y-1 text-sm">
                <span className="font-medium">Operation</span>
                <div className="flex gap-1">
                  {(["departure", "arrival"] as const).map((o) => (
                    <Button key={o} type="button" variant={op === o ? "default" : "outline"} onClick={() => setOp(o)}>
                      {o === "departure" ? "Departure" : "Arrival"}
                    </Button>
                  ))}
                </div>
              </div>
              <label className="space-y-1 text-sm">
                <span className="font-medium">Time (UTC), empty for now</span>
                <Input type="datetime-local" value={time} onChange={(e) => setTime(e.target.value)} />
              </label>
            </div>
            <div className="flex flex-wrap items-end gap-4 text-sm">
              <label className="space-y-1">
                <span className="font-medium">Max tailwind (kt)</span>
                <Input type="number" min={0} max={30} value={maxTail} onChange={(e) => setMaxTail(e.target.value)} className="w-28" />
              </label>
              <label className="space-y-1">
                <span className="font-medium">Max crosswind (kt)</span>
                <Input type="number" min={0} max={60} value={maxCross} onChange={(e) => setMaxCross(e.target.value)} className="w-28" />
              </label>
              <label className="space-y-1">
                <span className="font-medium">TAF window ± min</span>
                <Input type="number" min={0} max={360} value={tafWindow} onChange={(e) => setTafWindow(e.target.value)} className="w-28" />
              </label>
              <label className="flex h-9 items-center gap-2">
                <input type="checkbox" checked={gusts} onChange={(e) => setGusts(e.target.checked)} />
                Count gusts
              </label>
              <label className="flex h-9 items-center gap-2">
                <input type="checkbox" checked={tempo} onChange={(e) => setTempo(e.target.checked)} />
                Count TEMPO / PROB in limits
              </label>
              <Button type="button" variant="ghost" onClick={() => setShowPaste((s) => !s)}>
                {showPaste ? "Use live data only" : "Paste METAR / TAF / NOTAMs"}
              </Button>
            </div>
            {showPaste && (
              <div className="grid gap-3 sm:grid-cols-3">
                <Paste label="METAR" value={metar} onChange={setMetar} />
                <Paste label="TAF" value={taf} onChange={setTaf} />
                <Paste label="NOTAMs (one per block)" value={notams} onChange={setNotams} />
                <p className="text-muted-foreground text-xs sm:col-span-3">
                  Anything pasted replaces the live source for that item, for example NOTAMs from your briefing pack.
                </p>
              </div>
            )}
            <Button type="submit" disabled={loading}>
              {loading ? "Checking…" : "Select runway"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {error && <p className="text-destructive text-sm">{error}</p>}
      {data && <ResultView data={data} />}
    </div>
  );
}

function Paste({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="space-y-1 text-sm">
      <span className="font-medium">{label}</span>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={5}
        className="border-input w-full rounded-md border bg-transparent p-2 font-mono text-xs"
      />
    </label>
  );
}
