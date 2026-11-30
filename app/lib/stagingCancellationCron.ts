import { createHash } from "node:crypto";
import { NextResponse } from "next/server";

export function checkPreviewCancellation(bookingNumber: string | null) {
  if (process.env.VERCEL_ENV !== "preview") return;

  const { isStagingBranch, isStagingUrl } = stagingIdentity();
  if (!isStagingBranch && !isStagingUrl) {
    if (bookingNumber === null) {
      return NextResponse.json(
        { error: "Provide bookingNumber for a Preview test" },
        { status: 400 }
      );
    }
    return;
  }

  return checkStagingCron("Staging cancellation job configuration is invalid");
}

function stagingIdentity() {
  return {
    isStagingBranch: process.env.VERCEL_GIT_COMMIT_REF === "staging",
    isStagingUrl: process.env.APP_URL?.replace(/\/$/, "") === "https://stagingmojaszafa.eu",
  };
}

export function checkStagingCron(message = "Staging job configuration is invalid") {
  const { isStagingBranch, isStagingUrl } = stagingIdentity();
  if (process.env.VERCEL_ENV === "production" && !isStagingBranch && !isStagingUrl) return;

  if (!isIsolatedStaging()) return NextResponse.json({ error: message }, { status: 503 });
}

export function isIsolatedStaging() {
  const { isStagingBranch, isStagingUrl } = stagingIdentity();
  const databaseUrl = process.env.DATABASE_URL;
  const approvedDatabaseHash = process.env.STAGING_CRON_DATABASE_URL_SHA256;
  const stripeKey = process.env.STRIPE_SECRET_KEY;

  return process.env.VERCEL_ENV === "preview" &&
    isStagingBranch && isStagingUrl && !!databaseUrl && !!approvedDatabaseHash &&
    createHash("sha256").update(databaseUrl).digest("hex") === approvedDatabaseHash &&
    !!stripeKey && /^(sk|rk)_test_[A-Za-z0-9]+$/.test(stripeKey);
}
