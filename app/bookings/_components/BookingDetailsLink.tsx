"use client";

import Link from "next/link";
import { useState } from "react";

export default function BookingDetailsLink({ bookingId, label = "Zobacz szczegóły", primary = false }: { bookingId: string; label?: string; primary?: boolean }) {
  const [opening, setOpening] = useState(false);

  return <Link
    href={`/bookings/${bookingId}`}
    aria-busy={opening}
    aria-disabled={opening}
    onClick={event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      if (opening) {
        event.preventDefault();
        return;
      }
      setOpening(true);
    }}
    className={`ui-btn w-full flex-1 text-center text-xs sm:text-sm ${primary ? "ui-btn-primary" : ""}`}
  >
    {opening && <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-gray-700" />}
    {opening ? "Otwieranie…" : label}
  </Link>;
}
