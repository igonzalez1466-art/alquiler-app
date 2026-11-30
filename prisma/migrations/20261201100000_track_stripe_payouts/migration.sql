CREATE TABLE "public"."StripePayoutSnapshot" (
    "stripeAccountId" TEXT NOT NULL,
    "payoutId" TEXT NOT NULL,
    "connected" BOOLEAN NOT NULL,
    "type" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "arrivalAt" TIMESTAMP(3),
    "failureCode" TEXT,
    "observedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StripePayoutSnapshot_pkey" PRIMARY KEY ("stripeAccountId","payoutId")
);

CREATE TABLE "public"."StripePayoutEvent" (
    "id" TEXT NOT NULL,
    "stripeAccountId" TEXT NOT NULL,
    "payoutId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StripePayoutEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StripePayoutSnapshot_stripeAccountId_type_createdAt_idx" ON "public"."StripePayoutSnapshot"("stripeAccountId", "type", "createdAt");
CREATE INDEX "StripePayoutSnapshot_connected_type_createdAt_idx" ON "public"."StripePayoutSnapshot"("connected", "type", "createdAt");
