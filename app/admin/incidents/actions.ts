"use server";
import { getSession } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { revalidatePath } from "next/cache";
import { REVIEW_DAY, beginIncidentReview } from "@/app/lib/incidentReviewDeadline";
import { queueIncidentEmail, sendPendingIncidentEmails } from "@/app/lib/incidentNotification";
import { isIsolatedStaging } from "@/app/lib/stagingCancellationCron";
import { administrativeRentalAmounts, reviewDeadlineState } from "@/app/lib/administrativeIncidentPolicy";
import { trySettleRentOnlyBooking } from "@/app/lib/rentOnlySettlement";

export async function resolveIncidentAdministratively(data: FormData) {
  if (!isIsolatedStaging()) throw new Error("Wymagane środowisko STAGING.");
  const id = (await getSession())?.user?.id;
  if (!id) throw new Error("Brak dostępu.");
  const incidentId = String(data.get("incidentId") ?? "");
  const decision = String(data.get("decision") ?? "");
  const note = String(data.get("note") ?? "").trim();
  if (!note || note.length > 2000) throw new Error("Podaj uzasadnienie od 1 do 2000 znaków.");
  const allowed = (process.env.STAGING_INCIDENT_EMAILS ?? "").split(",").map(email => email.trim().toLowerCase());
  const { bookingId, settle } = await prisma.$transaction(async tx => {
    const admin = await tx.user.findUnique({ where: { id }, select: { role: true } });
    if (admin?.role !== "ADMIN") throw new Error("Brak dostępu.");
    const initial = await tx.incident.findUniqueOrThrow({ where: { id: incidentId }, select: { bookingId: true } });
    await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${initial.bookingId} FOR UPDATE`;
    const inc = await tx.incident.findUniqueOrThrow({ where: { id: incidentId }, include: { booking: { include: {
      owner: { select: { email: true } }, renter: { select: { email: true } },
    } } } });
    const b = inc.booking;
    if (!["OPEN", "AWAITING_OWNER", "AWAITING_RENTER", "ESCALATED"].includes(inc.status) || inc.acceptedAt || inc.administrativeDecision) throw new Error("Sprawa zakończona.");
    if (![b.owner.email, b.renter.email].every(email => !!email && allowed.includes(email.toLowerCase()))) throw new Error("Wymagane konta QA.");
    const now = new Date();
    const deadlineState = reviewDeadlineState(inc, now);
    if (decision === "REQUEST_INFORMATION") {
      const evidence = await tx.incidentEvidence.create({ data: { incidentId, uploaderId: id, text: `Obsługa prosi o dodatkowe informacje: ${note}` } });
      await queueIncidentEmail(tx, inc, "admin_information", null, `admin-information:${evidence.id}`, note);
      return { bookingId: b.id, settle: false };
    }

    const settle = inc.stage === "DELIVERY";
    let amounts = null;
    if (settle) {
      if (id === b.ownerId || id === b.renterId) throw new Error("Administrator jest stroną rezerwacji.");
      if (b.cancelledAt || b.status === "CANCELLED" || b.paymentStatus !== "PAID" || !b.paymentRef ||
        b.settlementCompletedAt || b.rentSettlement || b.ownerTransferId || b.depositCents !== 0 ||
        b.depositStatus !== "NONE" || b.depositClaim !== null || b.settlementDecision || b.settlementLegacyReview ||
        await tx.settlementOperation.findFirst({ where: { bookingId: b.id, kind: { in: ["rent", "refund", "compensation"] } } })) {
        throw new Error("Rezerwacja wymaga osobnej weryfikacji rozliczenia.");
      }
      const receipt = !!inc.reportedDeliveryDate || !!b.deliveryConfirmedAt && b.deliveryConfirmedBy === "RENTER";
      amounts = administrativeRentalAmounts(decision, String(data.get("refundCents") ?? ""), b, receipt);
    } else if (decision !== "CLOSE_RETURN") {
      throw new Error("Zwrot przedmiotu można zamknąć bez zmiany rozliczenia najmu.");
    }

    const summary = settle
      ? `Decyzja obsługi. Zwrot najmu: ${amounts!.refund} gr, wypłata właściciela: ${amounts!.payout} gr, prowizja: ${amounts!.fee} gr. ${note}`
      : `Obsługa zamknęła zgłoszenie dotyczące zwrotu przedmiotu. Rozliczenie najmu pozostaje bez zmian. ${note}`;
    const updated = await tx.incident.update({ where: { id: incidentId }, data: {
      administrativeDecision: { decision, administratorId: id, decidedAt: now.toISOString(), note, deadlineState, deadline: inc.reviewDueAt!.toISOString(), amounts },
      status: settle ? "AGREEMENT_REACHED" : "RESOLVED",
      resolvedAt: settle ? null : now,
      responseDueAt: null, reviewAssignedToId: id, proposedById: null, proposedAt: null,
      refundCents: amounts?.refund ?? null, resolution: summary,
    } });
    await tx.incidentEvidence.create({ data: { incidentId, uploaderId: id, text: summary } });
    if (!settle && b.returnIssue && typeof b.returnIssue === "object" && !Array.isArray(b.returnIssue)) {
      await tx.booking.update({ where: { id: b.id }, data: { returnIssue: { ...b.returnIssue, resolvedAt: now.toISOString(), resolvedById: id } } });
    }
    await queueIncidentEmail(tx, updated, "admin_decision", null, `admin-decision:${incidentId}`, summary);
    return { bookingId: b.id, settle };
  });
  if (settle) await trySettleRentOnlyBooking(bookingId);
  await sendPendingIncidentEmails(bookingId);
  revalidatePath("/admin/incidents");
  revalidatePath(`/account/incidents/${bookingId}`);
}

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
