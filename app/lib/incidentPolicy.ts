import { rentalCalendarDate, warsawCalendarDate } from "@/app/lib/rentalCalendarDate";
import type { IncidentReason, IncidentStage, IncidentStatus } from "@prisma/client";

export const incidentReasons: Record<IncidentReason, string> = {
  NOT_SHIPPED: "Przedmiot nie został wysłany / przekazany",
  NOT_RECEIVED: "Nie otrzymałem przedmiotu",
  NOT_AS_DESCRIBED: "Przedmiot niezgodny z opisem",
  DAMAGED_ON_ARRIVAL: "Przedmiot uszkodzony przy dostawie",
  LATE_DELIVERY: "Przedmiot dotarł z opóźnieniem",
  RETURN_NOT_RECEIVED: "Nie otrzymałem zwrotu",
  DAMAGED_ON_RETURN: "Uszkodzenie przy zwrocie",
  LATE_RETURN: "Zwrot po terminie",
  NOT_RETURNED: "Przedmiot nie został zwrócony",
  OTHER: "Inny problem",
};
export const reasonsForStage: Record<IncidentStage, IncidentReason[]> = {
  DELIVERY: ["NOT_SHIPPED", "NOT_RECEIVED", "NOT_AS_DESCRIBED", "DAMAGED_ON_ARRIVAL", "LATE_DELIVERY"],
  RETURN: ["RETURN_NOT_RECEIVED", "DAMAGED_ON_RETURN", "LATE_RETURN", "NOT_RETURNED", "OTHER"],
};
export function rentalAmounts(rent: number, fee: number, owner: number, refund: number) {
  if (![rent, fee, owner, refund].every(Number.isSafeInteger) || rent <= 0 || fee < 0 || owner < 0 ||
    rent !== fee + owner || refund < 0 || refund > rent) throw new Error("Nieprawidłowe kwoty rozliczenia.");
  const remaining = rent - refund;
  const remainingFee = Math.round(fee * remaining / rent);
  return { refund, fee: remainingFee, payout: remaining - remainingFee };
}
export function validateIncidentReason(stage: IncidentStage, reason: string): IncidentReason {
  if (!reasonsForStage[stage].includes(reason as IncidentReason)) throw new Error("Nieprawidłowy powód zgłoszenia.");
  return reason as IncidentReason;
}

export function incidentAllowsPhotos(stage: string, reason: string): boolean {
  return !(stage === "DELIVERY" && ["NOT_SHIPPED", "NOT_RECEIVED"].includes(reason));
}

export function incidentRequiresPhotos(stage: string, reason: string): boolean {
  return stage === "DELIVERY" && ["NOT_AS_DESCRIBED", "DAMAGED_ON_ARRIVAL"].includes(reason);
}
export const REQUIRED_INCIDENT_PHOTOS_MESSAGE = "Dodaj co najmniej jedno zdjęcie przedmiotu, aby zgłosić niezgodność z opisem lub uszkodzenie.";
export function canActOnIncident(incident: { stage: string; status: string }, isOwner: boolean): boolean {
  if (incident.status === "AWAITING_OWNER") return isOwner;
  if (incident.status === "AWAITING_RENTER") return !isOwner;
  // An unresolved case can be resumed by the party responsible for proposing a solution.
  if (["OPEN", "ESCALATED"].includes(incident.status)) return incident.stage === "DELIVERY" ? isOwner : !isOwner;
  return false;
}
export const INCIDENT_WAIT_MESSAGE = "Teraz czekamy na działanie drugiej strony. Dostępne działania są zablokowane.";
export const INCIDENT_PHOTOS_LOCKED_MESSAGE = "Zdjęcia zostały już zapisane. Nie można dodać kolejnych zdjęć do tego zgłoszenia.";
export function deliveryDispatchRecorded(booking: { shippedAt?: Date | null; shippingStatus?: string }) {
  return !!booking.shippedAt || ["SHIPPED", "DELIVERED"].includes(booking.shippingStatus ?? "");
}
const lateDispatchStatuses: IncidentStatus[] = ["OPEN", "AWAITING_OWNER", "AWAITING_RENTER", "ESCALATED"];
export const lateDispatchIncident = {
  stage: "DELIVERY", reason: "NOT_SHIPPED", acceptedAt: null, reportedDeliveryDate: null,
  status: { in: lateDispatchStatuses },
} satisfies import("@prisma/client").Prisma.IncidentWhereInput;

export function canRecordDisputedDispatch(incident: { stage: string; reason: string; status: IncidentStatus; acceptedAt: Date | null; reportedDeliveryDate: Date | null }) {
  return incident.stage === lateDispatchIncident.stage && incident.reason === lateDispatchIncident.reason &&
    !incident.acceptedAt && !incident.reportedDeliveryDate && lateDispatchStatuses.includes(incident.status);
}

export function missingDelivery(incident: { stage?: string; reason?: string; reportedDeliveryDate?: Date | string | null }) {
  return incident.stage === "DELIVERY" && ["NOT_SHIPPED", "NOT_RECEIVED"].includes(incident.reason ?? "") && !incident.reportedDeliveryDate;
}

export function isOpenMissingReturn(incident: { stage: string; reason: string; status: string }) {
  return incident.stage === "RETURN" && incident.status !== "RESOLVED" &&
    ["RETURN_NOT_RECEIVED", "NOT_RETURNED"].includes(incident.reason);
}

export function canRecordReturnReceiptInIncident(
  booking: { status: string; paymentStatus: string; returnDeliveredAt: Date | null; returnConfirmationStatus: string },
  incident: Parameters<typeof isOpenMissingReturn>[0],
) {
  return isOpenMissingReturn(incident) && booking.status !== "CANCELLED" && booking.paymentStatus === "PAID" &&
    !booking.returnDeliveredAt && !["CONFIRMED", "AUTO_CONFIRMED"].includes(booking.returnConfirmationStatus);
}

// Eligibility starts on the following calendar day in Poland, including DST changes.
export function canRequestMissingDeliveryCancellation(startDate: Date, now = new Date()): boolean {
  return warsawCalendarDate(now) > rentalCalendarDate(startDate);
}

export function missingDeliveryReportDay(startDate: Date): string {
  return new Date(Date.parse(rentalCalendarDate(startDate) + "T00:00:00Z") - 86_400_000).toISOString().slice(0, 10);
}
export function canReportMissingDelivery(startDate: Date, now = new Date()): boolean {
  return warsawCalendarDate(now) >= missingDeliveryReportDay(startDate);
}
