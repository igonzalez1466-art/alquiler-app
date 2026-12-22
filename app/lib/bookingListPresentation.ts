import { pendingTasks, type TaskBooking } from "@/app/lib/pendingBookingTasks";
import { isBookingDisplayComplete, paymentReturnState } from "@/app/lib/bookingDisplayStatus";
import { canReturnCancelledIncidentBooking } from "@/app/lib/cancelledIncidentReturn";
import { getApprovalDeadline } from "@/app/lib/approvalExpiry";
import { isPaymentDeadlineExpired } from "@/app/lib/paymentDeadline";
import type { Prisma } from "@prisma/client";

type ListIncident = NonNullable<TaskBooking["incidents"]>[number] & {
  responseDueAt: Date | null;
  reviewStartedAt: Date | null;
  reviewDueAt: Date | null;
  administrativeDecision: Prisma.JsonValue | null;
  refundCents: number | null;
};
type ListBooking = Omit<TaskBooking, "incidents"> & {
  incidents: ListIncident[];
  rentAmountCents: number | null;
  amountCents: number | null;
  pricePerDayCents: number | null;
  agreedDeliveryMethod: "PERSONAL" | "INPOST" | null;
  szukamOfferId: string | null;
  carrier: string | null;
};

export type BookingListGroup = "action" | "active" | "history";

export function bookingListPresentation(booking: ListBooking, userId: string, now: Date, reviewAvailable: boolean, paymentBookingId?: string) {
  const payment = paymentReturnState(booking, paymentBookingId);
  const tasks = pendingTasks([booking], userId, now).filter(task => payment !== "pending" || task.id !== booking.id + ":pay");
  const incident = booking.incidents.find(i => i.status !== "RESOLVED");
  const legacyIncident = (!booking.incidents.some(i => i.stage === 'DELIVERY') && booking.deliveryConfirmationStatus === 'DISPUTED') || (!booking.incidents.some(i => i.stage === 'RETURN') && booking.returnConfirmationStatus === 'DISPUTED');
  const hasIncident = !!incident || legacyIncident;
  const complete = isBookingDisplayComplete(booking);
  const cancelledReturn = canReturnCancelledIncidentBooking(booking) &&
    !["CONFIRMED", "AUTO_CONFIRMED"].includes(booking.returnConfirmationStatus);
  const historical = !hasIncident && !cancelledReturn && (booking.status === "CANCELLED" || complete);
  const group: BookingListGroup = tasks.length || reviewAvailable ? "action" : historical ? "history" : "active";
  const waitingIncident = incident && !incident.acceptedAt && ["OPEN", "AWAITING_OWNER", "AWAITING_RENTER", "ESCALATED"].includes(incident.status);
  const responseDeadline = waitingIncident ? incident.responseDueAt : null;
  const reviewDeadline = waitingIncident && incident.reviewStartedAt ? incident.reviewDueAt : null;
  // Both the response and administrative review deadlines are informative only.
  const overdueIncident = !!(responseDeadline && responseDeadline <= now || reviewDeadline && reviewDeadline <= now);
  const approvalDeadline = booking.status === "PENDING" ? getApprovalDeadline(booking.createdAt) : null;
  const paymentDeadline = booking.status === "AWAITING_PAYMENT" && booking.paymentStatus === "PENDING" && payment !== "pending" ? booking.paymentDueAt : null;
  const method = booking.szukamOfferId || booking.agreedDeliveryMethod === "PERSONAL" ? "Odbiór osobisty" :
    booking.agreedDeliveryMethod === "INPOST" ? "InPost" :
      booking.carrier === "Odbiór osobisty" || booking.carrier === "InPost" ? booking.carrier : null;

  return {
    group, tasks, incident, hasIncident, complete, cancelledReturn, payment, responseDeadline, reviewDeadline, overdueIncident,
    actionPriority: overdueIncident ? -1 : tasks[0]?.priority ?? 3,
    approvalDeadline, paymentDeadline, paymentExpired: payment !== "pending" && isPaymentDeadlineExpired(booking, now),
    amountCents: booking.rentAmountCents ?? booking.amountCents,
    method,
  };
}
