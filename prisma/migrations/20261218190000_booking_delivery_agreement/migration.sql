ALTER TYPE "MetodoEnvio" ADD VALUE 'BOTH';
CREATE TYPE "BookingDeliveryMethod" AS ENUM ('PERSONAL', 'INPOST');
ALTER TABLE "Booking" ADD COLUMN "agreedDeliveryMethod" "BookingDeliveryMethod", ADD COLUMN "deliveryExceptionRequested" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "deliveryExceptionAcceptedAt" TIMESTAMP(3), ADD COLUMN "deliveryExceptionAcceptedById" TEXT;
