UPDATE "public"."Booking" AS b
SET "ownerId" = l."userId"
FROM "public"."Listing" AS l
WHERE l.id = b."listingId" AND b."ownerId" IS NULL;
