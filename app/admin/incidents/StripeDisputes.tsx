import { prisma } from "@/app/lib/prisma";
import { stripeDisputeIsOpen } from "@/app/lib/stripeDisputeStatus";

const time = (value: Date | null) => value?.toLocaleString("pl-PL", { timeZone: "Europe/Warsaw" }) ?? "—";

export default async function StripeDisputes() {
  const disputes = await prisma.stripeDispute.findMany({
    orderBy: { latestEventAt: "desc" },
    include: { booking: { select: { bookingNumber: true } }, notices: { select: { attemptedAt: true, sentAt: true, failedAt: true } } },
  });
  return <section id="stripe-disputes" className="space-y-3 rounded border p-4">
    <h2 className="font-bold">Spory płatnicze Stripe TEST · otwarte: {disputes.filter(d => stripeDisputeIsOpen(d.status)).length}</h2>
    {!disputes.length && <p>Brak zarejestrowanych sporów Stripe.</p>}
    {disputes.map(dispute => <article key={dispute.id} className="space-y-2 rounded border p-3">
      <h3 className="font-semibold">Rezerwacja #{dispute.booking.bookingNumber} · {dispute.id}</h3>
      <dl className="grid gap-1 text-sm sm:grid-cols-2">
        <div><dt>Kwota</dt><dd>{new Intl.NumberFormat("pl-PL", { style: "currency", currency: dispute.currency }).format(dispute.amountCents / 100)}</dd></div>
        <div><dt>Powód i status</dt><dd>{dispute.reason} · {dispute.status}</dd></div>
        <div><dt>Otwarto</dt><dd>{time(dispute.openedAt)}</dd></div>
        <div><dt>Ostatnie zdarzenie</dt><dd>{time(dispute.latestEventAt)}</dd></div>
        <div><dt>Termin odpowiedzi</dt><dd>{time(dispute.responseDueAt)}</dd></div>
        <div><dt>Zamknięto</dt><dd>{time(dispute.closedAt)}</dd></div>
      </dl>
      <p className="text-sm">Powiadomienia wysłane: {dispute.notices.filter(n => n.sentAt).length}/{dispute.notices.length}. Błędy: {dispute.notices.filter(n => n.failedAt).length}. Do sprawdzenia: {dispute.notices.filter(n => !n.sentAt && !n.failedAt).length}.</p>
    </article>)}
  </section>;
}
