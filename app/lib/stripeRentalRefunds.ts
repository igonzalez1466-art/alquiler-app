import type Stripe from "stripe";
import { prisma } from "@/app/lib/prisma";
import { stripeEventMatchesScope, stripeEventMode } from "@/app/lib/stripeEventScope";
import { isRentalRefundType, stripeRefundStatus } from "@/app/lib/stripeRefundStatus";

function objectId(value: string | { id: string } | null) {
  return typeof value === "string" ? value : value?.id;
}

export async function recordRentalRefund(stripe: Stripe, event: Stripe.Event) {
  const mode = stripeEventMode();
  if (!mode || !stripeEventMatchesScope(event, mode.live)) return;
  const supplied = event.data.object as Stripe.Refund;
  if (supplied.object !== "refund" || !/^re_[A-Za-z0-9]+$/.test(supplied.id)) throw new Error("Invalid refund event");
  const bookingId = supplied.metadata?.bookingId;
  const type = supplied.metadata?.type;
  if (!bookingId || !type || !isRentalRefundType(type)) return;

  await prisma.$transaction(async tx => {
    // Use the booking lock first, matching cancellation and settlement flows.
    await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "SettlementOperation" WHERE "bookingId" = ${bookingId} AND kind = 'refund' FOR UPDATE`;
    const operation = await tx.settlementOperation.findUnique({
      where: { bookingId_kind: { bookingId, kind: "refund" } },
      include: { booking: { select: { paymentRef: true, depositCents: true, paymentStatus: true, rentRefundedCents: true, refundedAt: true, settlementCompletedAt: true, settlementLegacyReview: true, renterCancellation: true } } },
    });
    if (!operation || operation.booking.depositCents !== 0 ||
      (operation.stripeId && operation.stripeId !== supplied.id)) return;
    const params = operation.params as { metadata?: Stripe.Metadata; amount?: number; payment_intent?: string } | null;
    if (params?.metadata?.bookingId !== bookingId || params.metadata.type !== type ||
      !params.payment_intent || params.payment_intent !== operation.booking.paymentRef) return;
    // A delivery can beat the response to refunds.create. Retry until the creation journal binds the ID.
    if (!operation.stripeId) {
      if (operation.startedAt) throw new Error("Refund ID is not yet recorded");
      return;
    }

    const refund = await stripe.refunds.retrieve(operation.stripeId);
    const chargeId = objectId(refund.charge);
    if (refund.id !== supplied.id || !chargeId || refund.currency !== "pln" ||
      refund.amount !== operation.amount || refund.amount !== params.amount ||
      objectId(refund.payment_intent) !== params.payment_intent ||
      refund.metadata?.bookingId !== bookingId || refund.metadata.type !== type) {
      throw new Error("Unverified rental refund");
    }
    // Refund objects do not carry livemode. Verify it through the original charge.
    const charge = await stripe.charges.retrieve(chargeId);
    if (charge.id !== chargeId || charge.livemode !== mode.live ||
      objectId(charge.payment_intent) !== params.payment_intent || charge.currency !== refund.currency) {
      throw new Error("Unverified refund charge");
    }
    const status = stripeRefundStatus(refund.status);
    const lastErrorCode = status === "FAILED" ? refund.failure_reason ?? refund.status : null;
    if (operation.status !== status || operation.lastErrorCode !== lastErrorCode) {
      await tx.settlementOperation.update({ where: { id: operation.id }, data: { status, lastErrorCode } });
    }
    // A refund can fail after the booking was already marked refunded. Preserve the journal and freeze
    // settlement for human review; the same signed event can repair an already-FAILED journal.
    if (status !== "FAILED") return;
    const booking = operation.booking;
    const cancellation = booking.renterCancellation;
    const matchingCancellation = cancellation && typeof cancellation === "object" && !Array.isArray(cancellation) &&
      cancellation.refundId === refund.id && cancellation.amountCents === refund.amount && cancellation.paymentIntent === params.payment_intent;
    const reverseRecordedRefund = booking.rentRefundedCents === refund.amount && refund.amount > 0;
    const needsReview = !booking.settlementLegacyReview || reverseRecordedRefund || !!booking.settlementCompletedAt ||
      (matchingCancellation && cancellation.status !== "FAILED");
    if (!needsReview) return;
    await tx.booking.update({ where: { id: bookingId }, data: {
      settlementLegacyReview: true,
      settlementCompletedAt: null,
      ...(reverseRecordedRefund ? { rentRefundedCents: 0, refundedAt: null,
        ...(booking.paymentStatus === "REFUNDED" ? { paymentStatus: "PAID" as const } : {}) } : {}),
      ...(matchingCancellation ? { renterCancellation: { ...cancellation, status: "FAILED", lastError: "Zwrot wymaga pomocy obsługi serwisu." } } : {}),
    } });
  }, { timeout: 15000 });
}
