import { sendPendingIncidentEmails } from "@/app/lib/incidentNotification";
import { Prisma } from "@prisma/client";
import { processRenterCancellation } from "@/app/lib/renterCancellation";
import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { settleRentOnlyBooking } from "@/app/lib/rentOnlySettlement";
import { checkStagingCron } from "@/app/lib/stagingCancellationCron";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) return new NextResponse("Unauthorized", { status: 401 });
  const stagingError = checkStagingCron();
  if (stagingError) return stagingError;
  const bookings = await prisma.booking.findMany({ where: { paymentStatus: "PAID", cancelledAt: null, settlementCompletedAt: null, depositCents: 0, depositStatus: "NONE", OR: [{ deliveryConfirmationStatus: { in: ["CONFIRMED", "AUTO_CONFIRMED"] }, deliveryConfirmedAt: { not: null } }, { incidents: { some: { stage: "DELIVERY", status: "AGREEMENT_REACHED" } } }] }, select: { id: true }, take: 5, orderBy: [{ rentSettlementAttemptedAt: { sort: "asc", nulls: "first" } }, { paidAt: "asc" }, { id: "asc" }] });
  const results = [];
  for (const b of bookings) {
    try {
      await prisma.booking.update({ where: { id: b.id }, data: { rentSettlementAttemptedAt: new Date() } });
      results.push({ id: b.id, completed: await settleRentOnlyBooking(b.id) });
    }
    catch { results.push({ id: b.id, completed: false }); }
  }
  const cancellations = await prisma.booking.findMany({ where: { status: "CANCELLED", renterCancellation: { not: Prisma.DbNull }, OR: [
    { renterCancellation: { path: ["status"], equals: "PENDING" } },
    { renterCancellation: { path: ["notifications", "owner", "sentAt"], equals: Prisma.JsonNull } },
    { renterCancellation: { path: ["notifications", "renter", "sentAt"], equals: Prisma.JsonNull } },
  ] }, select: { id: true }, take: 5, orderBy: { cancelledAt: "asc" } });
  for (const b of cancellations) {
    try { results.push({ id: b.id, completed: ["NONE", "SUCCEEDED"].includes(await processRenterCancellation(b.id) ?? "") }); }
    catch { results.push({ id: b.id, completed: false }); }
  }
  await sendPendingIncidentEmails();
  return NextResponse.json({ results });
}
