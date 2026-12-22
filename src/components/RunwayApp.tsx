"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ResultView, type BriefingJson } from "./ResultView";

export function RunwayApp() {
  const [icao, setIcao] = useState("UBBB");
  const [op, setOp] = useState<"departure" | "arrival">("departure");
  // ETD/ETA, entered in Zulu: a UTC date and HHMM.
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [hhmm, setHhmm] = useState("");
  const [nowZ, setNowZ] = useState<string>();
  useEffect(() => {
    const tick = () => setNowZ(new Date().toISOString().slice(11, 16).replace(":", "") + "Z");
    tick();
    const id = setInterval(tick, 15_000);
    return () => clearInterval(id);
  }, []);
  const [maxTail, setMaxTail] = useState("10");
  const [maxCross, setMaxCross] = useState("25");
  const [gusts, setGusts] = useState(true);
  const [tafWindow, setTafWindow] = useState("60");
  const [tempo, setTempo] = useState(true);
  const [showPaste, setShowPaste] = useState(false);
  // Operator minima, kept on this device per aerodrome.
  const [minima, setMinima] = useState("");
  useEffect(() => {
    if (/^[A-Z0-9]{4}$/.test(icao)) setMinima(localStorage.getItem(`rwy-minima:${icao}`) ?? "");
  }, [icao]);
  const [metar, setMetar] = useState("");
  const [taf, setTaf] = useState("");
  const [notams, setNotams] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [data, setData] = useState<BriefingJson>();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!/^([01]\d|2[0-3])[0-5]\d$/.test(hhmm)) {
      setError(`Enter the ${op === "departure" ? "ETD" : "ETA"} as four digits in Zulu, e.g. 0630`);
      return;
    }
    setLoading(true);
    setError(undefined);
    if (/^[A-Z0-9]{4}$/.test(icao)) {
      if (minima.trim()) localStorage.setItem(`rwy-minima:${icao}`, minima);
      else localStorage.removeItem(`rwy-minima:${icao}`);
    }
    try {
      const params = {
        icao,
        op,
        time: `${date}T${hhmm.slice(0, 2)}:${hhmm.slice(2)}:00Z`,
        maxTail,
        maxCross,
        gusts,
        tafWindow,
        tempo,
        minima: minima.trim() || undefined,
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
            <div className="grid gap-4 sm:grid-cols-[8rem_auto_1fr] items-start">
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
              <div className="space-y-1 text-sm">
                <span className="font-medium">{op === "departure" ? "ETD" : "ETA"} (Zulu)</span>
                <div className="flex items-center gap-2">
                  <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" required aria-label="Date (UTC)" />
                  <Input
                    value={hhmm}
                    onChange={(e) => setHhmm(e.target.value.replace(/\D/g, "").slice(0, 4))}
                    inputMode="numeric"
                    placeholder="HHMM"
                    className="w-20 font-mono"
                    required
                    aria-label="Time HHMM Zulu"
                  />
                  <span className="font-mono">Z</span>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      const n = new Date().toISOString();
                      setDate(n.slice(0, 10));
                      setHhmm(n.slice(11, 16).replace(":", ""));
                    }}
                  >
                    Now
                  </Button>
                </div>
                <span className="text-muted-foreground text-xs">Date and time in UTC. Now: {nowZ ?? "…"}</span>
              </div>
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
            <label className="block space-y-1 text-sm">
              <span className="font-medium">Minima for {icao || "this aerodrome"} (optional)</span>
              <textarea
                value={minima}
                onChange={(e) => setMinima(e.target.value)}
                rows={3}
                placeholder={"32R ARR 200 550\n14L ARR 400 1500\nALL DEP 0 400"}
                className="border-input w-full rounded-md border bg-transparent p-2 font-mono text-xs"
              />
              <span className="text-muted-foreground block text-xs">
                One per line: runway (or ALL), ARR / DEP / ALL, ceiling in ft (0 for none), visibility in m. Runways below
                their minima drop out. Saved on this device for this aerodrome.
              </span>
            </label>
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
