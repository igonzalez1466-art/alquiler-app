ALTER TABLE "User" ADD COLUMN "homeCity" VARCHAR(120),
ADD COLUMN "homeLat" DOUBLE PRECISION,
ADD COLUMN "homeLng" DOUBLE PRECISION;

ALTER TABLE "SzukamRequest" ADD COLUMN "city" VARCHAR(120) DEFAULT 'Wrocław',
ADD COLUMN "lat" DOUBLE PRECISION,
ADD COLUMN "lng" DOUBLE PRECISION,
ALTER COLUMN "district" TYPE VARCHAR(80);
UPDATE "SzukamRequest" SET "city" = 'Wrocław' WHERE "city" IS NULL;
ALTER TABLE "SzukamRequest" ALTER COLUMN "city" SET NOT NULL;
CREATE INDEX "SzukamRequest_city_category_startDate_idx" ON "SzukamRequest"("city", "category", "startDate");
