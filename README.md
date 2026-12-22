# Runway Selector

Enter an aerodrome's 4-letter ICAO code. The app reads its runways, the latest METAR and TAF, and
its NOTAMs, then recommends a runway for departure or arrival:

1. Drop runways that are closed (database flag or NOTAM), or restricted by NOTAM for this operation
   at this time (for example "RWY 17/35 NOT AVBL FOR LDG AT NIGHT").
2. Work out head, tail and crosswind on every runway end and drop those over the limits.
3. Of what is left, put runway ends without a tailwind first:
   - first on the expected wind (the METAR, or the TAF wind at ETD/ETA);
   - then on every wind with a direction that counts in the window (METAR, TAF base, FM, BECMG,
     and TEMPO/PROB when they count in the limits). VRB or calm wind gives every runway the same
     worst case, so it can't tell the ends apart: a `TEMPO 02008KT` over a `VRB04KT` base decides.
   Among those, prefer the **longest runway** (landing distance for an arrival), then the least
   tailwind, then the most headwind, then the least crosswind. TEMPO/PROB set to warn only still
   break a final tie. The page lists why the runway was picked.

Next.js (App Router) + React 19 + Tailwind 4, with UI components taken from
[airbrief-front](https://github.com/Shohrat96/airbrief-front). The selection logic in `src/lib/core`
is plain TypeScript with no framework code, so it can move into airbrief or a backend unchanged.

> Decision support only. Always check the official AIP, charts, NOTAMs and company limits.

## Run it

```bash
npm install
npm run dev            # http://localhost:3000
npm test               # unit tests on real data captured 22 Dec 2026
npm run select -- UBBB arrival             # CLI, same logic
npm run select -- UBBB departure 2026-12-23T06:00Z
```

Node 20 or later. No API keys.

### On GitHub Pages (phone)

`.github/workflows/pages.yml` builds a static version on every push to `main` and publishes it at
`https://shohrat96.github.io/rwy-selector/`. There is no server there, so the phone's browser
fetches the runways, METAR, TAF and NOTAMs itself. A source only works if its site allows
cross-origin requests from a browser; the Sources panel says which ones loaded. One-time setup:
repo **Settings → Pages → Build and deployment → Source: GitHub Actions**.

### API

```
GET /api/runway?icao=UBBB&op=arrival&time=2026-12-22T18:00Z&maxTail=10&maxCross=25&gusts=1&tafWindow=60&tempo=1
POST /api/runway   { "icao": "UBBB", "op": "departure", "metar": "...", "taf": "...", "notams": "..." }
```

`time` is the ETD or ETA in UTC (ISO, ending in Z); the page requires it as a UTC date and HHMM Z. In the API it defaults to now. Pasted `metar`, `taf` or `notams` replace that live source, for
example NOTAMs from a company briefing pack. The answer holds the recommendation, every runway end
with its reasons, warnings and notes, and the status of each data source.

## Data sources

All free and unauthenticated. They are the same sources e6bx.com uses on its airport pages
(e6bx itself says it is for training only, so the app goes to the sources directly).

| Data | Source | Notes |
| --- | --- | --- |
| Runways | [OurAirports](https://ourairports.com/data/) `runways.csv` (public domain) | True headings, lengths, displaced thresholds, closed flag. The ~4 MB file is downloaded on every request; only the asked airport's rows are parsed. |
| METAR, TAF | [aviationweather.gov data API](https://aviationweather.gov/data/api/) | `/api/data/metar` and `/api/data/taf`, JSON. The raw text is parsed by the app. |
| NOTAMs | FAA NOTAM Search, `POST https://notams.aim.faa.gov/notamSearch/search` | Carries international NOTAMs too (UBBB, UGTB work). Not an official public API, so it can change without notice. |

Everything is fetched live at request time, with no cache and no bundled data (`cache: "no-store"`).
The only stored data is in `tests/fixtures`, used by the tests alone. Every source can fail on its own;
the app still answers and says what was not checked. The server needs outbound HTTPS to
`davidmegginson.github.io`, `aviationweather.gov` and `notams.aim.faa.gov`.

## Rules and limits

| Setting | Default | Why |
| --- | --- | --- |
| Max tailwind | 10 kt | Usual certified limit for transport jets. |
| Max crosswind | 25 kt | Conservative for a dry runway across common airliners. Set your type and company limit, lower for wet or contaminated runways. |
| Gusts | counted | Components use the gust speed when there is one. |
| TAF window | ±60 min | Groups overlapping this window around ETD/ETA are checked. 0 means the exact time only. |
| TEMPO / PROB | counted | They reject a runway like the prevailing wind does. Can be set to warn only. |

- **Which wind**: every wind the weather gives in a window around the time asked (ETD for a
  departure, ETA for an arrival), ±60 minutes by default:
  - the METAR, if it was observed within 90 minutes of that time;
  - every TAF group that overlaps the window: the base forecast, FM groups (each lasts until the
    next FM), BECMG (OM-A rule, judged per runway end: a deterioration, meaning a stronger wind or
    gust or a bigger tailwind or crosswind on that end, counts from the start of the change; an
    improvement counts from the end of the change, and the old wind holds until then; a change
    that is better in one way and worse in another counts both winds during the change; with a
    VRB or calm wind on either side the direction is unknown, so wind strength alone decides), TEMPO and PROB30/PROB40 alone (OM-A rule, judged
    per runway end against the prevailing wind at that time in the same way: a deterioration, or a
    change that is better in one way and worse in another, counts; an improvement is left out). A group covers its start time but not its
    end time, so `TEMPO 2212/2214` is over at 14:00Z.
  The page shows the full METAR and TAF, and a table with every TAF group: when it is in force
  (Z), whether it was used, and why (overlaps the window, ended before it, starts after it,
  replaced by a BECMG change, or gives no wind).
  Each runway is checked against the worst of these, along and across the runway separately, and
  the table shows which METAR or TAF group gave that worst case. TEMPO and PROB groups count
  against the limits by default; untick "Count TEMPO / PROB in limits" to make them warnings only.
- **PROB30/40 TEMPO** groups are left out in all cases (OM-A). PROB30/40 alone counts like a TEMPO.
- **Ceiling and visibility**: the page shows the lowest ceiling (lowest BKN, OVC or VV) and
  visibility in the window, from the METAR if used, the prevailing TAF and any TEMPO/PROB that
  makes them worse. A group that gives no ceiling or visibility (a TEMPO, BECMG or FM with no
  cloud group) keeps the one in force before it, and the table says where it was carried from.
  They are shown for checking against minima; the runway pick uses wind and NOTAMs only.
- **Weather brief**: a short list for the window. For wind, visibility and ceiling the applicable
  value is the worst one that applies (a TEMPO/PROB that makes it worse gives it), followed by the
  prevailing value at ETD/ETA when that is different. Then significant weather, CB/TCU and wind
  shear. It uses the same rules: BECMG worse from its start and better from its
  end, TEMPO/PROB only when worse, PROB TEMPO left out, a group that gives no value keeps the one
  before (an FM with no weather means none), METAR only within 90 minutes.
- **VRB wind** is taken as coming from anywhere: its full speed is both tailwind and crosswind.
  `dddVddd` arcs are checked in 5° steps.
- **Night** is ICAO night: sun more than 6° below the horizon (between evening and morning civil
  twilight), at the runway's position.
- **NOTAMs**: only those in force at the time asked (B/C items) count. The Q-code subject decides
  what a NOTAM is about (`MR` runway, `MX` taxiway, `FA` aerodrome), and a runway is only closed or
  restricted when the E) item starts with the runway, so "TWY Y BTN TWY FB AND RWY 13L/31R CLSD"
  stays a taxiway closure. Lighting and ILS outages, trigger NOTAMs and other mentions of a runway
  are shown as notes. "RWY 16 CLSD" closes the physical runway 16/34. A D) schedule is not decoded
  yet: such a NOTAM is treated as in force all the time and flagged.
- **Length** is the physical length. A displaced threshold is shown (rough LDA) but does not change
  the ranking. NOTAMs that change declared distances are flagged, not applied.
- With only calm or VRB wind both directions of the longest runway tie; the lower designator is listed first.

## Not in this version

- Noise abatement, preferential runways and curfews (the next step: per-aerodrome rules from the
  AIP, applied before NOTAMs and weather).
- Departure and destination with ETD/ETA in one go (call the API twice for now).
- Runway condition (wet, contaminated, SNOWTAM) and aircraft performance.
- Decoding of D) schedules and of reduced declared distances.

## Layout

```
src/lib/core/      pure logic: wind, METAR/TAF and NOTAM parsing, selection
src/lib/sources/   OurAirports, aviationweather.gov, FAA NOTAM Search
src/lib/briefing.ts  fetch everything in parallel and run the selection
src/app/           page and /api/runway route
scripts/select.ts  CLI
tests/             vitest, with real METAR/TAF/NOTAMs for UBBB, KJFK and UGTB
```
