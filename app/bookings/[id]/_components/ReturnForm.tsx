"use client";
import { userMessage } from "@/app/lib/userMessage";

import { useRef, useState } from "react";
import ShippingMethodFields from "./ShippingMethodFields";
import { updateReturnAction } from "../_actions/updateReturnAction";
import { announceBookingAction } from "@/app/lib/bookingActionFeedback";

type Props = {
  personalOnly?: boolean;
  inpostOnly?: boolean;
  bookingId: string;
  locked: boolean; // true si zwrot zakończony (CONFIRMED / AUTO_CONFIRMED)
  initial: {
    returnStatus: string;
    returnCarrier: string | null;
    returnTrackingNumber: string | null;
  };
};

export default function ReturnForm({ bookingId, locked, initial, personalOnly, inpostOnly }: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);

  const disabled = locked || initial.returnStatus === "SHIPPED" || loading;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || submitting.current) return;
        const formData = new FormData(event.currentTarget);
        submitting.current = true;
        setLoading(true);
        setError("");
        void (async () => {
          try {
            await updateReturnAction(formData);
            announceBookingAction(bookingId, "Zapisano zwrot przedmiotu. Teraz właściciel potwierdza odbiór.");
            window.history.replaceState(window.history.state, "", "#return-section");
            window.location.reload();
          } catch (cause) {
            setError(userMessage(cause, "Nie udało się zapisać. Spróbuj ponownie."));
            submitting.current = false;
            setLoading(false);
          }
        })();
      }}
      className="space-y-3"
    >
      <input type="hidden" name="bookingId" value={bookingId} />

      <input type="hidden" name="returnStatus" value="SHIPPED" />
      <ShippingMethodFields
        key={JSON.stringify([initial.returnCarrier, initial.returnTrackingNumber])}
        initialCarrier={initial.returnCarrier}
        initialTracking={initial.returnTrackingNumber}
        trackingName="returnTrackingNumber"
        personalOnly={personalOnly}
        inpostOnly={inpostOnly}
        disabled={disabled}
      />

      <p className="text-sm text-gray-600">Zapisz zwrot po nadaniu przesyłki lub osobistym przekazaniu przedmiotu.</p>
      <button
        type="submit"
        disabled={disabled}
        className="ui-btn ui-btn-primary disabled:cursor-wait"
      >
        {loading && <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
        {loading ? "Zapisywanie…" : "Przedmiot zwrócony"}
      </button>
      {loading && <p role="status" aria-live="polite" className="text-sm text-gray-600">Zapisywanie i odświeżanie danych zwrotu…</p>}
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    </form>
  );
}
