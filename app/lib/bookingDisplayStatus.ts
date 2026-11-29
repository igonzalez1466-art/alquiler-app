type BookingCompletion = {
  status: string;
  returnConfirmationStatus: string;
  depositCents: number | null;
  depositStatus: string;
  settlementCompletedAt: Date | null;
  incidents?: { status: string }[];
};

export function isBookingDisplayComplete(booking: BookingCompletion) {
  return booking.status !== "CANCELLED" &&
    ["CONFIRMED", "AUTO_CONFIRMED"].includes(booking.returnConfirmationStatus) &&
    !booking.incidents?.some(incident => incident.status !== "RESOLVED") &&
    (!!booking.settlementCompletedAt ||
      (booking.depositCents ?? 0) > 0 && ["REFUNDED", "PARTIALLY_REFUNDED", "RETAINED"].includes(booking.depositStatus));
}

export function paymentReturnUrl(bookingId: string) {
  return `/bookings?${new URLSearchParams({ section: "renter", payment: bookingId })}`;
}

export function paymentReturnState(booking: { id: string; status: string; paymentStatus: string }, paymentBookingId?: string) {
  if (booking.id !== paymentBookingId || booking.status === "CANCELLED") return null;
  if (booking.paymentStatus === "PAID") return "paid";
  if (booking.status === "AWAITING_PAYMENT" && ["PENDING", "AUTHORIZED"].includes(booking.paymentStatus)) return "pending";
  return null;
}
