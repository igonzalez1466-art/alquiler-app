"use client";

import { useEffect, useState } from "react";
import Script from "next/script";
import { applyAnalyticsConsent, CONSENT_CHANGE_EVENT, CONSENT_STORAGE_KEY, readCookieConsent } from "@/app/lib/cookieConsent";

export default function AnalyticsLoader() {
  const [allowed, setAllowed] = useState(false);

  const gaId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;

  useEffect(() => {
    const update = () => {
      const analytics = readCookieConsent()?.analytics === true;
      applyAnalyticsConsent(analytics);
      setAllowed(analytics);
    };
    const syncTab = (event: StorageEvent) => {
      if (event.key === null || event.key === CONSENT_STORAGE_KEY) update();
    };
    update();
    window.addEventListener(CONSENT_CHANGE_EVENT, update);
    window.addEventListener("storage", syncTab);
    return () => {
      window.removeEventListener(CONSENT_CHANGE_EVENT, update);
      window.removeEventListener("storage", syncTab);
    };
  }, []);

  if (!allowed || !gaId) {
    return null;
  }

  return (
    <>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`}
        strategy="afterInteractive"
      />

      <Script id="google-analytics" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];

          function gtag() {
            window.dataLayer.push(arguments);
          }

          gtag('js', new Date());
          gtag('config', '${gaId}');
        `}
      </Script>
    </>
  );
}
