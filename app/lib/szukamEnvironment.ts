import { createHash } from "node:crypto";

export function isSzukamEnabled() {
  if (process.env.NODE_ENV === "development" && !process.env.VERCEL) return true;
  const { VERCEL, VERCEL_ENV, SZUKAM_ISOLATED_PREVIEW, DATABASE_URL, DIRECT_URL,
    SZUKAM_DATABASE_URL_SHA256, SZUKAM_DIRECT_URL_SHA256 } = process.env;
  return VERCEL === "1" && VERCEL_ENV === "preview" && SZUKAM_ISOLATED_PREVIEW === "true" &&
    !!DATABASE_URL && !!DIRECT_URL &&
    createHash("sha256").update(DATABASE_URL).digest("hex") === SZUKAM_DATABASE_URL_SHA256 &&
    createHash("sha256").update(DIRECT_URL).digest("hex") === SZUKAM_DIRECT_URL_SHA256;
}
