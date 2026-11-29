import type { Prisma } from "@prisma/client";
import { missingDelivery } from "@/app/lib/incidentPolicy";

type DeliveryCase = { stage: string; status: string; reason?: string; reportedDeliveryDate?: Date | string | null; acceptedAt?: Date | string | null; refundCents?: number | null };
type BookingState = {
  status: string; paymentStatus: string; depositCents?: number | null; settlementCompletedAt?: Date | null;
  returnStatus?: string; incidents?: DeliveryCase[];
};
function isRefundedDeliveryCase(b: BookingState, incident: DeliveryCase): boolean {
  return b.status === "CANCELLED" && b.paymentStatus === "REFUNDED" && b.depositCents === 0 && !!b.settlementCompletedAt &&
    incident.stage === "DELIVERY" && incident.status === "RESOLVED" && !!incident.acceptedAt && (incident.refundCents ?? 0) > 0;
}

export function canRecordArrivalAfterCancellation(b: BookingState, incident: DeliveryCase): boolean {
  return isRefundedDeliveryCase(b, incident) && missingDelivery(incident) && b.returnStatus !== "SHIPPED" && b.returnStatus !== "DELIVERED";
}

export function canReturnCancelledIncidentBooking(b: BookingState): boolean {
  const returnRecorded = b.returnStatus === "SHIPPED" || b.returnStatus === "DELIVERED";
  return b.incidents?.some(i => isRefundedDeliveryCase(b, i) && (!missingDelivery(i) || returnRecorded)) ?? false;
}

export function cancelledIncidentReturnWhere(): Prisma.BookingWhereInput {
  const resolved = { stage: "DELIVERY", status: "RESOLVED", acceptedAt: { not: null }, refundCents: { gt: 0 } } satisfies Prisma.IncidentWhereInput;
  return { status: "CANCELLED", paymentStatus: "REFUNDED", depositCents: 0, settlementCompletedAt: { not: null },
    OR: [
      { incidents: { some: { ...resolved, OR: [{ reason: { notIn: ["NOT_RECEIVED", "NOT_SHIPPED"] } }, { reportedDeliveryDate: { not: null } }] } } },
      { returnStatus: { in: ["SHIPPED", "DELIVERED"] }, incidents: { some: resolved } },
    ] };
}
