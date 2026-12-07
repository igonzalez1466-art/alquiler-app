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
    // Serialize webhook reads with other deliveries and journal updates.
    await tx.$queryRaw`SELECT id FROM "SettlementOperation" WHERE "bookingId" = ${bookingId} AND kind = 'refund' FOR UPDATE`;
    const operation = await tx.settlementOperation.findUnique({
      where: { bookingId_kind: { bookingId, kind: "refund" } },
      include: { booking: { select: { paymentRef: true, depositCents: true } } },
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
    if (operation.status === status && operation.lastErrorCode === lastErrorCode) return;
    await tx.settlementOperation.update({ where: { id: operation.id }, data: { status, lastErrorCode } });
  }, { timeout: 15000 });
}
