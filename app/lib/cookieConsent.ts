export const CONSENT_STORAGE_KEY = "cookie-consent-v2";
export const CONSENT_CHANGE_EVENT = "cookie-consent-changed";

export type CookieConsent = {
  status: "accepted" | "rejected" | "custom";
  analytics: boolean;
  marketing: boolean;
};

export function readCookieConsent(): CookieConsent | null {
  try {
    const saved = JSON.parse(localStorage.getItem(CONSENT_STORAGE_KEY) ?? "null");
    if (!saved || !["accepted", "rejected", "custom"].includes(saved.status)) return null;
    return { status: saved.status, analytics: saved.analytics === true, marketing: saved.marketing === true };
  } catch {
    return null;
  }
}

export function applyAnalyticsConsent(allowed: boolean) {
  const measurementId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;
  if (measurementId) {
    // gtag checks this flag before collecting or writing cookies, even after it has loaded.
    Object.assign(window, { [`ga-disable-${measurementId}`]: !allowed });
  }
  if (allowed) return;

  const cookieNames = document.cookie.split(";").map(cookie => cookie.trim().split("=")[0])
    .filter(name => /^_ga(?:_[\w-]+)?$/.test(name));
  // Google uses Path=/ and can choose a parent domain. Expire both scoped and host-only cookies.
  const labels = location.hostname.split(".");
  const domains = labels.map((_, index) => labels.slice(index).join("."));
  for (const name of cookieNames) {
    const expired = `${name}=; Max-Age=0; Path=/`;
    document.cookie = expired;
    for (const domain of domains) document.cookie = `${expired}; Domain=${domain}`;
  }
}

export function saveCookieConsent(consent: CookieConsent) {
  applyAnalyticsConsent(consent.analytics);
  localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(consent));
  window.dispatchEvent(new Event(CONSENT_CHANGE_EVENT));
}
