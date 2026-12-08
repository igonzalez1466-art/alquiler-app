import { NextResponse } from "next/server";
import { processIncidentResponseReminders } from "@/app/lib/incidentResponseReminders";
import { isIsolatedStaging } from "@/app/lib/stagingCancellationCron";
import { pilotReminderFilter } from "@/app/lib/pilotReminderAccess";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Brak autoryzacji." }, { status: 401 });
  if (!isIsolatedStaging() && !pilotReminderFilter("INCIDENT")) {
    return NextResponse.json({ error: "Przypomnienia są niedostępne w tym środowisku." }, { status: 503 });
  }
  return NextResponse.json(await processIncidentResponseReminders());
}
