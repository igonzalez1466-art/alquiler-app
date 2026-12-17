CREATE TABLE "SzukamRequest" (
    "id" TEXT NOT NULL,
    "renterId" TEXT NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "district" VARCHAR(30) NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SzukamRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SzukamRequest_renterId_fkey" FOREIGN KEY ("renterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "SzukamOffer" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "pickupFrom" VARCHAR(5) NOT NULL,
    "pickupTo" VARCHAR(5) NOT NULL,
    "rentAmountCents" INTEGER NOT NULL,
    CONSTRAINT "SzukamOffer_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SzukamOffer_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "SzukamRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SzukamOffer_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "Listing"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "SzukamRequest_startDate_createdAt_idx" ON "SzukamRequest"("startDate", "createdAt");
CREATE INDEX "SzukamRequest_renterId_idx" ON "SzukamRequest"("renterId");
CREATE UNIQUE INDEX "SzukamOffer_requestId_listingId_key" ON "SzukamOffer"("requestId", "listingId");
CREATE INDEX "SzukamOffer_listingId_idx" ON "SzukamOffer"("listingId");

ALTER TABLE "Booking" ADD COLUMN "szukamOfferId" TEXT;
CREATE UNIQUE INDEX "Booking_szukamOfferId_key" ON "Booking"("szukamOfferId");
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_szukamOfferId_fkey" FOREIGN KEY ("szukamOfferId") REFERENCES "SzukamOffer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
