import { createHash } from "node:crypto";
import type Stripe from "stripe";
import { isIsolatedStaging } from "@/app/lib/stagingCancellationCron";

export const stripeAccountIdPattern = /^acct_[A-Za-z0-9]+$/;
type EventMode = { live: false } | { live: true; platformId: string };

export function approvedStripeLivePlatform() {
  const db = process.env.DATABASE_URL;
  const platformId = process.env.STRIPE_LIVE_PLATFORM_ACCOUNT_ID;
  if (process.env.VERCEL_ENV !== "production" || process.env.VERCEL_GIT_COMMIT_REF !== "main" ||
    process.env.APP_URL?.replace(/\/$/, "") !== "https://mojaszafa.com" ||
    !platformId || !stripeAccountIdPattern.test(platformId) ||
    !db || createHash("sha256").update(db).digest("hex") !== process.env.STRIPE_LIVE_DATABASE_URL_SHA256) return null;
  return platformId;
}

// LIVE configuration is intentionally left unset. A LIVE key alone cannot enable event processing.
export function stripeEventMode(isolatedTestOnly = true): EventMode | null {
  const key = process.env.STRIPE_SECRET_KEY ?? "";
  if (/^(sk|rk)_test_[A-Za-z0-9]+$/.test(key)) {
    return !isolatedTestOnly || isIsolatedStaging() ? { live: false } : null;
  }
  if (process.env.STRIPE_LIVE_EVENTS_ENABLED !== "true" || !/^(sk|rk)_live_[A-Za-z0-9]+$/.test(key)) return null;
  const platformId = approvedStripeLivePlatform();
  return platformId ? { live: true, platformId } : null;
}

// Payment intents and the platform webhook must agree on the receiving environment.
export function stripePaymentMode(): EventMode | null {
  if (!/^whsec_[A-Za-z0-9_]+$/.test(process.env.STRIPE_WEBHOOK_SECRET ?? "")) return null;
  return stripeEventMode(false);
}

export function stripeEventMatchesScope(event: Stripe.Event, live: boolean, connected = false) {
  return event.livemode === live && event.context === undefined &&
    (connected ? stripeAccountIdPattern.test(event.account ?? "") : event.account === undefined);
}

export async function assertStripeEventPlatform(stripe: Stripe, mode: EventMode) {
  if (mode.live && (await stripe.accounts.retrieve()).id !== mode.platformId) {
    throw new Error("Unapproved Stripe platform account");
  }
}
