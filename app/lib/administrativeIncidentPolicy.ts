import { REVIEW_DAY } from "@/app/lib/incidentReviewDeadline";
import { rentalAmounts } from "@/app/lib/incidentPolicy";

export function reviewDeadlineState(review: {
  reviewStartedAt: Date | null;
  reviewDueAt: Date | null;
  reviewExtendedAt: Date | null;
}, now: Date) {
  const { reviewStartedAt, reviewDueAt, reviewExtendedAt } = review;
  if (!reviewStartedAt || !reviewDueAt ||
    +reviewDueAt !== +reviewStartedAt + (reviewExtendedAt ? 9 : 7) * REVIEW_DAY) {
    throw new Error("Nieprawidłowy termin przeglądu.");
  }
  return +now >= +reviewDueAt ? "OVERDUE" : "WITHIN_DEADLINE";
}

export function administrativeRentalAmounts(
  decision: string,
  rawRefund: string,
  booking: { rentAmountCents: number | null; platformFeeCents: number | null; ownerPayoutCents: number | null },
  receiptRecorded: boolean,
) {
  const rent = booking.rentAmountCents ?? 0;
  let refund = 0;
  if (decision === "REFUND_FULL") refund = rent;
  else if (decision === "REFUND_PARTIAL") {
    refund = Number(rawRefund);
    if (!/^\d+$/.test(rawRefund) || !Number.isSafeInteger(refund) || refund <= 0 || refund >= rent) {
      throw new Error("Podaj częściową kwotę zwrotu w groszach.");
    }
  } else if (decision !== "PAY_OWNER") throw new Error("Nieprawidłowa decyzja.");
  if (refund < rent && !receiptRecorded) throw new Error("Wymagany jest zapis odbioru przez najemcę.");
  return rentalAmounts(rent, booking.platformFeeCents ?? -1, booking.ownerPayoutCents ?? -1, refund);
}
