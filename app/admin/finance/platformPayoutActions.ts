"use server";

import Stripe from "stripe";
import { redirect } from "next/navigation";
import { getSession } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { isIsolatedStaging } from "@/app/lib/stagingCancellationCron";
import {
  lockPlatformPayouts, openPlatformPayoutStatuses, payoutIdPattern, platformPayoutOutcome,
  recordPlatformPayoutTransition, validPlatformPayout,
} from "@/app/lib/platformPayoutLifecycle";
import { platformCommissionReview, requestedAmount } from "./platformPayoutPolicy";

const route = "/admin/finance?tab=platform-payouts";

async function adminId() {
  if (!isIsolatedStaging()) return null;
  const id = (await getSession())?.user?.id;
  if (!id) return null;
  const user = await prisma.user.findUnique({ where: { id }, select: { role: true } });
  return user?.role === "ADMIN" ? id : null;
}

export async function platformPayoutAction(form: FormData) {
  let result = "error";
  try {
    const actor = await adminId();
    const action = form.get("intent");
    const requestId = form.get("requestId");
    const amount = requestedAmount(form.get("amount"));
    if (actor && (action === "request" || action === "approve" || action === "cancel" || action === "reconcile")) {
      result = await prisma.$transaction(async tx => {
        await lockPlatformPayouts(tx);
        const open = { status: { in: openPlatformPayoutStatuses } };
        const unresolved = action === "request" || action === "approve" ? await tx.platformPayoutRequest.findFirst({
          where: { ...open, ...(action === "approve" && typeof requestId === "string" ? { id: { not: requestId } } : {}) },
        }) : null;
        if (unresolved) return "active";
        if (action === "request" && amount === null) return "amount";
        const active = action !== "request" && typeof requestId === "string"
          ? await tx.platformPayoutRequest.findUnique({ where: { id: requestId } }) : null;
        if (action !== "request" && (!active || !openPlatformPayoutStatuses.includes(active.status))) return "active";
        if (action === "approve" && active?.status !== "PENDING") return "active";
        if (action === "cancel" && active?.status === "PENDING") {
          await recordPlatformPayoutTransition(tx, active, "CANCELLED", actor, { reason: "pending_request" });
          return "canceled";
        }
        const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
          apiVersion: "2025-09-30.clover", timeout: 6000, maxNetworkRetries: 0,
        });
        if (action === "cancel" && active) {
          if (active.stripePayoutId || !active.approvedAt || form.get("notExecuted") !== "yes") return "blocked";
          const since = Math.floor(active.approvedAt.getTime() / 1000);
          const verified = await Promise.all([
            stripe.accounts.retrieve(),
            stripe.payouts.list({ created: { gte: since }, limit: 1 }),
          ]).then(([account, payouts]) => account.id === active.stripeAccountId && !payouts.has_more && payouts.data.length === 0)
            .catch(() => false);
          const evidence = { since, confirmedByOperator: true, checkedAt: new Date().toISOString(), noPayoutsInStripe: verified };
          await recordPlatformPayoutTransition(tx, active, verified ? "CANCELLED" : "REVIEW_REQUIRED", actor, evidence);
          return verified ? "canceled" : "review";
        }
        if (action === "reconcile" && active) {
          const payoutId = form.get("payoutId");
          if (typeof payoutId !== "string" || !payoutIdPattern.test(payoutId) || !active.approvedAt ||
            (active.stripePayoutId && active.stripePayoutId !== payoutId)) return "blocked";
          const linked = await tx.platformPayoutRequest.findUnique({ where: { stripePayoutId: payoutId } });
          if (linked && linked.id !== active.id) return "duplicate";
          const remote = await Promise.all([stripe.accounts.retrieve(), stripe.payouts.retrieve(payoutId)]).catch(() => null);
          if (!remote || remote[1]?.id !== payoutId || !validPlatformPayout(active, remote[0].id, remote[1])) {
            await recordPlatformPayoutTransition(tx, active, "REVIEW_REQUIRED", actor, { attemptedPayoutId: payoutId, reason: "payout_not_verified" });
            return "review";
          }
          const outcome = await platformPayoutOutcome(stripe, remote[1]);
          await recordPlatformPayoutTransition(tx, active, outcome.status, actor, { ...outcome.evidence, accountId: remote[0].id }, { stripePayoutId: payoutId });
          return outcome.status === "REVIEW_REQUIRED" ? "review" : "reconciled";
        }
        const review = await platformCommissionReview(tx, stripe);
        const evidence = { check: review.evidence, reasons: review.issues, checkedAt: new Date().toISOString() };
        if (action === "request" && amount !== null) {
          if (!review.evidence || review.maximum === null) return "request_uncertain";
          if (review.maximum === 0) return "request_zero";
          if (review.issues.length) return "request_uncertain";
          if (amount > review.maximum) return "request_limit";
          const created = await tx.platformPayoutRequest.create({ data: {
            activeKey: "PLN", amount, currency: "pln", requestedById: actor, status: "PENDING", evidence,
          } });
          await tx.platformPayoutTransition.create({ data: { requestId: created.id, to: "PENDING", actor, evidence } });
          return "requested";
        }
        if (!active || !review.evidence || review.maximum === null || active.amount > review.maximum || review.issues.length) return "blocked";
        const saved = active.evidence as { check?: { fingerprint?: string } } | null;
        if (saved?.check?.fingerprint !== review.evidence.fingerprint) return "stale";
        const stripeDestinationId = process.env.STAGING_PAYOUT_DESTINATION_ID;
        if (!stripeDestinationId || !/^ba_[A-Za-z0-9]+$/.test(stripeDestinationId)) return "blocked";
        const account = await stripe.accounts.retrieve();
        const destination = await stripe.accounts.retrieveExternalAccount(account.id, stripeDestinationId);
        if (destination.object !== "bank_account" || !("currency" in destination) ||
          destination.id !== stripeDestinationId || destination.currency !== active.currency) return "blocked";
        await recordPlatformPayoutTransition(tx, active, "APPROVED", actor, { ...evidence, stripeDestinationId, stripeAccountId: account.id }, {
          approvedById: actor, approvedAt: new Date(), stripeAccountId: account.id, stripeDestinationId,
          evidence: { ...evidence, requested: active.evidence ?? undefined },
        });
        return "approved";
      }, { timeout: 20000, isolationLevel: "ReadCommitted" });
    }
  } catch {
    result = "error";
  }
  redirect(`${route}&result=${result}`);
}
