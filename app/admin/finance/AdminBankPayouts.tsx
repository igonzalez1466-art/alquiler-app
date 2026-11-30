import Link from "next/link";
import type Stripe from "stripe";
import { prisma } from "@/app/lib/prisma";
import { currencyAmount } from "@/app/lib/stripeFinance";
import { payoutFailureReason, payoutStatusLabel } from "@/app/account/bankPayouts";
import { payoutTrackingDifferences, readTrackedPayouts } from "@/app/lib/payoutTracking";
import {
  isBookingMovement, listAdminBankPayouts, maskedPayoutBank, movementLabel, payoutBookingReferences,
  payoutBookingSelect, payoutPageSize, payoutRowBooking, payoutStatuses, payoutTotals, readAdminPendingBalance, readPayoutMovements, stripeId,
} from "./payoutReconciliation";

type Filters = { scope?: string; status?: string; page?: string; payout?: string };
const date = new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeZone: "Europe/Warsaw" });
const displayDate = (time: number) => time > 0 ? date.format(time * 1000) : "Brak daty";
const unavailable = "Dane niedostępne";
const movementStatus = (status: string) => status === "available" ? "Dostępny" : status === "pending" ? "Oczekujący" : unavailable;

export default async function AdminBankPayouts({ stripe, days, filters }: { stripe: Stripe; days: number | null; filters: Filters }) {
  const owners = await prisma.user.findMany({
    where: { stripeAccountId: { not: null } }, orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true, email: true, stripeAccountId: true },
  }).catch(() => null);
  const scope = filters.scope || "platform";
  const owner = owners?.find(row => row.id === scope && row.stripeAccountId);
  const status = payoutStatuses.find(value => value === filters.status) ?? "";
  const account = owner?.stripeAccountId ?? null;
  const [result, pending] = scope === "platform" || owner ? await Promise.all([
    listAdminBankPayouts(stripe, account, days, status), readAdminPendingBalance(stripe, account),
  ]) : [null, null];
  const pages = Math.ceil((result?.rows.length ?? 0) / payoutPageSize);
  const requestedPage = Number(filters.page);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, pages || 1) : 1;
  const visible = result?.rows.slice((page - 1) * payoutPageSize, page * payoutPageSize) ?? [];
  const trackingScope = owner?.stripeAccountId ? { stripeAccountId: owner.stripeAccountId, connected: true as const }
    : scope === "platform" ? { connected: false as const } : null;
  const [tracked, recent] = trackingScope ? await Promise.all([
    readTrackedPayouts(prisma, trackingScope, result ? visible.map(row => row.id) : undefined),
    result?.complete && !status && days === null && page === 1 ? readTrackedPayouts(prisma, trackingScope) : null,
  ]) : [null, null];
  const trackedById = new Map(tracked?.map(row => [row.payoutId, row]));
  const missing = recent?.filter(row => !result?.rows.some(payout => payout.id === row.payoutId)) ?? [];
  const fallback = !result ? tracked?.filter(row => (!status || row.status === status) &&
    (days === null || row.createdAt.getTime() >= Date.now() - days * 86400000)) ?? [] : [];
  const selected = visible.find(row => row.id === filters.payout);
  const movements = selected ? await readPayoutMovements(stripe, account, selected) : null;
  const refs = movements?.state === "matched" ? [...new Set(movements.rows.flatMap(row => payoutBookingReferences(row, Boolean(owner))))] : [];
  const bookings = !refs.length ? [] : await prisma.booking.findMany({
    where: {
      ...(owner ? { ownerId: owner.id } : {}),
      OR: [{ ownerTransferId: { in: refs } }, { depositTransferId: { in: refs } }, ...(!owner ? [
        { paymentRef: { in: refs } }, { depositPaymentIntentId: { in: refs } },
        { depositChargeId: { in: refs } }, { depositRefundId: { in: refs } },
      ] : [])],
    }, select: payoutBookingSelect,
  }).catch(() => null);
  const label = owner ? owner.name || owner.email || owner.id : "Platforma MojaSzafa";
  const url = (target: number, payout?: string) => "/admin/finance?" + new URLSearchParams({
    tab: "payouts", scope, status, days: days === null ? "all" : String(days), page: String(target), ...(payout ? { payout } : {}),
  });
  const totals = result?.complete ? payoutTotals(result.rows) : null;
  const rows = movements?.rows.map(row => ({ row, booking: bookings && payoutRowBooking(row, bookings, Boolean(owner)) })) ?? [];
  const unmatched = movements?.state === "matched" && bookings !== null ? rows.reduce((sum, item) =>
    sum + (isBookingMovement(item.row.type) && !item.booking ? item.row.net : 0), 0) : null;

  return <section aria-labelledby="admin-payouts-title" className="space-y-4">
    <h3 id="admin-payouts-title" className="text-lg font-semibold">Wypłaty bankowe</h3>
    <p className="text-sm text-slate-600">Stripe TEST. Wypłata bankowa przenosi środki z salda Stripe na rachunek bankowy. Transfery za wynajem zasilają saldo Stripe właściciela. Wypłaty nie stanowią przychodu ani prowizji MojaSzafa.</p>
    <form method="get" className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="tab" value="payouts" />
      <label className="grid gap-1">Konto<select name="scope" defaultValue={scope} className="rounded border p-2">
        <option value="platform">Platforma MojaSzafa</option>
        {scope !== "platform" && !owner && <option value={scope}>Konto niedostępne</option>}
        {owners?.map(row => <option value={row.id} key={row.id}>{row.name && row.email ? `${row.name} (${row.email})` : row.name || row.email || row.id}</option>)}
      </select></label>
      <label className="grid gap-1">Status<select name="status" defaultValue={status} className="rounded border p-2">
        <option value="">Wszystkie</option>{payoutStatuses.map(value => <option value={value} key={value}>{payoutStatusLabel(value)}</option>)}
      </select></label>
      <label className="grid gap-1">Okres<select name="days" defaultValue={days === null ? "all" : String(days)} className="rounded border p-2">
        <option value="7">Ostatnie 7 dni</option><option value="30">Ostatnie 30 dni</option>
        <option value="90">Ostatnie 90 dni</option><option value="all">Cała historia</option>
      </select></label>
      <button className="rounded border px-3 py-2">Pokaż</button>
    </form>
    {!owners && <p role="alert">Lista właścicieli jest niedostępna.</p>}
    {tracked === null && <p className="text-sm">Dziennik zdarzeń wypłat jest niedostępny.</p>}
    {!!missing.length && <p role="status" className="text-sm text-amber-800">Wypłaty zapisane przez webhook bez bieżącego wpisu Stripe: {missing.map(row => row.payoutId).join(", ")}.</p>}
    <div className="text-sm">
      <p>Aktualne saldo oczekujące w Stripe: {pending ? pending.amounts.map(row => currencyAmount(row.amount, row.currency)).join(" · ") || "Brak pozycji salda" : unavailable}</p>
      {pending?.breakdown.map(group => <details key={group.currency}>
        <summary>Skład ujemnego salda oczekującego · {group.currency.toUpperCase()}</summary>
        {group.entries ? <ul>{group.entries.map(row => <li key={row.id}>
          {row.type === "payout" ? "Obciążenie wypłaty bankowej" : movementLabel(row)} · {currencyAmount(row.net, row.currency)} · {displayDate(row.created)}
        </li>)}</ul> : <p>Ruchy Stripe nie potwierdzają pełnego składu salda.</p>}
      </details>)}
    </div>
    {!result ? <>
      <p role="alert">Nie udało się odczytać wypłat dla wybranego konta.</p>
      {!!fallback.length && <section className="space-y-2 rounded border p-3 text-sm">
        <h4 className="font-semibold">Ostatnie zapisy webhooka · bez bieżącego potwierdzenia Stripe</h4>
        <ul>{fallback.map(row => <li key={row.payoutId}>
          {row.payoutId} · {currencyAmount(row.amount, row.currency)} · {payoutStatusLabel(row.status)} · {displayDate(row.createdAt.getTime() / 1000)}
          {row.status === "failed" && ` · ${payoutFailureReason(row.failureCode)}`}
        </li>)}</ul>
      </section>}
    </> : <>
      {!result.complete && <p role="alert">Dane obejmują maksymalnie 500 operacji Stripe. Zawęź okres, aby obliczyć sumy.</p>}
      {!!totals?.length && <div>
        <h4 className="font-semibold">Sumy według statusu i waluty</h4>
        <p className="text-sm">Kwoty zleconych wypłat. Ruchy zwrotne, cofnięcia i opłaty są pokazane oddzielnie.</p>
        <ul className="text-sm">{totals.map(total => <li key={`${total.status}:${total.currency}`}>
          {payoutStatusLabel(total.status)} · {total.currency.toUpperCase()} · {currencyAmount(total.amount, total.currency)} ({total.count})
        </li>)}</ul>
      </div>}
      {!visible.length && <p>{result.complete ? "Brak wypłat bankowych dla wybranych filtrów." : "Brak wypłat spełniających filtry w pobranej części historii."}</p>}
      <div className="space-y-3">{visible.map(payout => {
        const local = trackedById.get(payout.id);
        const differences = local ? payoutTrackingDifferences(local, { ...payout, arrival: payout.arrival_date,
          failureCode: payout.status === "failed" ? payout.failure_code : null }) : [];
        return <article key={payout.id} className="space-y-2 rounded border p-3 text-sm">
        <h4 className="font-semibold">{currencyAmount(payout.amount, payout.currency)} · {payout.currency.toUpperCase()} · Status wypłaty: {payoutStatusLabel(payout.status)}</h4>
        <p>{label} · Rachunek: {maskedPayoutBank(payout.destination) ?? unavailable}</p>
        <p>Zlecono: {displayDate(payout.created)} · Przewidywana data wpływu: {displayDate(payout.arrival_date)}</p>
        {!!differences.length && local && <p role="status" className="text-amber-800">Różnica względem zapisu webhooka ({differences.join(", ")}). Zapis: {payoutStatusLabel(local.status)} · {currencyAmount(local.amount, local.currency)}.</p>}
        {payout.status === "failed" && <p className="text-rose-700">Powód: {payoutFailureReason(payout.failure_code)}{payout.failure_code && /^[a-z_]+$/.test(payout.failure_code) ? ` (${payout.failure_code})` : ""}</p>}
        {payout.original_payout && <p>Cofnięcie wypłaty: {stripeId(payout.original_payout)}</p>}
        {payout.reversed_by && <p>Wypłata cofnięta przez: {stripeId(payout.reversed_by)}</p>}
        {payout.id !== selected?.id ? <Link prefetch={false} href={url(page, payout.id)} className="underline">Pokaż ruchy i uzgodnienie</Link> : <>
          <Link prefetch={false} href={url(page)} className="underline">Ukryj ruchy</Link>
          <p>Identyfikator Stripe: {payout.id}</p>
          {movements?.state === "matched" ? <p>Kwota wypłaty uzgodniona z ruchami salda Stripe.</p> :
            <p role="status">{movements?.state === "not_supported" ? "Stripe nie udostępnia potwierdzonego zestawu ruchów dla tej wypłaty." :
              movements?.state === "mismatch" ? "Ruchy Stripe nie potwierdzają kwoty wypłaty." : "Nie udało się pobrać pełnego uzgodnienia ze Stripe."}</p>}
          {movements?.gap != null && movements.gap !== 0 && <p>Różnica w uzgodnieniu: {currencyAmount(movements.gap, payout.currency)}</p>}
          {movements?.state !== "matched" && <p>Kwota wypłaty bez potwierdzonego uzgodnienia: {currencyAmount(payout.amount, payout.currency)}</p>}
          {unmatched != null && unmatched !== 0 && <p>Ruchy bez powiązania z rezerwacją (netto): {currencyAmount(unmatched, payout.currency)}</p>}
          {bookings === null && <p role="alert">Nie udało się sprawdzić powiązań z rezerwacjami.</p>}
          {movements?.debit && <p>Obciążenie salda Stripe: {currencyAmount(movements.debit.net, movements.debit.currency)} · Status ruchu: {movementStatus(movements.debit.status)}</p>}
          {!!rows.length && <ul className="divide-y border-t">{rows.map(({ row, booking }) => <li key={row.id} className="py-2">
            {movementLabel(row)} ({row.type}) · {displayDate(row.created)} · Brutto {currencyAmount(row.amount, row.currency)} · Opłata {currencyAmount(row.fee, row.currency)} · Netto {currencyAmount(row.net, row.currency)} · Status ruchu: {movementStatus(row.status)}
            {booking ? ` · Rezerwacja #${booking}` : isBookingMovement(row.type) ? " · Brak potwierdzonego powiązania z rezerwacją" : ""}
          </li>)}</ul>}
          {(payout.status === "failed" || payout.status === "canceled" || payout.failure_balance_transaction) &&
            <p>{movements?.returned ? `Zwrot na saldo Stripe: ${currencyAmount(movements.returned.net, movements.returned.currency)} · ${movements.returned.status === "available" ? "Dostępny" : "Oczekujący"}` :
              movements?.returnUnverified ? "Nie udało się potwierdzić ruchu zwrotnego na saldo Stripe." : "Stripe nie wskazał ruchu zwrotnego na saldo."}</p>}
        </>}
      </article>; })}</div>
      {(page > 1 || page < pages) && <nav aria-label="Strony wypłat" className="flex justify-between">
        {page > 1 ? <Link href={url(page - 1)} prefetch={false} className="underline">Nowsze</Link> : <span />}
        {page < pages && <Link href={url(page + 1)} prefetch={false} className="underline">Starsze</Link>}
      </nav>}
    </>}
  </section>;
}
