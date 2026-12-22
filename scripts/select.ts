/**
 * CLI: npm run select -- UBBB [arrival|departure] [ISO time] [TAF window ± minutes]
 * Uses the same data sources and logic as the web app.
 */
import { buildBriefing } from "../src/lib/briefing";
import { toBriefingRequest } from "../src/lib/request";
import { fmtUtc } from "../src/lib/core/time";

const [icao, op = "departure", time, tafWindow] = process.argv.slice(2);
if (!icao) {
  console.error("Usage: npm run select -- <ICAO> [arrival|departure] [ISO time]");
  process.exit(1);
}

const b = await buildBriefing(toBriefingRequest({ icao, op, time, tafWindow }));
const s = b.selection;
console.log(`\n${s.icao} ${s.operation} at ${fmtUtc(s.at)}${s.isNight ? " (night)" : ""}`);
for (const src of b.sources) console.log(`  ${src.ok ? "✓" : "✗"} ${src.name}: ${src.detail}`);
if (s.windUsed) console.log(`  Wind: ${s.windUsed.description}`);
console.log(`  Weather checked ${fmtUtc(s.window.from)} to ${fmtUtc(s.window.to)}:`);
for (const w of s.windScenarios) console.log(`    ${w.kind === "temporary" ? "temp" : "main"}  ${w.label}: ${w.text}`);
console.log(`\nRecommended: ${s.recommended ? `RWY ${s.recommended.end.ident} (${s.recommended.end.lengthFt} ft)` : "none"}`);
for (const r of s.ranked) {
  const c = r.components;
  const wind = c ? ` head ${c.headwindKt} / cross ${c.crosswindKt} kt (worst from ${r.windDrivers?.tail} / ${r.windDrivers?.cross})` : "";
  console.log(`  ${r.usable ? "OK " : "NO "} ${r.end.ident.padEnd(4)} ${String(r.end.lengthFt).padStart(6)} ft${wind}`);
  for (const x of r.reasons) console.log(`        ✗ ${x}`);
  for (const x of r.warnings) console.log(`        ! ${x}`);
}
for (const w of s.warnings) console.log(`\n! ${w}`);
