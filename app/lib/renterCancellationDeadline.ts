export const RENTER_CANCELLATION_NOTICE_MS = 7 * 24 * 60 * 60 * 1000;

export function renterCancellationDeadline(startDate: Date) {
  return new Date(startDate.getTime() - RENTER_CANCELLATION_NOTICE_MS);
}

export function isRenterCancellationDeadlinePassed(startDate: Date, now = new Date()) {
  return now > renterCancellationDeadline(startDate);
}
