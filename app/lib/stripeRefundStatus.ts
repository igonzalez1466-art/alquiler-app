export function isRentalRefundType(type: string) {
  return ["renter_cancellation", "rental_agreed_refund", "rental_administrative_refund"].includes(type);
}

export function stripeRefundStatus(status: string | null) {
  if (status === "succeeded") return "SUCCEEDED";
  if (status === "failed" || status === "canceled") return "FAILED";
  return "PENDING";
}
