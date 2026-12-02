"use server";
import { getSession } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { revalidatePath } from "next/cache";
import { REVIEW_DAY, beginIncidentReview } from "@/app/lib/incidentReviewDeadline";
import { queueIncidentEmail, sendPendingIncidentEmails } from "@/app/lib/incidentNotification";
import { isIsolatedStaging } from "@/app/lib/stagingCancellationCron";

export async function extendIncidentReview(data: FormData) {
  const session = await getSession();
  const id = session?.user?.id;
  const admin = id ? await prisma.user.findUnique({ where: { id }, select: { role: true } }) : null;
  if (!id || admin?.role !== "ADMIN" || !isIsolatedStaging()) throw new Error("Brak dostępu.");
  const incidentId = String(data.get("incidentId") ?? "");
  const note = String(data.get("note") ?? "").trim();
  if (!note || note.length > 2000) throw new Error("Podaj powód przedłużenia.");
  const allowed = (process.env.STAGING_INCIDENT_EMAILS ?? "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
  const bookingId = await prisma.$transaction(async tx => {
    const initial = await tx.incident.findUniqueOrThrow({ where: { id: incidentId } });
    await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${initial.bookingId} FOR UPDATE`;
    const inc = await tx.incident.findUniqueOrThrow({ where: { id: incidentId }, include: { booking: { include: { owner: { select: { email: true } }, renter: { select: { email: true } } } } } });
    if (!inc.reviewStartedAt || !inc.reviewDueAt || inc.reviewExtendedAt || inc.acceptedAt || !["OPEN", "AWAITING_OWNER", "AWAITING_RENTER", "ESCALATED"].includes(inc.status)) throw new Error("Nie można przedłużyć tej sprawy.");
    if (![inc.booking.owner.email, inc.booking.renter.email].every(email => !!email && allowed.includes(email.toLowerCase()))) throw new Error("Wymagane konta QA.");
    const due = new Date(inc.reviewStartedAt.getTime() + 9 * REVIEW_DAY);
    if (due <= new Date()) throw new Error("Upłynął również termin wyjątkowy.");
    const updated = await tx.incident.update({ where: { id: incidentId }, data: { reviewDueAt: due, reviewExtendedAt: new Date(), reviewExtensionReason: note, reviewAssignedToId: id } });
    await tx.incidentEvidence.create({ data: { incidentId, uploaderId: id, text: `Obsługa - przedłużenie terminu do ${due.toISOString()}: ${note}` } });
    await queueIncidentEmail(tx, updated, "review_extension", null, `review-extension:${incidentId}`, `Nowy termin: ${due.toLocaleString("pl-PL", {timeZone:"Europe/Warsaw"})}. Powód: ${note}.`);
    return inc.bookingId;
  });
  await sendPendingIncidentEmails(bookingId);
  revalidatePath("/admin/incidents");
}

export async function recordIncidentReview(data: FormData) {
  const session = await getSession();
  const admin = session?.user?.id ? await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } }) : null;
  if (admin?.role !== "ADMIN") throw new Error("Brak dostępu.");
  const incidentId = String(data.get("incidentId") ?? "");
  const note = String(data.get("note") ?? "").trim();
  if (!note || note.length > 2000) throw new Error("Podaj uzasadnienie od 1 do 2000 znaków.");
  await prisma.$transaction(async tx => {
    const initial = await tx.incident.findUniqueOrThrow({ where: { id: incidentId } });
    await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${initial.bookingId} FOR UPDATE`;
    const inc = await tx.incident.findUniqueOrThrow({ where: { id: incidentId } });
    if (inc.acceptedAt || !["OPEN", "AWAITING_OWNER", "AWAITING_RENTER", "ESCALATED"].includes(inc.status)) throw new Error("Sprawa zakończona.");
    if (!inc.reviewStartedAt && (inc.status === "ESCALATED" || inc.responseDueAt && inc.responseDueAt <= new Date())) await beginIncidentReview(tx, incidentId, inc.status === "ESCALATED" ? new Date() : inc.responseDueAt!);
    await tx.incident.update({ where: { id: incidentId }, data: { reviewAssignedToId: session!.user!.id! } });
    await tx.incidentEvidence.create({ data: { incidentId, uploaderId: session!.user!.id!, text: `Obsługa - przegląd sprawy: ${note}` } });
  });
  revalidatePath("/admin/incidents");
}

export async function restrictIncidentAccount(data: FormData) {
  const session = await getSession();
  const admin = session?.user?.id ? await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } }) : null;
  if (admin?.role !== "ADMIN") throw new Error("Brak dostępu.");
  const incidentId = String(data.get("incidentId"));
  const note = String(data.get("note") ?? "").trim();
  if (!note || note.length > 2000) throw new Error("Podaj uzasadnienie od 1 do 2000 znaków.");
  const operation = String(data.get("operation"));
  if (!["restrict", "restore"].includes(operation)) throw new Error("Nieprawidłowa operacja.");
  await prisma.$transaction(async tx => {
    const inc = await tx.incident.findUniqueOrThrow({ where: { id: incidentId } });
    await tx.user.update({ where: { id: inc.againstUserId }, data: { bookingRestrictedAt: operation === "restrict" ? new Date() : null, bookingRestrictionReason: operation === "restrict" ? note : null } });
    await tx.incidentEvidence.create({ data: { incidentId, uploaderId: session!.user!.id!, text: `Obsługa — ${operation === "restrict" ? "ograniczenie nowych rezerwacji" : "przywrócenie rezerwacji"}: ${note}` } });
  });
  revalidatePath("/admin/incidents");
  revalidatePath("/account");
}
