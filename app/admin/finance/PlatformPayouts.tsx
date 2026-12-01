import type Stripe from "stripe";
import { prisma } from "@/app/lib/prisma";
import { currencyAmount } from "@/app/lib/stripeFinance";
import { payoutStatusLabel } from "@/app/account/bankPayouts";
import { openPlatformPayoutStatuses } from "@/app/lib/platformPayoutLifecycle";
import { platformPayoutAction } from "./platformPayoutActions";
import { platformCommissionReview } from "./platformPayoutPolicy";

const date = new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Warsaw" });
const display = (amount: number | null) => amount === null ? "Nieustalona" : currencyAmount(amount, "pln");
const statuses: Record<string, string> = {
  PENDING: "Do zatwierdzenia", APPROVED: "Zatwierdzony · oczekuje na rozliczenie", PROCESSING: "W trakcie",
  COMPLETED: "Zrealizowany", FAILED: "Nieudany · zwrot potwierdzony", CANCELLED: "Anulowany", REVIEW_REQUIRED: "Wymaga weryfikacji",
};
const messages: Record<string, string> = {
  requested: "Zapisano wniosek. Zatwierdzenie wymaga ponownego sprawdzenia.",
  approved: "Zapisano zatwierdzenie. Wypłata nie została zlecona.",
  canceled: "Anulowano wniosek.",
  active: "Istnieje nierozliczony wniosek lub wniosek zmienił status.",
  amount: "Podaj dodatnią kwotę PLN z maksymalnie dwoma miejscami po przecinku.",
  request_uncertain: "Nie zapisano wniosku. Brakuje pełnych i uzgodnionych danych do ustalenia bezpiecznego limitu.",
  request_zero: "Nie zapisano wniosku. Brak dostępnych środków lub prowizji do wypłaty.",
  request_limit: "Nie zapisano wniosku. Kwota przekracza bieżący limit.",
  blocked: "Nie można zatwierdzić wniosku. Sprawdź limit i powody blokady.",
  stale: "Warunki finansowe zmieniły się. Anuluj wniosek i złóż nowy po ponownej weryfikacji.",
  error: "Nie udało się zapisać zmiany.",
  review: "Wynik wymaga weryfikacji. Blokada pozostaje aktywna.",
  reconciled: "Zapisano stan wypłaty na podstawie Stripe TEST.",
  duplicate: "Ta wypłata Stripe jest już przypisana do innego wniosku.",
};

