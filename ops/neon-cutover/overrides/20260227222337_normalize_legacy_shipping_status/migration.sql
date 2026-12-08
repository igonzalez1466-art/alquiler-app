UPDATE "public"."Booking" SET "shippingStatus" = 'PENDING' WHERE "shippingStatus"::text = 'RETURN_PENDING';
UPDATE "public"."Booking" SET "shippingStatus" = 'DELIVERED' WHERE "shippingStatus"::text = 'RETURNED';
UPDATE "public"."Booking" SET "returnStatus" = 'PENDING' WHERE "returnStatus"::text = 'RETURN_PENDING';
UPDATE "public"."Booking" SET "returnStatus" = 'DELIVERED' WHERE "returnStatus"::text = 'RETURNED';
