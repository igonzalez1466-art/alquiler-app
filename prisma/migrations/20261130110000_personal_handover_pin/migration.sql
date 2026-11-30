CREATE TYPE "ReceiptMethod" AS ENUM ('MANUAL', 'PIN');

ALTER TABLE "Booking"
  ADD COLUMN "deliveryReceiptActorId" TEXT,
  ADD COLUMN "deliveryReceiptMethod" "ReceiptMethod",
  ADD COLUMN "deliveryPinAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "returnReceiptActorId" TEXT,
  ADD COLUMN "returnReceiptMethod" "ReceiptMethod",
  ADD COLUMN "returnPinAttempts" INTEGER NOT NULL DEFAULT 0;
