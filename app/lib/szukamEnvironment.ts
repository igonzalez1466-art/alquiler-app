import { createHash } from "node:crypto";

function hasSzukamPreviewConnections() {
  const { VERCEL, VERCEL_ENV, DATABASE_URL, DIRECT_URL,
    SZUKAM_DATABASE_URL_SHA256, SZUKAM_DIRECT_URL_SHA256 } = process.env;
  return VERCEL === "1" && VERCEL_ENV === "preview" &&
    !!DATABASE_URL && !!DIRECT_URL &&
    createHash("sha256").update(DATABASE_URL).digest("hex") === SZUKAM_DATABASE_URL_SHA256 &&
    createHash("sha256").update(DIRECT_URL).digest("hex") === SZUKAM_DIRECT_URL_SHA256;
}

export function isSzukamStagingEnabled() {
  return hasSzukamPreviewConnections() && process.env.SZUKAM_STAGING_ENABLED === "true" &&
    process.env.VERCEL_GIT_COMMIT_REF === "staging" &&
    process.env.APP_URL?.replace(/\/$/, "") === "https://stagingmojaszafa.eu";
}

export function isSzukamEnabled() {
  if (process.env.NODE_ENV === "development" && !process.env.VERCEL) return true;
  return isSzukamStagingEnabled() ||
    (hasSzukamPreviewConnections() && process.env.SZUKAM_ISOLATED_PREVIEW === "true");
}
