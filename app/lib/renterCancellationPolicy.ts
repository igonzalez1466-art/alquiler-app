import { getApprovalDeadline } from "./approvalExpiry";
import { isPaymentDeadlineExpired } from "./paymentDeadline";

import { isRenterCancellationDeadlinePassed, renterCancellationDeadline } from "./renterCancellationDeadline";

export { RENTER_CANCELLATION_NOTICE_MS, renterCancellationDeadline } from "./renterCancellationDeadline";

export function canRecordDispatchAt(startDate: Date, now = new Date()) {
  return isRenterCancellationDeadlinePassed(startDate, now);
}

type Booking = { renterId: string; createdAt: Date; startDate: Date; status: string; cancelledAt: Date | null; paymentStatus: string; paymentDueAt: Date | null;
  shippingStatus: string; shippedAt: Date | null;
  depositCents: number | null; depositStatus: string; deliveryConfirmedAt: Date | null; deliveryConfirmationStatus: string;
  ownerTransferId: string | null; settlementCompletedAt: Date | null; rentSettlement: unknown; settlementDecision: unknown };
export function isRenterCancellationWaitingForExpiry(b: Pick<Booking, "status" | "createdAt">, now = new Date()) {
  return b.status === "PENDING" && getApprovalDeadline(b.createdAt) <= now;
}

export function canRenterCancelBooking(b: Booking, userId: string, now = new Date()) {
  return b.renterId === userId && ["PENDING", "AWAITING_PAYMENT", "CONFIRMED"].includes(b.status) && !b.cancelledAt &&
    ["PENDING", "AUTHORIZED", "PAID", "FAILED"].includes(b.paymentStatus) && now <= renterCancellationDeadline(b.startDate) &&
    !isRenterCancellationWaitingForExpiry(b, now) && !isPaymentDeadlineExpired(b, now) &&
    !b.shippedAt && !["SHIPPED", "DELIVERED"].includes(b.shippingStatus) &&
    b.depositCents === 0 && b.depositStatus === "NONE" && !b.deliveryConfirmedAt &&
    !["CONFIRMED", "AUTO_CONFIRMED"].includes(b.deliveryConfirmationStatus) && !b.ownerTransferId &&
    !b.settlementCompletedAt && !b.rentSettlement && !b.settlementDecision;
}
export type RenterCancellation = {
  requestedAt: string; requestedById: string; amountCents: number; paymentIntent: string | null;
  status: "NONE" | "PENDING" | "SUCCEEDED" | "FAILED"; refundId: string | null; lastError: string | null;
  notifications: Record<"owner" | "renter", { sentAt: string | null; leaseUntil: string | null }>;
};
export function readRenterCancellation(value: unknown): RenterCancellation | null {
  if (!value || typeof value !== "object" || !("requestedById" in value) || !("amountCents" in value) ||
    typeof value.requestedById !== "string" || !Number.isSafeInteger(value.amountCents) || Number(value.amountCents) < 0) return null;
  return value as RenterCancellation;
}
