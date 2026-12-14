"use client";

import { useActionState } from "react";
import { REPORT_DESCRIPTION_MAX, REPORT_DESCRIPTION_REQUIRED, reportReasons, type ReportTarget } from "@/app/lib/marketplaceReports";
import { submitMarketplaceReport } from "./actions";

export default function ReportForm({ type, id }: { type: ReportTarget; id: string }) {
  const [result, action, pending] = useActionState(submitMarketplaceReport, {});
  if (result.reference) {
    return <p role="status" className="rounded-lg bg-emerald-50 p-4 text-emerald-900">
      {result.duplicate ? "Masz już otwarte zgłoszenie w tej sprawie." : "Zgłoszenie zostało przyjęte do weryfikacji."}
      {" "}Numer zgłoszenia: <strong>{result.reference}</strong>
    </p>;
  }
  return <form action={action} className="space-y-4">
    <input type="hidden" name="type" value={type} />
    <input type="hidden" name="id" value={id} />
    <label className="block text-sm font-medium">Powód
      <select name="reason" required defaultValue="" className="mt-1 block w-full rounded border p-2">
        <option value="" disabled>Wybierz powód</option>
        {Object.entries(reportReasons[type]).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
      </select>
    </label>
    {type === "USER" && (
      <label className="block text-sm font-medium">Numer rezerwacji (nieobowiązkowe)
        <input name="bookingNumber" inputMode="numeric" pattern="[0-9]{1,10}" maxLength={10} className="mt-1 block w-full rounded border p-2" />
      </label>
    )}
    <label className="block text-sm font-medium">Opisz, co się stało
      <textarea
        name="description"
        required
        maxLength={REPORT_DESCRIPTION_MAX}
        rows={5}
        data-required-message={REPORT_DESCRIPTION_REQUIRED}
        onInvalid={event => {
          if (event.currentTarget.validity.valueMissing) {
            event.currentTarget.setCustomValidity(REPORT_DESCRIPTION_REQUIRED);
          }
        }}
        onInput={event => event.currentTarget.setCustomValidity("")}
        className="mt-1 block w-full rounded border p-2"
      />
    </label>
    <p className="text-sm text-slate-600">Podaj szczegóły potrzebne do sprawdzenia sprawy. Nie wpisuj danych płatniczych ani numerów dokumentów.</p>
    {result.error && <p role="alert" className="text-sm text-red-700">{result.error}</p>}
    <button className="ui-btn ui-btn-primary" disabled={pending}>{pending ? "Wysyłanie…" : "Wyślij zgłoszenie"}</button>
  </form>;
}