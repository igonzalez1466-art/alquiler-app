ALTER TABLE "Incident"
  ADD COLUMN "carrierRelated" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "carrierClaimNumber" VARCHAR(120),
  ADD CONSTRAINT "Incident_carrier_claim_requires_flag"
    CHECK ("carrierClaimNumber" IS NULL OR "carrierRelated");
