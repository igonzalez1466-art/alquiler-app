ALTER TABLE "public"."Booking"
  ADD COLUMN IF NOT EXISTS "depositDecisionAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "depositDecisionById" TEXT;
