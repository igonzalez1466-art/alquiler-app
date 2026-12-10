ALTER TABLE "Listing"
ADD COLUMN "listingTermsAcceptedById" TEXT,
ADD COLUMN "listingTermsAcceptedAt" TIMESTAMP(3),
ADD COLUMN "listingTermsAcceptedVersion" TEXT,
ADD CONSTRAINT "Listing_terms_acceptance_check" CHECK (
  ("listingTermsAcceptedById" IS NULL AND "listingTermsAcceptedAt" IS NULL AND "listingTermsAcceptedVersion" IS NULL)
  OR (
    "listingTermsAcceptedById" IS NOT NULL AND "listingTermsAcceptedById" = "userId"
    AND "listingTermsAcceptedAt" IS NOT NULL AND "listingTermsAcceptedVersion" IS NOT NULL
  )
);
