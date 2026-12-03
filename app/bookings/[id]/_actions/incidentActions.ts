"use server";

import { validateReceiptDate, validateLateDeliveryDate } from "@/app/lib/lateDelivery";
import { rentalCalendarDate, formatCalendarDate, warsawCalendarDate } from "@/app/lib/rentalCalendarDate";
import { formatIncidentMoney } from "@/app/lib/incidentFormatting";
import { getServerSession } from "next-auth";
import { revalidatePath } from "next/cache";
import { authConfig } from "@/auth.config";
import { prisma } from "@/app/lib/prisma";
import { canReportMissingDelivery, canRequestMissingDeliveryCancellation, canRecordReturnReceiptInIncident, missingDelivery, deliveryDispatchRecorded, reasonsForStage, validateIncidentReason, incidentRequiresPhotos, incidentAllowsPhotos, REQUIRED_INCIDENT_PHOTOS_MESSAGE, canActOnIncident, INCIDENT_WAIT_MESSAGE, INCIDENT_PHOTOS_LOCKED_MESSAGE } from "@/app/lib/incidentPolicy";
import { prepareBookingEvidencePhotoFiles } from "@/app/lib/bookingEvidencePhotoFiles";
import { queueIncidentEmail, sendPendingIncidentEmails } from "@/app/lib/incidentNotification";
import { trySettleRentOnlyBooking } from "@/app/lib/rentOnlySettlement";
import { carrierIncidentAvailable, readCarrierClaimNumber } from "@/app/lib/carrierIncident";
import { canRecordArrivalAfterCancellation } from "@/app/lib/cancelledIncidentReturn";

