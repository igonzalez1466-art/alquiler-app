ALTER TABLE "SzukamRequest" ADD COLUMN "category" TEXT;
ALTER TABLE "SzukamRequest" ADD CONSTRAINT "SzukamRequest_category_check" CHECK ("category" IN ('FASHION', 'HOME', 'SPORT'));
CREATE INDEX "SzukamRequest_category_district_startDate_idx" ON "SzukamRequest"("category", "district", "startDate");
