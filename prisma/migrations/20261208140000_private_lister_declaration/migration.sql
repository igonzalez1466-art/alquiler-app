ALTER TABLE "Listing"
ADD COLUMN "privateListerDeclaredAt" TIMESTAMP(3),
ADD COLUMN "privateListerDeclaredById" TEXT,
ADD COLUMN "privateListerDeclarationVersion" TEXT,
ADD CONSTRAINT "Listing_private_lister_declaration_check" CHECK (
    ("privateListerDeclaredAt" IS NULL AND "privateListerDeclaredById" IS NULL AND "privateListerDeclarationVersion" IS NULL)
    OR (
        "privateListerDeclaredAt" IS NOT NULL AND "privateListerDeclaredById" IS NOT NULL
        AND "privateListerDeclaredById" = "userId" AND "privateListerDeclarationVersion" IS NOT NULL
        AND length("privateListerDeclarationVersion") > 0 AND NOT "isDraft"
    )
);
