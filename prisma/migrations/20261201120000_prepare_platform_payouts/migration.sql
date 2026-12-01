-- CreateTable
CREATE TABLE "public"."PlatformPayoutRequest" (
    "id" TEXT NOT NULL,
    "activeKey" TEXT,
    "status" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "closedAt" TIMESTAMP(3),
    "evidence" JSONB NOT NULL,
    "stripePayoutId" TEXT,
    "stripeAccountId" TEXT,
    "stripeDestinationId" TEXT,

    CONSTRAINT "PlatformPayoutRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."PlatformPayoutTransition" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "from" TEXT,
    "to" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "evidence" JSONB NOT NULL,

    CONSTRAINT "PlatformPayoutTransition_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlatformPayoutRequest_activeKey_key" ON "public"."PlatformPayoutRequest"("activeKey");

-- CreateIndex
CREATE UNIQUE INDEX "PlatformPayoutRequest_stripePayoutId_key" ON "public"."PlatformPayoutRequest"("stripePayoutId");

-- CreateIndex
CREATE INDEX "PlatformPayoutRequest_createdAt_idx" ON "public"."PlatformPayoutRequest"("createdAt");

-- CreateIndex
CREATE INDEX "PlatformPayoutRequest_status_createdAt_idx" ON "public"."PlatformPayoutRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "PlatformPayoutTransition_requestId_createdAt_idx" ON "public"."PlatformPayoutTransition"("requestId", "createdAt");

-- AddForeignKey
ALTER TABLE "public"."PlatformPayoutTransition" ADD CONSTRAINT "PlatformPayoutTransition_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "public"."PlatformPayoutRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

