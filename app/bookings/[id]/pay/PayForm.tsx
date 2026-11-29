"use client";
import { userMessage } from "@/app/lib/userMessage";
import { paymentReturnUrl } from "@/app/lib/bookingDisplayStatus";

import { useState } from "react";
import { loadStripe } from "@stripe/stripe-js";
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";

const stripePromise = loadStripe(
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!
);

function InnerPayForm({ bookingId, hasDeposit }: { bookingId: string; hasDeposit: boolean }) {
  const stripe = useStripe();
  const elements = useElements();

  const [error, setError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  async function handleSubmit() {
    if (!stripe || !elements) return;

    setProcessing(true);
    setError(null);

    try {
      const result = await stripe.confirmPayment({ elements, redirect: "if_required" });
      if (result.error) throw new Error(result.error.message);
      window.location.assign(paymentReturnUrl(bookingId));
    } catch (cause) {
      setProcessing(false);
      setError(userMessage(cause, "Nie udało się dokonać płatności. Sprawdź dane płatności i spróbuj ponownie."));
    }
  }

  return (
    <div className="max-w-md">
      <h2 className="text-lg font-semibold mb-2">Zapłać za rezerwację</h2>
      <p className="text-sm text-gray-600 mb-4">
        {hasDeposit ? "Ta kwota obejmuje koszt wynajmu oraz kaucję zwrotną." : "Ta kwota obejmuje koszt wynajmu."}
      </p>

      <PaymentElement />

      <button
        type="button"
        className="mt-4 px-4 py-2 rounded bg-black text-white disabled:opacity-50"
        disabled={!stripe || !elements || processing}
        onClick={handleSubmit}
      >
        {processing ? "Przetwarzanie..." : "Zapłać teraz"}
      </button>

      {error && <p className="mt-2 text-red-600">{error}</p>}
    </div>
  );
}

export default function PayForm({ bookingId, clientSecret, hasDeposit }: { bookingId: string; clientSecret: string; hasDeposit: boolean }) {
  return (
    <Elements stripe={stripePromise} options={{ clientSecret, locale: "pl" }}>
      <InnerPayForm bookingId={bookingId} hasDeposit={hasDeposit} />
    </Elements>
  );
}
