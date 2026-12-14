const production = "https://mojaszafa.com";
const staging = "https://stagingmojaszafa.eu";
const qaPayout = "https://mojaszafa-qa-payout-git-staging-inigos-projects-7b8237e1.vercel.app";

export function authEmailOrigin() {
  const { VERCEL_ENV, NEXTAUTH_URL, APP_URL, NEXT_PUBLIC_BASE_URL } = process.env;
  if (VERCEL_ENV === "production") return production;
  if (VERCEL_ENV === "preview") {
    const authOrigin = NEXTAUTH_URL?.replace(/\/$/, "");
    // QA PAYOUT shares APP_URL with STAGING, but has its own authentication alias.
    if (authOrigin === qaPayout || authOrigin === staging) return authOrigin;
    throw new Error("Unrecognized Preview authentication origin");
  }

  const origin = new URL(NEXTAUTH_URL || APP_URL || NEXT_PUBLIC_BASE_URL || "http://localhost:3000");
  if ((origin.protocol === "http:" || origin.protocol === "https:") &&
    ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname) &&
    !origin.username && !origin.password) return origin.origin;
  throw new Error("Unrecognized local authentication origin");
}

export function authEmailLink(pathname: "/verify-email" | "/reset-password", params: Record<string, string>) {
  const url = new URL(pathname, authEmailOrigin());
  url.search = new URLSearchParams(params).toString();
  return url.href;
}
