ALTER TABLE "Listing" ADD COLUMN "category" TEXT NOT NULL DEFAULT 'FASHION', ADD COLUMN "itemType" TEXT, ADD COLUMN "model" TEXT, ADD COLUMN "specifications" TEXT, ADD COLUMN "dimensions" TEXT;
CREATE INDEX "Listing_category_itemType_idx" ON "Listing"("category", "itemType");
