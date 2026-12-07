import Stripe from "stripe";
import { prisma } from "@/app/lib/prisma";
import { assertStripeEventPlatform, stripeAccountIdPattern, stripeEventMatchesScope, stripeEventMode } from "@/app/lib/stripeEventScope";
import { lockPlatformPayouts, updateLinkedPlatformPayout } from "@/app/lib/platformPayoutLifecycle";

export const runtime = "nodejs";
const payoutEvents = new Set(["payout.created", "payout.updated", "payout.paid", "payout.failed", "payout.canceled"]);
const payoutId = /^po_[A-Za-z0-9]+$/;

export async function POST(request: Request, { params }: { params: Promise<{ scope: string }> }) {
  const { scope } = await params;
  const mode = stripeEventMode();
  if ((scope !== "platform" && scope !== "connect") || !mode) return new Response(null, { status: 404 });
  const connected = scope === "connect";
  const platformSecret = process.env.STRIPE_PAYOUT_PLATFORM_WEBHOOK_SECRET;
  const connectSecret = process.env.STRIPE_PAYOUT_CONNECT_WEBHOOK_SECRET;
  const secret = connected ? connectSecret : platformSecret;
  if (!secret?.startsWith("whsec_") || (platformSecret && platformSecret === connectSecret)) return new Response(null, { status: 503 });
  const signature = request.headers.get("stripe-signature");
  if (!signature) return new Response(null, { status: 400 });
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
    apiVersion: "2025-09-30.clover", timeout: 6000, maxNetworkRetries: 0,
  });
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(await request.text(), signature, secret);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!stripeEventMatchesScope(event, mode.live, connected)) {
    return new Response(null, { status: 400 });
  }
  if (!payoutEvents.has(event.type)) return new Response(null, { status: 204 });
  const incoming = event.data.object;
  if (incoming.object !== "payout" || incoming.livemode !== mode.live || !payoutId.test(incoming.id) ||
      !/^evt_[A-Za-z0-9]+$/.test(event.id) || !Number.isSafeInteger(event.created)) {
    return new Response(null, { status: 400 });
  }

  try {
    await assertStripeEventPlatform(stripe, mode);
    const stripeAccountId = event.account ?? (mode.live ? mode.platformId : (await stripe.accounts.retrieve()).id);
    if (!stripeAccountIdPattern.test(stripeAccountId)) throw new Error("Invalid Stripe account");
    const options = connected ? { stripeAccount: stripeAccountId } : undefined;
    await prisma.$transaction(async tx => {
      // Fetch under the per-account/payout lock so an older API read cannot overwrite a newer observation.
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${stripeAccountId}), hashtext(${incoming.id}))`;
      if (await tx.stripePayoutEvent.findUnique({ where: { id: event.id }, select: { id: true } })) return;

      // The manual reconciliation action and platform events must observe Stripe under the same lock.
      if (!connected) await lockPlatformPayouts(tx);
      const current = await stripe.payouts.retrieve(incoming.id, {}, options);
      if (current.object !== "payout" || current.id !== incoming.id || current.livemode !== mode.live) throw new Error("Unverified payout");
      const snapshot = {
        connected, type: current.type, amount: current.amount, currency: current.currency, status: current.status,
        createdAt: new Date(current.created * 1000),
        arrivalAt: current.arrival_date > 0 ? new Date(current.arrival_date * 1000) : null,
        failureCode: current.status === "failed" ? current.failure_code : null, observedAt: new Date(),
      };
      await tx.stripePayoutSnapshot.upsert({
        where: { stripeAccountId_payoutId: { stripeAccountId, payoutId: current.id } },
        create: { stripeAccountId, payoutId: current.id, ...snapshot }, update: snapshot,
      });
      if (!connected) await updateLinkedPlatformPayout(tx, stripe, stripeAccountId, current, event.id, mode.live);
      await tx.stripePayoutEvent.create({ data: {
        id: event.id, stripeAccountId, payoutId: current.id, type: event.type, createdAt: new Date(event.created * 1000),
      } });
    }, { timeout: 20000, isolationLevel: "ReadCommitted" });
    return new Response(null, { status: 204 });
  } catch {
    // Transient Stripe/database failures must remain retryable and never acknowledge an incomplete write.
    return new Response(null, { status: 503 });
  }
}