export default async function PlatformPayouts({ stripe, result }: { stripe: Stripe; result?: string }) {
  const [review, open, history] = await Promise.all([
    platformCommissionReview(prisma, stripe),
    prisma.platformPayoutRequest.findMany({ where: { status: { in: openPlatformPayoutStatuses } }, orderBy: { createdAt: "desc" } }).catch(() => null),
    prisma.platformPayoutRequest.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 25,
      include: { transitions: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } } }).catch(() => null),
  ]);
  const active = open?.[0];
  const reasons = [...review.issues];
  if (!open || !history) reasons.push("Rejestr wniosków jest niedostępny.");
  if (active) reasons.push("Inny wniosek można złożyć po zamknięciu aktywnego wniosku.");
  if (!/^ba_[A-Za-z0-9]+$/.test(process.env.STAGING_PAYOUT_DESTINATION_ID ?? "")) reasons.push("Brak zatwierdzonego rachunku bankowego platformy.");
  const saved = active?.evidence as { check?: { fingerprint?: string } } | undefined;
  const stale = active?.status === "PENDING" && saved?.check?.fingerprint !== review.evidence?.fingerprint;
  if (stale) reasons.push("Warunki wniosku zmieniły się. Wymagana jest nowa weryfikacja.");
  if (active?.status === "PENDING" && review.maximum !== null && active.amount > review.maximum) {
    reasons.push("Wnioskowana kwota przekracza bieżący limit.");
  }
  const canApprove = active?.status === "PENDING" && open?.length === 1 && !!history && !stale && review.maximum !== null &&
    /^ba_[A-Za-z0-9]+$/.test(process.env.STAGING_PAYOUT_DESTINATION_ID ?? "") &&
    active.amount <= review.maximum && !review.issues.length;
  const canRequest = review.evidence !== null && review.maximum !== null && review.maximum > 0 && !review.issues.length;

  return <section aria-labelledby="platform-payouts-title" className="space-y-5">
    <h3 id="platform-payouts-title" className="text-lg font-semibold">Wypłaty MojaSzafa</h3>
    <p className="text-sm">Stripe TEST · PLN. Zatwierdzenie zapisuje decyzję administratora. Wypłatę w Stripe Dashboard trzeba zlecić i uzgodnić ręcznie.</p>
    {result && Object.hasOwn(messages, result) && <p role="status" className="rounded border p-3">{messages[result]}</p>}
    <dl className="grid gap-3 rounded border p-4 sm:grid-cols-2">
      {([
        ["Bezpieczna nadwyżka środków", review.excess],
        ["Uzgodnione prowizje netto pozostałe do wypłaty", review.net],
        ["Maksymalna kwota do zatwierdzenia", review.maximum],
        ["Kwota wniosku", active?.amount ?? null],
      ] as const).map(([label, amount]) => <div key={label}><dt>{label}</dt><dd className="font-semibold">{display(amount)}</dd></div>)}
    </dl>
    {!!reasons.length && <div role="status" className="rounded border border-amber-300 p-3 text-sm">
      <h4 className="font-semibold">Powody blokady</h4>
      <ul className="list-disc pl-5">{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
    </div>}
    {open?.length === 0 && history && <form action={platformPayoutAction} className="flex flex-wrap items-end gap-3">
      <label className="grid gap-1">Kwota wniosku w PLN<input className="rounded border p-2" name="amount" inputMode="decimal" required disabled={!canRequest} /></label>
      <button className="rounded border px-3 py-2 disabled:opacity-50" name="intent" value="request" disabled={!canRequest}>Zapisz wniosek</button>
    </form>}
    {open?.map(row => <section key={row.id} className="space-y-3 rounded border p-3">
      <h4 className="font-semibold">{row.id} · {currencyAmount(row.amount, row.currency)} · {statuses[row.status]}</h4>
      {row.status === "PENDING" ? <form action={platformPayoutAction} className="flex flex-wrap gap-3">
        <input type="hidden" name="requestId" value={row.id} />
        <button className="rounded border px-3 py-2 disabled:opacity-50" name="intent" value="approve" disabled={!canApprove}>Zatwierdź wniosek</button>
        <button className="rounded border px-3 py-2" name="intent" value="cancel">Anuluj wniosek</button>
      </form> : <>
        <form action={platformPayoutAction} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="requestId" value={row.id} />
          <label className="grid gap-1">Stripe Payout ID<input name="payoutId" className="rounded border p-2" required defaultValue={row.stripePayoutId ?? ""} readOnly={!!row.stripePayoutId} /></label>
          <button className="rounded border px-3 py-2" name="intent" value="reconcile">Uzgodnij wypłatę</button>
        </form>
        {!row.stripePayoutId && <form action={platformPayoutAction} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="requestId" value={row.id} />
          <label><input name="notExecuted" value="yes" type="checkbox" required /> Potwierdzam, że nie zlecono wypłaty w Stripe.</label>
          <button className="rounded border px-3 py-2" name="intent" value="cancel">Sprawdź i anuluj</button>
        </form>}
      </>}
    </section>)}
    <section className="space-y-2"><h4 className="font-semibold">Historia wniosków</h4>
      {!history ? <p>Dane niedostępne.</p> : !history.length ? <p>Brak wniosków.</p> : <ul className="divide-y rounded border p-3 text-sm">
        {history.map(row => <li key={row.id} className="py-2">
          <p>{date.format(row.createdAt)} · {currencyAmount(row.amount, row.currency)} · {statuses[row.status] ?? row.status}</p>
          <p>Wniosek {row.id} · Złożony przez {row.requestedById}</p>
          {row.approvedAt && <p>Zatwierdzono: {date.format(row.approvedAt)} · Administrator: {row.approvedById}</p>}
          {row.stripePayoutId && <p>Stripe Payout: {row.stripePayoutId}</p>}
          {row.closedAt && <p>Zamknięto: {date.format(row.closedAt)} · Aktor: {row.closedById}</p>}
          <details><summary>Dowód uzgodnienia</summary><pre className="overflow-auto whitespace-pre-wrap">{JSON.stringify(row.evidence, null, 2)}</pre></details>
          <details><summary>Zmiany statusu</summary><ul>{row.transitions.map(change => <li key={change.id}>
            {date.format(change.createdAt)} · {change.actor} · {change.from ? `${statuses[change.from]} → ` : ""}{statuses[change.to]}
            <pre className="whitespace-pre-wrap">{JSON.stringify(change.evidence, null, 2)}</pre>
          </li>)}</ul></details>
        </li>)}
      </ul>}
    </section>
    <section className="space-y-2"><h4 className="font-semibold">Ostatnie wypłaty platformy w Stripe</h4>
      {!review.payouts ? <p>Dane niedostępne.</p> : !review.payouts.length ? <p>Brak wypłat platformy.</p> :
        <ul className="divide-y rounded border p-3 text-sm">{review.payouts.map(row => <li key={row.id} className="py-2">
          {date.format(row.created * 1000)} · {currencyAmount(row.amount, row.currency)} · {payoutStatusLabel(row.status)} · {row.id}
        </li>)}</ul>}
    </section>
  </section>;
}
