-- New accounts have no email verification timestamp until they confirm their email.
ALTER TABLE "User" ALTER COLUMN "emailVerified" DROP NOT NULL;
