ALTER TABLE "Listing"
    ADD COLUMN "moderationBlockedAt" TIMESTAMP(3),
    ADD COLUMN "moderationBlockedById" TEXT,
    ADD COLUMN "moderationBlockReason" TEXT;

ALTER TABLE "User"
    ADD COLUMN "marketplaceSuspendedAt" TIMESTAMP(3),
    ADD COLUMN "marketplaceSuspendedById" TEXT,
    ADD COLUMN "marketplaceSuspensionReason" TEXT;
