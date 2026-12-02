import { NextResponse } from "next/server";
import { processIncidentResponseReminders } from "@/app/lib/incidentResponseReminders";
import { isIsolatedStaging } from "@/app/lib/stagingCancellationCron";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Brak autoryzacji." }, { status: 401 });
  if (!isIsolatedStaging()) return NextResponse.json({ error: "Wymagane jest odizolowane środowisko STAGING." }, { status: 503 });
  return NextResponse.json(await processIncidentResponseReminders());
}
