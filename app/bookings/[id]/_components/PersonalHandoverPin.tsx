"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { HANDOVER_PIN_LENGTH } from "@/app/lib/personalHandover";
import type { ReceiptStage } from "@/app/lib/receiptConfirmation";
import { confirmPersonalHandoverPin, revealPersonalHandoverPin } from "../_actions/personalHandoverActions";

export default function PersonalHandoverPin({ bookingId, stage, role, locked }: {
  bookingId: string;
  stage: ReceiptStage;
  role: "receiver" | "sender";
  locked: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [limitReached, setLimitReached] = useState(false);
  const heading = stage === "DELIVERY" ? "PIN odbioru przedmiotu" : "PIN odbioru zwrotu";
  const fallback = "Nie udało się obsłużyć kodu PIN. Odśwież stronę i sprawdź stan rezerwacji.";
  return <section className="space-y-3 rounded-xl border border-slate-200 p-4 text-sm" aria-label={heading}>
    <h3 className="font-semibold">{heading}</h3>
    {locked || limitReached ? <p>Limit prób został wykorzystany. Odbiorca może potwierdzić odbiór ręcznie.</p> :
      role === "receiver" ? <>
        <p>Podaj PIN drugiej stronie dopiero podczas spotkania, gdy faktycznie odbierzesz przedmiot. Możesz też potwierdzić odbiór ręcznie. Jeśli przedmiot nie dotarł lub jest z nim problem, zgłoś problem w rezerwacji.</p>
        {pin ? <p className="font-mono text-xl tracking-widest" role="status">{pin}</p> :
          <button className="ui-btn" type="button" disabled={pending} onClick={() => startTransition(async () => {
            setError("");
            try {
              const result = await revealPersonalHandoverPin(bookingId, stage);
              if (result.pin) setPin(result.pin);
              else setError(result.error ?? fallback);
            } catch { setError(fallback); }
          })}>{pending ? "Pobieranie…" : "Pokaż mój PIN"}</button>}
      </> : <>
        <p>Wpisz kod otrzymany od odbiorcy podczas osobistego przekazania przedmiotu.</p>
        <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
          event.preventDefault();
          startTransition(async () => {
            setError("");
            try {
              const result = await confirmPersonalHandoverPin(bookingId, stage, pin);
              if (result.confirmed) {
                setPin("");
                router.refresh();
              } else if (result.locked) {
                setLimitReached(true);
              } else {
                setError(result.error ?? fallback);
              }
            } catch { setError(fallback); }
          });
        }}>
          <label className="grid gap-1">Kod PIN
            <input className="rounded-lg border border-slate-300 px-3 py-2" type="text" inputMode="numeric" autoComplete="off"
              pattern={`[0-9]{${HANDOVER_PIN_LENGTH}}`} maxLength={HANDOVER_PIN_LENGTH} required value={pin} onChange={event => setPin(event.target.value)} disabled={pending} />
          </label>
          <button className="ui-btn ui-btn-primary" disabled={pending}>{pending ? "Sprawdzanie…" : "Potwierdź kod PIN"}</button>
        </form>
      </>}
    {error && <p role="alert" className="text-rose-700">{error}</p>}
  </section>;
}
