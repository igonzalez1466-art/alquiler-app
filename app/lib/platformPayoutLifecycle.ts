import type { PlatformPayoutRequest, Prisma } from "@prisma/client";
import type Stripe from "stripe";

export const openPlatformPayoutStatuses = ["PENDING", "APPROVED", "PROCESSING", "REVIEW_REQUIRED"];
export const payoutIdPattern = /^po_[A-Za-z0-9]+$/;
type Outcome = "PROCESSING" | "COMPLETED" | "FAILED" | "CANCELLED" | "REVIEW_REQUIRED";

export async function lockPlatformPayouts(tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('mojaszafa-payout-preparation'), hashtext('PLN'))`;
}

function id(value: string | { id: string } | null) {
  return typeof value === "string" ? value : value?.id;
}

export function validPlatformPayout(request: PlatformPayoutRequest, accountId: string, payout: Stripe.Payout, live = false) {
  return !!request.approvedAt && accountId === request.stripeAccountId && payout.livemode === live &&
    payout.type === "bank_account" && !!request.stripeDestinationId && request.stripeDestinationId === id(payout.destination) &&
    request.amount === payout.amount && request.currency === payout.currency && !payout.original_payout &&
    payout.created * 1000 >= request.approvedAt.getTime();
}

export async function platformPayoutOutcome(stripe: Stripe, payout: Stripe.Payout): Promise<{ status: Outcome; evidence: Prisma.InputJsonObject }> {
  const evidence = {
    payoutId: payout.id, stripeStatus: payout.status, amount: payout.amount, currency: payout.currency,
    destinationId: id(payout.destination) ?? null, stripeCreatedAt: new Date(payout.created * 1000).toISOString(),
    failureCode: payout.failure_code ?? null,
  };
  if (payout.reversed_by) return { status: "REVIEW_REQUIRED", evidence: { ...evidence, reason: "reversal" } };
  if (payout.status === "paid") return { status: "COMPLETED", evidence };
  if (payout.status === "pending" || payout.status === "in_transit") return { status: "PROCESSING", evidence };
  if (payout.status === "canceled" && !payout.balance_transaction && !payout.failure_balance_transaction) return { status: "CANCELLED", evidence };
  const returnedId = id(payout.failure_balance_transaction);
  const debitId = id(payout.balance_transaction);
  if (["failed", "canceled"].includes(payout.status) && returnedId && debitId && returnedId !== debitId) {
    const [returned, debit] = await Promise.all([
      stripe.balanceTransactions.retrieve(returnedId).catch(() => null),
      stripe.balanceTransactions.retrieve(debitId).catch(() => null),
    ]);
    if (returned && debit && returned.id === returnedId && debit.id === debitId && id(returned.source) === payout.id &&
      id(debit.source) === payout.id && returned.currency === payout.currency && debit.currency === payout.currency &&
      returned.status === "available" && debit.status === "available" && returned.amount === payout.amount &&
      debit.amount === -payout.amount && debit.type === "payout" &&
      returned.type === (payout.status === "failed" ? "payout_failure" : "payout_cancel") &&
      returned.net === returned.amount - returned.fee && returned.net > 0) {
      return { status: payout.status === "failed" ? "FAILED" : "CANCELLED", evidence: { ...evidence, returnedId, debitId, returnedNet: returned.net } };
    }
  }
  return { status: "REVIEW_REQUIRED", evidence: { ...evidence, reason: "unconfirmed_result_or_return", returnedId: returnedId ?? null } };
}

export async function recordPlatformPayoutTransition(tx: Prisma.TransactionClient, request: PlatformPayoutRequest, status: string,
  actor: string, evidence: Prisma.InputJsonObject, changes: Prisma.PlatformPayoutRequestUpdateInput = {}) {
  const terminal = ["COMPLETED", "FAILED", "CANCELLED"].includes(status);
  await tx.platformPayoutRequest.update({ where: { id: request.id }, data: {
    ...changes, status,
    ...(terminal ? {
      activeKey: null, closedAt: status === request.status ? request.closedAt ?? new Date() : new Date(),
      closedById: status === request.status ? request.closedById ?? actor : actor,
    } : { closedAt: null, closedById: null }),
  } });
  await tx.platformPayoutTransition.create({ data: { requestId: request.id, from: request.status, to: status, actor, evidence } });
}

export async function updateLinkedPlatformPayout(tx: Prisma.TransactionClient, stripe: Stripe, accountId: string, payout: Stripe.Payout, eventId: string, live = false) {
  const request = await tx.platformPayoutRequest.findUnique({ where: { stripePayoutId: payout.id } });
  if (!request) return;
  const outcome = validPlatformPayout(request, accountId, payout, live) ? await platformPayoutOutcome(stripe, payout)
    : { status: "REVIEW_REQUIRED", evidence: { reason: "payout_mismatch" } };
  await recordPlatformPayoutTransition(tx, request, outcome.status, "STRIPE_WEBHOOK", { ...outcome.evidence, accountId, eventId });
}
