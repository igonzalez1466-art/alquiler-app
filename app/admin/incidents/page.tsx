import StripeDisputes from "./StripeDisputes";
import ClaimActionButton from "@/app/components/ClaimActionButton";
import Link from "next/link";
import BookingEvidencePhotos from "@/app/bookings/[id]/_components/BookingEvidencePhotos";
import { requireAdmin } from "../_lib/requireAdmin";
import { prisma } from "@/app/lib/prisma";
import { isIsolatedStaging } from "@/app/lib/stagingCancellationCron";
import { carrierIncidentAvailable } from "@/app/lib/carrierIncident";
import { incidentReasons } from "@/app/lib/incidentPolicy";
import { restrictIncidentAccount, recordIncidentReview, extendIncidentReview, resolveIncidentAdministratively } from "./actions";

export const dynamic = "force-dynamic";
export default async function AdminIncidents() {
  const session = await requireAdmin();
  const incidents = await prisma.incident.findMany({ take: 100, orderBy: { createdAt: "desc" }, include: { evidence: { orderBy: { createdAt: "asc" } }, againstUser: { select: { id: true, name: true, bookingRestrictedAt: true } }, booking: { select: { id: true, bookingNumber: true, ownerId: true, renterId: true, carrier: true, trackingNumber: true, deliveryReceiptMethod: true, returnCarrier: true, returnTrackingNumber: true, returnReceiptMethod: true, evidencePhotos: { select: { id: true, stage: true, uploaderId: true, createdAt: true } } } } } });
  const overdue = await prisma.incident.findMany({ where: { status: { in: ["OPEN", "AWAITING_OWNER", "AWAITING_RENTER", "ESCALATED"] }, acceptedAt: null, OR: [{ reviewStartedAt: { not: null } }, { responseDueAt: { lte: new Date() } }, { status: "ESCALATED" }] }, orderBy: { responseDueAt: "asc" }, include: { booking: { select: { bookingNumber: true } } } });
  const assignedIds = [...new Set(overdue.flatMap(i => i.reviewAssignedToId ? [i.reviewAssignedToId] : []))];
  const admins = await prisma.user.findMany({ where: { id: { in: assignedIds } }, select: { id: true, name: true, email: true } });
  const adminNames = new Map(admins.map(a => [a.id, a.name || a.email || a.id]));
  overdue.sort((a,b) => (a.reviewDueAt?.getTime() ?? Infinity) - (b.reviewDueAt?.getTime() ?? Infinity));
  const now = new Date();
  const staging = isIsolatedStaging();
  return <main className="mx-auto max-w-4xl space-y-4 p-4">{staging && <StripeDisputes />}<section className="space-y-3 rounded border border-amber-300 bg-amber-50 p-4"><h2 className="font-bold">Sprawy wymagające przeglądu</h2><p className="text-sm">Brak odpowiedzi po 48 godzinach lub prośba o wyjaśnienie. Nie uruchamia automatycznego zwrotu ani wypłaty.</p>{overdue.map(i => <div key={i.id} className="rounded border p-3"><p>#{i.booking.bookingNumber} · {incidentReasons[i.reason]} · {i.status}</p><p className="text-xs">Termin odpowiedzi użytkownika: {i.responseDueAt?.toLocaleString("pl-PL", {timeZone:"Europe/Warsaw"}) ?? "—"}</p>{i.reviewStartedAt && i.reviewDueAt ? <div className="space-y-1 text-sm"><p>Przekazanie do obsługi: {i.reviewStartedAt.toLocaleString("pl-PL", {timeZone:"Europe/Warsaw"})}</p><p>Cel (5 dni): {new Date(i.reviewStartedAt.getTime()+5*86400000).toLocaleString("pl-PL", {timeZone:"Europe/Warsaw"})}</p><p className={i.reviewDueAt <= now ? "font-bold text-red-700" : i.reviewDueAt.getTime()-now.getTime() <= 2*86400000 ? "font-bold text-amber-700" : "font-bold text-green-700"}>Termin decyzji: {i.reviewDueAt.toLocaleString("pl-PL", {timeZone:"Europe/Warsaw"})} · {i.reviewDueAt <= now ? "PO TERMINIE - PILNE" : `Pozostało ${Math.ceil((i.reviewDueAt.getTime()-now.getTime())/86400000)} dni`}</p><p>Administrator: {i.reviewAssignedToId ? adminNames.get(i.reviewAssignedToId) ?? i.reviewAssignedToId : "Nieprzypisany"}</p>{i.reviewExtendedAt ? <p>Przedłużono: {i.reviewExtensionReason}</p> : <form action={extendIncidentReview}><input type="hidden" name="incidentId" value={i.id}/><textarea name="note" required maxLength={2000} className="my-2 block w-full rounded border p-2" placeholder="Wyjątkowy powód przedłużenia"/><ClaimActionButton className="rounded border px-3 py-2 text-sm">Przedłuż jednorazowo o 48 godzin</ClaimActionButton></form>}{staging && <form action={resolveIncidentAdministratively} className="space-y-2 rounded border p-3">
          <input type="hidden" name="incidentId" value={i.id} />
          <label className="block">Decyzja obsługi<select name="decision" required className="block rounded border p-2" defaultValue="">
            <option value="" disabled>Wybierz decyzję</option>
            <option value="REQUEST_INFORMATION">Poproś o dodatkowe informacje</option>
            {i.stage === "RETURN" ? <option value="CLOSE_RETURN">Zamknij sprawę zwrotu przedmiotu</option> : <>
              <option value="REFUND_FULL">Zatwierdź pełny zwrot najmu</option>
              <option value="REFUND_PARTIAL">Zatwierdź częściowy zwrot najmu</option>
              <option value="PAY_OWNER">Zatwierdź wypłatę właścicielowi</option>
            </>}
          </select></label>
          {i.stage === "DELIVERY" && <label className="block">Kwota częściowego zwrotu (grosze)<input name="refundCents" type="number" min={1} step={1} className="block rounded border p-2" /></label>}
          <label className="block">Uzasadnienie<textarea name="note" required maxLength={2000} className="block w-full rounded border p-2" /></label>
          <ClaimActionButton className="rounded border px-3 py-2 text-sm">Zapisz decyzję</ClaimActionButton>
        </form>}</div> : <p className="text-sm">Termin przeglądu zostanie zapisany przez zadanie automatyczne lub podczas przeglądu.</p>}<form action={recordIncidentReview}><input type="hidden" name="incidentId" value={i.id}/><textarea name="note" required maxLength={2000} className="my-2 block w-full rounded border p-2" placeholder="Notatka z przeglądu"/><ClaimActionButton className="rounded border px-3 py-2 text-sm">Zapisz notatkę</ClaimActionButton></form></div>)}{overdue.length===0 && <p>Brak spraw wymagających przeglądu.</p>}</section><Link href="/admin" className="underline">← Panel administracyjny</Link><h1 className="text-2xl font-bold">Incydenty — historia i bezpieczeństwo kont</h1><p className="text-sm">Zgłoszenie nie jest dowodem winy i nie obniża automatycznie oceny. Obsługa może po analizie ograniczyć nowe rezerwacje i zapisać uzasadnienie. Nie ustala odszkodowań. {staging ? "Obsługa może rozstrzygnąć sprawy QA skierowane do przeglądu." : "Wypłaty i zwroty za dostawę wymagają porozumienia stron."}</p>
    {incidents.map(i => <article key={i.id} className="space-y-3 rounded border bg-white p-4"><h2 className="font-semibold">#{i.booking.bookingNumber} · {i.stage} · {incidentReasons[i.reason]} · {i.status}</h2><p className="whitespace-pre-wrap text-sm">{i.description}</p>{i.carrierRelated && carrierIncidentAvailable(i.booking, i.stage) && <div className="rounded border p-2 text-sm"><p>Problem może być związany z przewoźnikiem</p><p>Numer reklamacji u przewoźnika: {i.carrierClaimNumber ?? "—"}</p></div>}<p className="text-sm">Konto: {i.againstUser.name ?? i.againstUserId} · {i.againstUser.bookingRestrictedAt ? "Nowe rezerwacje ograniczone" : "Bez ograniczenia"}</p>{i.evidence.map(e => <p key={e.id} className="whitespace-pre-wrap rounded bg-gray-50 p-2 text-sm">{e.text}</p>)}<BookingEvidencePhotos bookingId={i.bookingId} stage={i.stage} userId={session.user.id!} ownerId={i.booking.ownerId} renterId={i.booking.renterId} canUpload={false} photos={i.booking.evidencePhotos.filter(p => p.stage === i.stage).map(p => ({ ...p, createdAt: p.createdAt.toISOString() }))} /><p className="text-xs">Zdjęcia i tracking pozostają w dokumentacji rezerwacji. Dane dla organów udostępniaj po zweryfikowaniu podstawy i zakresu żądania.</p>
      <form action={restrictIncidentAccount} className="space-y-2"><input type="hidden" name="incidentId" value={i.id} /><label className="block text-sm">Uzasadnienie<textarea name="note" required maxLength={2000} className="block w-full rounded border p-2" /></label><ClaimActionButton name="operation" value={i.againstUser.bookingRestrictedAt ? "restore" : "restrict"} className="rounded border px-3 py-2 text-sm">{i.againstUser.bookingRestrictedAt ? "Przywróć nowe rezerwacje" : "Ogranicz nowe rezerwacje"}</ClaimActionButton></form>
    </article>)}{incidents.length === 0 && <p>Brak zgłoszeń.</p>}
  </main>;
}
