import { NextResponse } from "next/server";
import { buildBriefing } from "@/lib/briefing";
import { BadRequest, toBriefingRequest } from "@/lib/request";

export const dynamic = "force-dynamic";

async function handle(params: Record<string, unknown>) {
  try {
    const briefing = await buildBriefing(toBriefingRequest(params));
    return NextResponse.json(briefing);
  } catch (e) {
    if (e instanceof BadRequest) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error(e);
    return NextResponse.json({ error: "Something went wrong building the briefing" }, { status: 500 });
  }
}

/** GET /api/runway?icao=UBBB&op=arrival&time=2026-12-22T18:00Z&maxTail=10&maxCross=25&gusts=1&tafWindow=60&tempo=1 */
export async function GET(req: Request) {
  return handle(Object.fromEntries(new URL(req.url).searchParams));
}

/** POST the same fields as JSON, plus optional pasted metar / taf / notams text. */
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  return handle(body);
}