async function user() {
  const id = (await getServerSession(authConfig))?.user?.id;
  if (!id) throw new Error("Brak dostępu.");
  return id;
}
function refresh(id: string) {
  for (const p of [`/bookings/${id}`, "/bookings", `/account/incidents/${id}`, "/account/incidents", "/account"]) revalidatePath(p);
}
function description(data: FormData, field: string) {
  const text = String(data.get(field) ?? "").trim();
  if (!text || text.length > 2000) throw new Error("Podaj opis od 1 do 2000 znaków.");
  return text;
}
export async function openIncidentAction(data: FormData) {
  const userId = await user();
  const bookingId = String(data.get("bookingId") ?? "");
  const stage = String(data.get("stage"));
  if (!(stage in reasonsForStage) || (stage !== "DELIVERY" && stage !== "RETURN")) throw new Error("Nieprawidłowy etap.");
  const reason = validateIncidentReason(stage, String(data.get("reason")));
  const text = description(data, "description");
  const files = data.getAll("photos").filter((v): v is File => v instanceof File && v.size > 0);
  if (files.length && !incidentAllowsPhotos(stage, reason)) throw new Error("Do zgłoszenia braku wysyłki lub odbioru nie dodajemy zdjęć przedmiotu.");
  if (files.length > 3) throw new Error("Maksymalnie 3 zdjęcia.");
  if (incidentRequiresPhotos(stage, reason) && files.length === 0) throw new Error(REQUIRED_INCIDENT_PHOTOS_MESSAGE);
  const photos = await prepareBookingEvidencePhotoFiles(files);
  if (incidentRequiresPhotos(stage, reason) && photos.length === 0) throw new Error(REQUIRED_INCIDENT_PHOTOS_MESSAGE);
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`;
    const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
    if (b.paymentStatus !== "PAID" || b.status === "CANCELLED" || b.cancelledAt ||
      userId !== (stage === "DELIVERY" ? b.renterId : b.ownerId)) throw new Error("Nie można otworzyć tego zgłoszenia.");
    // Receipt is the irreversible financial boundary. No return incident can reduce earned rent.
    if (stage === "DELIVERY" && (b.deliveryConfirmedAt || ["CONFIRMED", "AUTO_CONFIRMED"].includes(b.deliveryConfirmationStatus) || b.rentSettlement || b.ownerTransferId)) {
      throw new Error("Odbiór został już potwierdzony. Najem nie jest już gwarancją.");
    }
    if (stage === "RETURN" && !["CONFIRMED", "AUTO_CONFIRMED"].includes(b.deliveryConfirmationStatus)) throw new Error("Najpierw potwierdź dostawę.");
    if (await tx.incident.findUnique({ where: { bookingId_stage: { bookingId, stage } }, select: { id: true } })) {
      throw new Error("Zgłoszenie dla tego etapu już istnieje. Otwórz je, aby dodać informacje.");
    }
    if (stage === "DELIVERY" && ["NOT_SHIPPED", "NOT_RECEIVED"].includes(reason) && !canReportMissingDelivery(b.startDate)) throw new Error("Brak wysyłki lub odbioru możesz zgłosić od dnia przed rozpoczęciem najmu (czas polski).");
    if (reason === "NOT_SHIPPED" && deliveryDispatchRecorded(b)) throw new Error("Przedmiot oznaczono jako wysłany / przekazany. Wybierz: Nie otrzymałem przedmiotu.");
    if (reason === "NOT_RECEIVED" && !deliveryDispatchRecorded(b)) throw new Error("Nie zapisano wysyłki / przekazania. Wybierz: Przedmiot nie został wysłany / przekazany.");
    if ((reason === "NOT_RETURNED" || reason === "LATE_RETURN") && new Date() < b.endDate) throw new Error("Termin zwrotu jeszcze nie upłynął.");
    const lateDelivery = stage === "DELIVERY" && reason === "LATE_DELIVERY"
      ? validateLateDeliveryDate(String(data.get("reportedDeliveryDate") ?? ""), b.startDate, b.endDate, b.rentAmountCents ?? b.amountCents ?? 0) : null;
    const lateDeliveryDetail = lateDelivery ? `Data odbioru podana przez najemcę: ${formatCalendarDate(String(data.get("reportedDeliveryDate")))}. Opóźnienie: ${lateDelivery.delayDays} ${lateDelivery.delayDays === 1 ? "dzień" : "dni"}. Sugerowany zwrot najmu: ${formatIncidentMoney(lateDelivery.refundCents)} (${lateDelivery.delayDays} / ${lateDelivery.totalDays} dni, maksymalnie 100%). Kwota wymaga zgody obu stron.` : "";
    const carrierRelated = data.get("carrierRelated") === "on";
    const carrierClaimNumber = readCarrierClaimNumber(data);
    if ((carrierRelated && !carrierIncidentAvailable(b, stage)) || (carrierClaimNumber && !carrierRelated)) {
      throw new Error("Dane reklamacji są dostępne tylko dla zgłoszeń dotyczących przewoźnika.");
    }
    const incident = await tx.incident.create({ data: {
      bookingId, stage, reason, description: text, openedById: userId,
      carrierRelated, carrierClaimNumber,
      reportedDeliveryDate: lateDelivery?.date ?? null,
      againstUserId: stage === "DELIVERY" ? b.ownerId : b.renterId,
      status: stage === "DELIVERY" ? "AWAITING_OWNER" : "AWAITING_RENTER",
    } });
    if (lateDeliveryDetail) await tx.incidentEvidence.create({ data: { incidentId: incident.id, uploaderId: userId, text: lateDeliveryDetail } });
    const now = new Date();
    const issue = { reason: reason === "DAMAGED_ON_ARRIVAL" || reason === "DAMAGED_ON_RETURN" ? "DAMAGED" : reason === "NOT_AS_DESCRIBED" ? "WRONG_ITEM" : reason === "RETURN_NOT_RECEIVED" || reason === "NOT_RETURNED" || reason === "NOT_SHIPPED" ? "NOT_RECEIVED" : reason,
      description: text, reportedById: userId, reportedAt: now.toISOString(), resolvedById: null, resolvedAt: null };
    await tx.booking.update({ where: { id: bookingId }, data: stage === "DELIVERY" ?
      { deliveryConfirmationStatus: "DISPUTED", deliveryConfirmBy: null, deliveryIssue: issue } :
      { returnConfirmationStatus: "DISPUTED", returnConfirmBy: null, returnIssue: issue } });
    const tracking = stage === "DELIVERY" ? b.trackingNumber : b.returnTrackingNumber;
    if (tracking) await tx.incidentEvidence.create({ data: { incidentId: incident.id, uploaderId: userId, text: `Numer przesyłki przy zgłoszeniu: ${tracking}` } });
    const existing = await tx.bookingEvidencePhoto.findMany({ where: { bookingId, stage, uploaderId: userId }, select: { slot: true } });
    if (photos.length && existing.length) throw new Error(INCIDENT_PHOTOS_LOCKED_MESSAGE);
    const slots = [1, 2, 3].filter(slot => !existing.some(p => p.slot === slot));
    if (slots.length < photos.length) throw new Error("Limit zdjęć dla tego etapu został wykorzystany.");
    if (photos.length) await tx.bookingEvidencePhoto.createMany({ data: photos.map((p, i) => ({ ...p, bookingId, stage, uploaderId: userId, slot: slots[i] })) });
    await queueIncidentEmail(tx, incident, "opened", userId, `opened:${incident.id}`, `${text}${lateDeliveryDetail ? " · " + lateDeliveryDetail : ""}${photos.length ? ` · Dodano ${photos.length} zdjęcia.` : ""}`);
  });
  await sendPendingIncidentEmails(bookingId);
  refresh(bookingId);
}
export async function incidentAction(data: FormData) {
  const userId = await user();
  const bookingId = String(data.get("bookingId") ?? "");
  const incidentId = String(data.get("incidentId") ?? "");
  const operation = String(data.get("operation"));
  const skipSettlement = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`;
    const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
    const inc = await tx.incident.findUniqueOrThrow({ where: { id: incidentId } });
    if (inc.bookingId !== bookingId || ![b.ownerId, b.renterId].includes(userId)) throw new Error("Brak dostępu.");
    if (operation === "carrier_claim_number") {
      if (!inc.carrierRelated || !carrierIncidentAvailable(b, inc.stage)) throw new Error("Dane reklamacji są niedostępne.");
      const carrierClaimNumber = readCarrierClaimNumber(data);
      if (!carrierClaimNumber) throw new Error("Podaj numer reklamacji.");
      if (inc.carrierClaimNumber !== carrierClaimNumber) {
        await tx.incident.update({ where: { id: incidentId }, data: { carrierClaimNumber } });
      }
      return true;
    }
    if (operation === "record_arrival_after_cancellation") {
      if (userId !== b.renterId || !canRecordArrivalAfterCancellation(b, inc) || !b.settlementCompletedAt) {
        throw new Error("Nie można zapisać odbioru po anulowaniu tej rezerwacji.");
      }
      const value = String(data.get("reportedDeliveryDate") ?? "");
      const date = validateReceiptDate(value);
      if (value < warsawCalendarDate(b.settlementCompletedAt)) throw new Error("Podaj datę odbioru od dnia anulowania rezerwacji.");
      await tx.incident.update({ where: { id: incidentId }, data: { reportedDeliveryDate: date } });
      await tx.incidentEvidence.create({ data: { incidentId, uploaderId: userId,
        text: `Najemca odnotował odbiór po anulowaniu: ${formatCalendarDate(value)}. Rozliczenie pozostaje bez zmian.` } });
      return true;
    }
    if (operation === "record_return_receipt") {
      if (userId !== b.ownerId || !canRecordReturnReceiptInIncident(b, inc)) {
        throw new Error("Nie można zapisać odbioru zwrotu w tym zgłoszeniu.");
      }
      await tx.booking.update({ where: { id: bookingId }, data: { returnDeliveredAt: new Date() } });
      await tx.incidentEvidence.create({ data: { incidentId, uploaderId: userId,
        text: "Właściciel odnotował odbiór przedmiotu. Zgłoszenie pozostaje otwarte, a rozliczenie bez zmian." } });
      return true;
    }
    if (operation === "retry" && inc.stage === "DELIVERY" && inc.status === "RESOLVED" && (inc.acceptedAt || inc.administrativeDecision) && b.settlementCompletedAt) return true;
    const missing = missingDelivery(inc);
    const unresolved = !inc.acceptedAt && !["RESOLVED", "AGREEMENT_REACHED"].includes(inc.status);
    const missingRenterAction = missing && unresolved && (operation === "escalate" || userId === b.renterId && ["record_delivery", "request_cancel"].includes(operation));
    if (operation !== "retry" && !(operation === "evidence" && inc.reviewStartedAt && unresolved) && !missingRenterAction && !canActOnIncident(inc, userId === b.ownerId)) throw new Error(INCIDENT_WAIT_MESSAGE);
    if (missing && ["record_delivery", "wait_delivery", "request_cancel", "escalate"].includes(operation) &&
      (!unresolved || b.paymentStatus !== "PAID" || b.status === "CANCELLED" || b.cancelledAt || b.deliveryConfirmedAt ||
       ["CONFIRMED", "AUTO_CONFIRMED"].includes(b.deliveryConfirmationStatus) || b.rentSettlement || b.ownerTransferId || b.settlementCompletedAt)) throw new Error("Nie można zmienić rozliczenia tej dostawy.");
    if (operation === "record_delivery") {
      if (!missing || !unresolved || userId !== b.renterId) throw new Error("Tylko najemca może zapisać otrzymanie przedmiotu.");
      const value = String(data.get("reportedDeliveryDate") ?? "");
      const date = validateReceiptDate(value);
      const late = value > rentalCalendarDate(b.startDate) ? validateLateDeliveryDate(value, b.startDate, b.endDate, b.rentAmountCents ?? b.amountCents ?? 0) : null;
      const text = `Najemca otrzymał przedmiot: ${formatCalendarDate(value)}.${late ? ` Opóźnienie: ${late.delayDays} dni. Sugerowany zwrot: ${formatIncidentMoney(late.refundCents)}.` : ""} Odbiór wymaga uzgodnienia rozwiązania; wypłata pozostaje wstrzymana.`;
      const updated = await tx.incident.update({ where: { id: incidentId }, data: { reportedDeliveryDate: date, ...(late ? { reason: "LATE_DELIVERY" } : {}), status: "AWAITING_OWNER", refundCents: null, resolution: null, proposedById: null, proposedAt: null } });
      await tx.booking.update({ where: { id: bookingId }, data: { deliveryConfirmationStatus: "DISPUTED", deliveryConfirmBy: null, deliveredAt: date } });
      const evidence = await tx.incidentEvidence.create({ data: { incidentId, uploaderId: userId, text } });
      await queueIncidentEmail(tx, updated, "evidence", userId, `received:${evidence.id}`, text);
      return;
    }
    if (operation === "wait_delivery") {
      if (!missing || !unresolved || userId !== b.ownerId) throw new Error("Nie można oczekiwać na tę dostawę.");
      const text = "Oczekujemy na dostawę. Komentarz właściciela: " + description(data, "comment") + " Wypłata pozostaje wstrzymana; nie uzgodniono rozliczenia.";
      const updated = await tx.incident.update({ where: { id: incidentId }, data: { status: "AWAITING_RENTER", refundCents: null, resolution: null, proposedById: null, proposedAt: null } });
      const evidence = await tx.incidentEvidence.create({ data: { incidentId, uploaderId: userId, text } });
      await queueIncidentEmail(tx, updated, "evidence", userId, `waiting:${evidence.id}`, text);
      return;
    }
    if (operation === "evidence") {
      if (inc.status === "RESOLVED") throw new Error("Sprawa zakończona.");
      const evidence = await tx.incidentEvidence.create({ data: { incidentId, uploaderId: userId, text: description(data, "evidence") } });
      await queueIncidentEmail(tx, inc, "evidence", userId, `evidence:${evidence.id}`, evidence.text);
      return;
    }
    if (operation === "propose") {
      if (userId !== (inc.stage === "DELIVERY" ? b.ownerId : inc.againstUserId) ||
        !["OPEN", "AWAITING_OWNER", "AWAITING_RENTER", "ESCALATED"].includes(inc.status) || inc.acceptedAt || b.rentSettlement && inc.stage === "DELIVERY") throw new Error("Nie można zmienić tej propozycji.");
      const raw = String(data.get("refundCents") ?? "0");
      const refundCents = Number(raw);
      if (!/^\d+$/.test(raw) || !Number.isSafeInteger(refundCents) || refundCents < 0 ||
        refundCents > (b.rentAmountCents ?? b.amountCents ?? 0) || inc.stage === "RETURN" && refundCents !== 0) throw new Error("Nieprawidłowa kwota zwrotu.");
      if (missing && refundCents < (b.rentAmountCents ?? b.amountCents ?? 0)) throw new Error("Przedmiot nie został odebrany. Można uzgodnić pełny zwrot albo poczekać na dostawę.");
      if (inc.stage === "DELIVERY" && (b.depositCents ?? 0) > 0) throw new Error("Historyczna płatność z kaucją wymaga osobnego rozliczenia.");
      const evidence = await tx.incidentEvidence.create({ data: { incidentId, uploaderId: userId, text: `Propozycja: ${description(data, "resolution")} · Zwrot najmu: ${formatIncidentMoney(refundCents)}` } });
      const updated = await tx.incident.update({ where: { id: incidentId }, data: { refundCents, resolution: description(data, "resolution"), proposedById: userId, proposedAt: new Date(), status: inc.stage === "DELIVERY" ? "AWAITING_RENTER" : "AWAITING_OWNER" } });
      await queueIncidentEmail(tx, updated, "proposed", userId, `proposed:${evidence.id}`, updated.resolution ?? "");
      return;
    }
    if (operation === "request_cancel") {
      if (missing && !canRequestMissingDeliveryCancellation(b.startDate)) throw new Error("O anulowanie i zwrot z powodu braku dostawy możesz poprosić od dnia po rozpoczęciu najmu (czas polski).");
      if (userId !== b.renterId || inc.stage !== "DELIVERY" || !["NOT_AS_DESCRIBED", "NOT_SHIPPED", "NOT_RECEIVED"].includes(inc.reason) || inc.acceptedAt || inc.proposedById === userId ||
        b.paymentStatus !== "PAID" || b.status === "CANCELLED" || b.cancelledAt ||
        b.deliveryConfirmedAt || ["CONFIRMED", "AUTO_CONFIRMED"].includes(b.deliveryConfirmationStatus) ||
        b.rentSettlement || b.ownerTransferId || b.settlementCompletedAt || (b.depositCents ?? 0) > 0) {
        throw new Error("Nie można poprosić o anulowanie w tym zgłoszeniu.");
      }
      const refundCents = b.rentAmountCents ?? 0;
      if (!Number.isSafeInteger(refundCents) || refundCents <= 0) throw new Error("Nieprawidłowa kwota najmu.");
      const resolution = "Prośba o anulowanie rezerwacji i zwrot 100% najmu. Komentarz: " + description(data, "comment");
      const evidence = await tx.incidentEvidence.create({ data: { incidentId, uploaderId: userId, text: "Propozycja: " + resolution } });
      const updated = await tx.incident.update({ where: { id: incidentId }, data: { refundCents, resolution, proposedById: userId, proposedAt: new Date(), status: "AWAITING_OWNER" } });
      await queueIncidentEmail(tx, updated, "cancellation_requested", userId, "cancel-request:" + evidence.id, resolution);
      return;
    }
    if (operation === "accept" || operation === "reject") {
      if (!inc.proposedById || inc.proposedById === userId || !["AWAITING_OWNER", "AWAITING_RENTER"].includes(inc.status) || inc.acceptedAt) throw new Error("Brak propozycji do zaakceptowania.");
      if (operation === "accept" && missing && (inc.refundCents ?? 0) < (b.rentAmountCents ?? 0)) throw new Error("Najpierw zapisz rzeczywistą datę odbioru. Wypłata pozostaje wstrzymana.");
      if (operation === "accept" && inc.stage === "DELIVERY" && (inc.refundCents ?? 0) < (b.rentAmountCents ?? 0) && data.get("receivedAndAccepted") !== "yes") throw new Error("Potwierdź odbiór i akceptację dalszego najmu.");
      const comment = operation === "reject" ? description(data, "comment") : "";
      const updated = await tx.incident.update({ where: { id: incidentId }, data: operation === "reject" ?
        { status: "ESCALATED" } : { status: inc.stage === "DELIVERY" ? "AGREEMENT_REACHED" : "RESOLVED", acceptedAt: new Date(), ...(inc.stage === "RETURN" ? { resolvedAt: new Date() } : {}) } });
      const evidence = await tx.incidentEvidence.create({ data: { incidentId, uploaderId: userId, text: operation === "accept" ? "Zaakceptowano propozycję." : `Odrzucono propozycję. Komentarz: ${comment}` } });
      await queueIncidentEmail(tx, updated, operation === "reject" ? "rejected" : inc.stage === "RETURN" ? "resolved" : "accepted", userId, operation === "accept" && inc.stage === "RETURN" ? `resolved:${inc.id}` : `response:${evidence.id}`, comment);
      if (operation === "accept" && inc.stage === "DELIVERY" && (inc.refundCents ?? 0) < (b.rentAmountCents ?? 0)) {
        await tx.booking.update({ where: { id: bookingId }, data: {
          shippingStatus: "DELIVERED", deliveryConfirmationStatus: "CONFIRMED",
          deliveryConfirmedAt: updated.acceptedAt, deliveryConfirmedBy: "RENTER", deliveryConfirmBy: null,
        } });
      }
      if (operation === "accept" && inc.stage === "RETURN") {
        // Closing a return case does not assert receipt of a missing item.
        const issue = b.returnIssue;
        if (issue && typeof issue === "object" && !Array.isArray(issue)) await tx.booking.update({ where: { id: bookingId }, data: { returnIssue: { ...issue, resolvedAt: new Date().toISOString(), resolvedById: userId } } });
      }
      return;
    }
    if (operation === "escalate" && !["RESOLVED", "AGREEMENT_REACHED"].includes(inc.status)) {
      const updated = await tx.incident.update({ where: { id: incidentId }, data: { status: "ESCALATED" } });
      const evidence = await tx.incidentEvidence.create({ data: { incidentId, uploaderId: userId, text: "Poproszono o wyjaśnienie sprawy." } });
      await queueIncidentEmail(tx, updated, "escalated", userId, `escalated:${evidence.id}`);
      return;
    }
    if (operation !== "retry" || inc.stage !== "DELIVERY" || inc.status !== "AGREEMENT_REACHED") throw new Error("Nieprawidłowa operacja.");
    const evidence = await tx.incidentEvidence.create({ data: { incidentId, uploaderId: userId, text: "Ponowiono sprawdzenie rozliczenia." } });
    await queueIncidentEmail(tx, inc, "retry", userId, `retry:${evidence.id}`);
  });
  if (skipSettlement) {
    if (operation === "carrier_claim_number") revalidatePath("/admin/incidents");
    refresh(bookingId);
    return;
  }
  await trySettleRentOnlyBooking(bookingId);

  await sendPendingIncidentEmails(bookingId);
  refresh(bookingId);
}
