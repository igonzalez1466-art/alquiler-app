import { createHash } from "node:crypto";
import { NextResponse } from "next/server";

export function checkPreviewCancellation(bookingNumber: string | null) {
  if (process.env.VERCEL_ENV !== "preview") return;

  const isStagingBranch = process.env.VERCEL_GIT_COMMIT_REF === "staging";
  const isStagingUrl =
    process.env.APP_URL?.replace(/\/$/, "") === "https://stagingmojaszafa.eu";

  if (!isStagingBranch && !isStagingUrl) {
    if (bookingNumber === null) {
      return NextResponse.json(
        { error: "Provide bookingNumber for a Preview test" },
        { status: 400 }
      );
    }
    return;
  }

  const databaseUrl = process.env.DATABASE_URL;
  const approvedDatabaseHash = process.env.STAGING_CRON_DATABASE_URL_SHA256;
  const stripeKey = process.env.STRIPE_SECRET_KEY;

  if (
    !isStagingBranch ||
    !isStagingUrl ||
    !databaseUrl ||
    !approvedDatabaseHash ||
    createHash("sha256").update(databaseUrl).digest("hex") !== approvedDatabaseHash ||
    !stripeKey ||
    !/^(sk|rk)_test_[A-Za-z0-9]+$/.test(stripeKey)
  ) {
    return NextResponse.json(
      { error: "Staging cancellation job configuration is invalid" },
      { status: 503 }
    );
  }
}
