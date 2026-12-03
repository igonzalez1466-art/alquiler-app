CREATE TABLE "StripeDispute" (
  "id" TEXT PRIMARY KEY,
  "bookingId" TEXT NOT NULL REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "chargeId" TEXT NOT NULL,
  "paymentIntentId" TEXT NOT NULL,
  "amountCents" INTEGER NOT NULL,
  "currency" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "openedAt" TIMESTAMP(3) NOT NULL,
  "latestEventAt" TIMESTAMP(3) NOT NULL,
  "closedAt" TIMESTAMP(3),
  "responseDueAt" TIMESTAMP(3)
);
CREATE INDEX "StripeDispute_bookingId_status_idx" ON "StripeDispute"("bookingId", "status");
CREATE INDEX "StripeDispute_latestEventAt_idx" ON "StripeDispute"("latestEventAt");

CREATE TABLE "StripeDisputeNotice" (
  "id" TEXT PRIMARY KEY,
  "disputeId" TEXT NOT NULL REFERENCES "StripeDispute"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "recipient" TEXT NOT NULL,
  "attemptedAt" TIMESTAMP(3),
  "sentAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "StripeDisputeNotice_disputeId_recipient_key" ON "StripeDisputeNotice"("disputeId", "recipient");
