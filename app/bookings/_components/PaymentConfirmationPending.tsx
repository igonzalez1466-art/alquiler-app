"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export default function PaymentConfirmationPending() {
  const router = useRouter();
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    const interval = window.setInterval(() => router.refresh(), 4_000);
    const timeout = window.setTimeout(() => {
      window.clearInterval(interval);
      setTimedOut(true);
    }, 60_000);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(timeout);
    };
  }, [router]);

  return (
    <div className="text-xs text-amber-800">
      <span role="status">{timedOut ? "Potwierdzenie płatności trwa dłużej niż zwykle." : "Trwa potwierdzanie płatności…"}</span>
      {timedOut && <button type="button" onClick={() => router.refresh()} className="ml-2 underline">Odśwież status</button>}
    </div>
  );
}
