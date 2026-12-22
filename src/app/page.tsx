import { RunwayApp } from "@/components/RunwayApp";

export default function Page() {
  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">Runway Selector</h1>
        <p className="text-muted-foreground text-sm">
          Enter an aerodrome. It reads the runways, METAR/TAF and NOTAMs, drops closed or restricted
          runways and those over the wind limits, then prefers the longest runway, into the wind.
        </p>
      </header>
      <RunwayApp />
      <footer className="text-muted-foreground mt-10 text-xs">
        Decision support only. Check the official AIP, charts, NOTAMs and company limits before use.
      </footer>
    </main>
  );
}
