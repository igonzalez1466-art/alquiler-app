CREATE TYPE "MarketplaceReportTarget" AS ENUM ('USER', 'LISTING');

CREATE TABLE "MarketplaceReport" (
    "id" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "targetType" "MarketplaceReportTarget" NOT NULL,
    "targetId" TEXT NOT NULL,
    "bookingNumber" INTEGER,
    "reason" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "reviewerId" TEXT,
    "outcome" TEXT,
    "noticeSentAt" TIMESTAMP(3),
    CONSTRAINT "MarketplaceReport_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "MarketplaceReport_reporterId_createdAt_idx"
    ON "MarketplaceReport"("reporterId", "createdAt");
CREATE INDEX "MarketplaceReport_reviewedAt_createdAt_id_idx"
    ON "MarketplaceReport"("reviewedAt", "createdAt", "id");
CREATE UNIQUE INDEX "MarketplaceReport_one_open_per_reporter_target"
    ON "MarketplaceReport"("reporterId", "targetType", "targetId")
    WHERE "reviewedAt" IS NULL;