"use client";
import { formatCalendarDate, warsawCalendarDate } from "@/app/lib/rentalCalendarDate";
import { validateReceiptDate } from "@/app/lib/lateDelivery";
import { userMessage } from "@/app/lib/userMessage";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatIncidentMoney, formatIncidentEvidenceText } from "@/app/lib/incidentFormatting";
import IncidentPhotoPicker from "./IncidentPhotoPicker";
import IncidentFinancialAgreement from "./IncidentFinancialAgreement";
import ClaimActionButton from "@/app/components/ClaimActionButton";
import { useRouter } from "next/navigation";
import { incidentAction, openIncidentAction } from "../_actions/incidentActions";
import { prepareBookingPhoto } from "@/app/lib/prepareBookingPhoto";
import { canReportMissingDelivery, missingDeliveryReportDay, canRequestMissingDeliveryCancellation, missingDelivery, incidentReasons, reasonsForStage, incidentRequiresPhotos, incidentAllowsPhotos, REQUIRED_INCIDENT_PHOTOS_MESSAGE, canActOnIncident, INCIDENT_WAIT_MESSAGE } from "@/app/lib/incidentPolicy";

type Case = { carrierRelated?: boolean; carrierClaimNumber?: string | null; administrativelyDecided?: boolean; underReview?: boolean; reportedDeliveryDate?: string | null; lateDelivery?: { delayDays: number; totalDays: number; refundCents: number } | null; id: string; stage: "DELIVERY" | "RETURN"; reason: keyof typeof incidentReasons; status: string; description: string; resolution: string | null; refundCents: number | null; proposedById: string | null; createdAt: string; resolvedAt: string | null; acceptedAt?: string | Date | null; evidence: { id: string; text: string; createdAt: string }[] };
type ReceiptCase = Case & { awaitingArrivalAfterCancellation?: boolean; returnAfterCancellation?: boolean; canRecordReturnReceipt?: boolean; recordedReturnReceiptAt?: string };
const statusLabels: Record<string, string> = { OPEN: "Otwarte", AWAITING_OWNER: "Czeka na właściciela", AWAITING_RENTER: "Czeka na najemcę", AGREEMENT_REACHED: "Uzgodnione — rozliczenie w toku", ESCALATED: "Wymaga wyjaśnienia", RESOLVED: "Zakończone" };
export default function IncidentPanel({ rentalStartDate, bookingId, userId, isOwner, rentCents, canOpenDelivery, canOpenReturn, cases, deliveryPhotos, finance, carrierStages, deliveryDispatched = false }: {
  carrierStages: Record<"DELIVERY" | "RETURN", boolean>;
  rentalStartDate: string; deliveryDispatched?: boolean; bookingId: string; userId: string; isOwner: boolean; rentCents: number; canOpenDelivery: boolean; canOpenReturn: boolean; cases: ReceiptCase[]; deliveryPhotos?: ReactNode; finance?: { platformFeeCents: number | null; ownerPayoutCents: number | null; settlementCompleted: boolean };
}) {
  const router = useRouter();
  const [reportVisible, setReportVisible] = useState(false);
  useEffect(() => {
    const openLinkedIncident = () => {
      const hash = window.location.hash;
      if (!["#incident-section", "#incident-delivery", "#incident-return"].includes(hash)) return;
      setReportVisible(true);
      requestAnimationFrame(() => {
        const targetId = hash === "#incident-section"
          ? canOpenDelivery ? "incident-delivery" : canOpenReturn ? "incident-return" : "incident-section"
          : hash.slice(1);
        const target = document.getElementById(targetId);
        if (!target) return;
        if (target instanceof HTMLDetailsElement) target.open = true;
        target.scrollIntoView({ block: "start" });
        target.querySelector<HTMLElement>("select, textarea, button")?.focus({ preventScroll: true });
      });
    };
    openLinkedIncident();
    window.addEventListener("hashchange", openLinkedIncident);
    return () => window.removeEventListener("hashchange", openLinkedIncident);
  }, [canOpenDelivery, canOpenReturn]);
  const missingCancellationAllowed = canRequestMissingDeliveryCancellation(new Date(rentalStartDate + "T00:00:00Z"));
  const missingCancellationDay = new Date(Date.parse(rentalStartDate + "T00:00:00Z") + 86_400_000).toISOString().slice(0, 10);
  const busy = useRef(false);
  const missingReportAllowed = canReportMissingDelivery(new Date(rentalStartDate + "T00:00:00Z"));
  const missingReportDay = missingDeliveryReportDay(new Date(rentalStartDate + "T00:00:00Z"));
  const deliveryReasons = reasonsForStage.DELIVERY.filter(reason => deliveryDispatched ? reason !== "NOT_SHIPPED" : reason !== "NOT_RECEIVED");
  const [selectedReasons, setSelectedReasons] = useState({ DELIVERY: deliveryReasons.find(reason => missingReportAllowed || !["NOT_SHIPPED", "NOT_RECEIVED"].includes(reason))!, RETURN: reasonsForStage.RETURN[0] });
  const [carrierRelated, setCarrierRelated] = useState({ DELIVERY: false, RETURN: false });
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [responseMode, setResponseMode] = useState<Record<string, "reject" | "request_cancel" | undefined>>({});
  async function run(data: FormData, open = false) {
    if (busy.current) return;
    busy.current = true;
    setPending(true); setError(""); data.set("bookingId", bookingId);
    try {
      if (data.has("refundZl")) {
        const value = String(data.get("refundZl")).replace(",", ".");
        if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error("Podaj kwotę w złotych z maksymalnie dwoma miejscami po przecinku.");
        data.set("refundCents", String(Math.round(Number(value) * 100)));
      }
      if (open) {
        const stage = String(data.get("stage")) as "DELIVERY" | "RETURN";
        data.set("reason", selectedReasons[stage]);
        if (stage === "DELIVERY" && selectedReasons[stage] === "LATE_DELIVERY") {
          const received = String(data.get("reportedDeliveryDate") ?? "");
          validateReceiptDate(received);
          if (received <= rentalStartDate) throw new Error("Podaj datę odbioru późniejszą niż pierwszy dzień rezerwacji.");
        }
        const files = data.getAll("photos").filter((v): v is File => v instanceof File && v.size > 0);
        if (incidentRequiresPhotos(String(data.get("stage")), String(data.get("reason"))) && files.length === 0) throw new Error(REQUIRED_INCIDENT_PHOTOS_MESSAGE);
        if (files.length > 3) throw new Error("Maksymalnie 3 zdjęcia.");
        data.delete("photos");
        for (const f of files) data.append("photos", await prepareBookingPhoto(f));
      }
      await (open ? openIncidentAction(data) : incidentAction(data)); setResponseMode({}); router.refresh();
    } catch (e) { setError(userMessage(e, "Nie udało się zapisać.")); }
    finally { busy.current = false; setPending(false); }
  }
  const button = "ui-btn";
  return <section hidden={cases.length === 0 && !reportVisible} id="incident-section" className="surface-card space-y-5 p-5 sm:p-7 scroll-mt-24">
    <h2 className="text-lg font-semibold">Zgłoszenia i uzgodnienia</h2>
    <p className="text-sm leading-6 text-slate-600">Przed potwierdzeniem odbioru problem z dostawą wstrzymuje wypłatę. Po potwierdzeniu odbioru najem nie stanowi zabezpieczenia. Problemy ze zwrotem nie zmniejszają należnego wynagrodzenia.</p>
    {cases.map(c => {
      const canRespond = !!c.proposedById && c.proposedById !== userId && ["AWAITING_OWNER", "AWAITING_RENTER"].includes(c.status);
      const missing = missingDelivery(c);
      const unresolved = !c.acceptedAt && !["RESOLVED", "AGREEMENT_REACHED"].includes(c.status);
      const canRequestCancellation = !isOwner && c.stage === "DELIVERY" && c.reason === "NOT_AS_DESCRIBED";
      return <article id={`incident-${c.stage.toLowerCase()}`} key={c.id} className="space-y-5 rounded-2xl border border-slate-200 p-5 sm:p-6 scroll-mt-24">
      <h3 className="font-semibold">{c.stage === "DELIVERY" ? "Dostawa" : "Zwrot"}: {incidentReasons[c.reason]}</h3>
      <p className="inline-flex rounded-full bg-violet-50 px-3 py-1 text-xs font-medium text-violet-900">{statusLabels[c.status]} · {new Date(c.createdAt).toLocaleString("pl-PL", { timeZone: "Europe/Warsaw" })}</p>
      <p className="rounded-xl border-l-4 border-violet-500 bg-violet-50 p-4 text-sm font-medium text-violet-950">{c.administrativelyDecided ? c.status === "RESOLVED" ? "Zgłoszenie zakończone decyzją obsługi." : "Decyzja obsługi. Rozliczenie w toku." : c.status === "RESOLVED" ? c.acceptedAt ? "Rozwiązanie zaakceptowane przez obie strony. Zgłoszenie zakończone." : "Zgłoszenie zakończone." : c.status === "AGREEMENT_REACHED" ? "Rozwiązanie zaakceptowane. Rozliczenie w toku." : canActOnIncident(c, isOwner) ? "Twoja kolej — odpowiedz poniżej." : `Czekamy na odpowiedź ${canActOnIncident(c, true) ? "właściciela" : "najemcy"}.`}</p>
      {c.resolution && !(c.acceptedAt && ["RESOLVED", "AGREEMENT_REACHED"].includes(c.status)) && <p className="whitespace-pre-wrap rounded-2xl border border-violet-200 bg-violet-50 p-5 text-sm leading-7"><strong>{["RESOLVED", "AGREEMENT_REACHED"].includes(c.status) ? c.administrativelyDecided ? "Decyzja obsługi: " : "Uzgodnione rozwiązanie: " : "Ostatnia propozycja: "}</strong> {c.resolution}{c.stage === "DELIVERY" && <> · Zwrot: {formatIncidentMoney(c.refundCents ?? 0)}</>}</p>}
      <IncidentFinancialAgreement stage={c.stage} status={c.status} acceptedAt={c.acceptedAt} resolution={c.resolution} rentCents={rentCents} refundCents={c.refundCents} finance={finance} />
      <p className="whitespace-pre-wrap text-sm text-slate-600">{c.description}</p>
      {c.awaitingArrivalAfterCancellation && <div className="space-y-3 rounded-xl border p-4 text-sm">
        <p>{isOwner ? "Najemca może zapisać odbiór, jeśli przedmiot dotrze po anulowaniu rezerwacji." : "Jeśli przedmiot dotarł po anulowaniu rezerwacji, zapisz rzeczywistą datę odbioru. Rozliczenie pozostanie bez zmian."}</p>
        {!isOwner && <form action={d => run(d)} className="space-y-3">
          <input type="hidden" name="incidentId" value={c.id} />
          <input type="hidden" name="operation" value="record_arrival_after_cancellation" />
          <label className="block">Data odbioru po anulowaniu <input required type="date" name="reportedDeliveryDate" max={warsawCalendarDate(new Date())} className="mt-1 block rounded-lg border bg-white p-2" /></label>
          <ClaimActionButton disabled={pending} className={button}>Zapisz odbiór po anulowaniu</ClaimActionButton>
        </form>}
      </div>}
      {c.returnAfterCancellation && <a href={`/bookings/${encodeURIComponent(bookingId)}#return-section`} className={button}>Przejdź do zwrotu przedmiotu</a>}
      {c.canRecordReturnReceipt && isOwner && <form action={d => run(d)} className="space-y-3 rounded-xl border p-4 text-sm">
        <input type="hidden" name="incidentId" value={c.id} />
        <input type="hidden" name="operation" value="record_return_receipt" />
        <p>Jeśli przedmiot dotarł, zapisz odbiór tutaj. Zgłoszenie pozostanie otwarte do uzgodnienia rozwiązania, a rozliczenie pozostanie bez zmian.</p>
        <ClaimActionButton disabled={pending} className={button}>Zapisz odbiór zwrotu w zgłoszeniu</ClaimActionButton>
      </form>}
      {c.recordedReturnReceiptAt && <p className="text-sm">Odbiór zwrotu zapisano: {new Date(c.recordedReturnReceiptAt).toLocaleString("pl-PL", { timeZone: "Europe/Warsaw" })}. Zgłoszenie jest nadal otwarte.</p>}
      {c.reportedDeliveryDate && <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm"><p><strong>Data odbioru podana przez najemcę:</strong> {formatCalendarDate(c.reportedDeliveryDate)}</p>{c.lateDelivery && !(c.acceptedAt && ["RESOLVED", "AGREEMENT_REACHED"].includes(c.status)) && <><p><strong>Sugerowany zwrot za opóźnienie: {formatIncidentMoney(c.lateDelivery.refundCents)}</strong></p><p>Opóźnienie: {c.lateDelivery.delayDays} {c.lateDelivery.delayDays === 1 ? "dzień" : "dni"}. Kwota najmu × dni opóźnienia / dni rezerwacji ({c.lateDelivery.totalDays}), maksymalnie 100%.</p><p>To sugestia do uzgodnienia. Zwrot wymaga akceptacji obu stron.</p></>}</div>}
      {missing && unresolved && <div className="space-y-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
        <p>Przedmiot nie został odebrany. Wypłata pozostaje wstrzymana. Można poczekać na dostawę lub uzgodnić anulowanie i zwrot 100% najmu.</p>
        {!isOwner && <>
          <form action={d => run(d)} className="space-y-3"><input type="hidden" name="incidentId" value={c.id} /><input type="hidden" name="operation" value="record_delivery" /><label className="block">Przedmiot dotarł — podaj rzeczywistą datę odbioru<input required type="date" name="reportedDeliveryDate" max={warsawCalendarDate(new Date())} className="mt-1 block rounded-lg border bg-white p-2" /></label><p>Zapisanie daty nie zatwierdza rozliczenia. Właściciel otrzyma informację i zaproponuje rozwiązanie.</p><ClaimActionButton disabled={pending} className={button}>Zapisz otrzymanie przedmiotu</ClaimActionButton></form>
          {missingCancellationAllowed && c.proposedById !== userId && <form action={d => run(d)} className="space-y-3 border-t border-amber-200 pt-3"><input type="hidden" name="incidentId" value={c.id} /><input type="hidden" name="operation" value="request_cancel" /><label className="block">Dlaczego chcesz anulować rezerwację?<textarea required maxLength={2000} name="comment" className="mt-1 block w-full rounded-lg border bg-white p-2" /></label><ClaimActionButton disabled={pending} className={button}>Poproś o anulowanie i zwrot 100%</ClaimActionButton><p>Zwrot wymaga akceptacji właściciela.</p></form>}
          {!missingCancellationAllowed && <p>O anulowanie i zwrot z powodu braku dostawy możesz poprosić od {formatCalendarDate(missingCancellationDay)}, godz. 00:00 (czas polski). Wymagana będzie akceptacja właściciela.</p>}
          <form action={d => run(d)}><input type="hidden" name="incidentId" value={c.id} /><input type="hidden" name="operation" value="escalate" /><ClaimActionButton disabled={pending || c.status === "ESCALATED"} className={button}>Poproś o wyjaśnienie sprawy</ClaimActionButton></form>
        </>}
        {isOwner && <form action={d => run(d)}><input type="hidden" name="incidentId" value={c.id} /><input type="hidden" name="operation" value="escalate" /><ClaimActionButton disabled={pending || c.status === "ESCALATED"} className={button}>Poproś o wyjaśnienie sprawy</ClaimActionButton></form>}
        {isOwner && !deliveryDispatched && c.reason === "NOT_SHIPPED" && <div className="rounded-xl border border-violet-200 bg-white p-3 space-y-2"><p>Aby zapisać wysyłkę lub przekazanie, przejdź do sekcji Dostawa w rezerwacji. Wybierz sposób przekazania i kliknij „Wysłano / Przekazano”. Komentarz poniżej nie zapisuje wysyłki.</p><a href={`/bookings/${encodeURIComponent(bookingId)}#delivery-section`} className="ui-btn ui-btn-primary">Przejdź do formularza dostawy →</a></div>}
        {isOwner && canActOnIncident(c, true) && <form action={d => run(d)} className="space-y-3"><input type="hidden" name="incidentId" value={c.id} /><input type="hidden" name="operation" value="wait_delivery" /><label className="block">Informacja o oczekiwanej dostawie<textarea required maxLength={2000} name="comment" className="mt-1 block w-full rounded-lg border bg-white p-2" /></label><ClaimActionButton disabled={pending} className={button}>Poczekaj na dostawę — pozostaw wypłatę wstrzymaną</ClaimActionButton></form>}
      </div>}
      {!["RESOLVED", "AGREEMENT_REACHED"].includes(c.status) && !canActOnIncident(c, isOwner) && <p role="status" className="rounded bg-amber-50 p-3 text-sm text-amber-900">{INCIDENT_WAIT_MESSAGE}</p>}
      {!["RESOLVED", "AGREEMENT_REACHED"].includes(c.status) && <fieldset disabled={pending || !canActOnIncident(c, isOwner)} className="space-y-4 disabled:opacity-50">
        {(c.stage === "DELIVERY" ? isOwner : !isOwner) && <form action={d => run(d)} className="space-y-4 rounded-2xl bg-slate-50 p-4 sm:p-5">
          <input type="hidden" name="incidentId" value={c.id} /><input type="hidden" name="operation" value="propose" />
          <label className="block text-sm">Komentarz<textarea name="resolution" required maxLength={2000} className="block w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
          {c.stage === "DELIVERY" ? <label className="block text-sm">Kwota zwrotu w zł (pełny zwrot: {formatIncidentMoney(rentCents)})<input key={`${c.id}:${c.reason}:${c.reportedDeliveryDate ?? ""}:${c.lateDelivery?.refundCents ?? ""}`} name="refundZl" type="number" min={missing ? rentCents / 100 : 0} max={rentCents / 100} step="0.01" required defaultValue={missing ? (rentCents / 100).toFixed(2) : c.lateDelivery ? (c.lateDelivery.refundCents / 100).toFixed(2) : "0"} className="block rounded-xl border border-slate-300 px-3 py-2.5" /></label> : <input type="hidden" name="refundCents" value="0" />}
          <ClaimActionButton disabled={pending} className={`${button} ui-btn-primary`}>Zaproponuj rozwiązanie</ClaimActionButton>
        </form>}
        {(canRespond || canRequestCancellation) && <form action={d => run(d)} className="space-y-3">
          <input type="hidden" name="incidentId" value={c.id} /><input type="hidden" name="operation" value="accept" />
          {canRespond && c.stage === "DELIVERY" && (c.refundCents ?? 0) < rentCents && <label className="block text-sm"><input type="checkbox" required name="receivedAndAccepted" value="yes" /> Otrzymałem przedmiot i akceptuję najem po uzgodnionej cenie.</label>}
          <div className="flex flex-wrap items-center gap-2">
            {canRespond && <>
              <ClaimActionButton disabled={pending} className={button + " border-violet-600 bg-violet-600 text-white hover:bg-violet-700"}>{isOwner && c.stage === "DELIVERY" && c.refundCents === rentCents ? "Akceptuję anulowanie i zwrot 100%" : "Akceptuję rozwiązanie"}</ClaimActionButton>
              <button type="button" disabled={pending} className={button} onClick={() => setResponseMode(current => ({ ...current, [c.id]: "reject" }))}>Odrzucam propozycję</button>
            </>}
            {canRequestCancellation && <button type="button" disabled={pending} className={button} onClick={() => setResponseMode(current => ({ ...current, [c.id]: "request_cancel" }))}>Poproś o anulowanie rezerwacji</button>}
          </div>
        </form>}
        {responseMode[c.id] && <form action={d => run(d)} className="space-y-3 rounded-xl border border-violet-200 bg-violet-50 p-4">
          <input type="hidden" name="incidentId" value={c.id} /><input type="hidden" name="operation" value={responseMode[c.id]} />
          <p className="text-sm font-semibold">{responseMode[c.id] === "reject" ? "Dlaczego odrzucasz propozycję?" : "Prośba o anulowanie i pełny zwrot"}</p>
          {responseMode[c.id] === "request_cancel" && <p className="text-sm">Właściciel musi zaakceptować prośbę. Po akceptacji rezerwacja zostanie anulowana i otrzymasz zwrot 100% najmu ({formatIncidentMoney(rentCents)}). Samo wysłanie prośby nie anuluje rezerwacji.</p>}
          <label className="block text-sm">Komentarz (wymagany)<textarea autoFocus name="comment" required maxLength={2000} className="mt-1 block w-full rounded border bg-white p-2" /></label>
          <div className="flex flex-wrap gap-2"><ClaimActionButton disabled={pending} className={button + " border-violet-600 bg-violet-600 text-white hover:bg-violet-700"}>{responseMode[c.id] === "reject" ? "Wyślij odrzucenie" : "Wyślij prośbę o anulowanie"}</ClaimActionButton><button type="button" disabled={pending} className={button} onClick={() => setResponseMode(current => ({ ...current, [c.id]: undefined }))}>Wróć</button></div>
        </form>}
      </fieldset>}
      {carrierStages[c.stage] && c.carrierRelated && <section className="space-y-2 rounded-xl border p-3">
        <p className="text-sm font-medium">Problem może być związany z przewoźnikiem</p>
        <form action={d => run(d)} className="space-y-2">
          <input type="hidden" name="incidentId" value={c.id} />
          <input type="hidden" name="operation" value="carrier_claim_number" />
          <label className="block text-sm">Numer reklamacji u przewoźnika
            <input key={c.carrierClaimNumber ?? ""} name="carrierClaimNumber" defaultValue={c.carrierClaimNumber ?? ""} required maxLength={120} className="block w-full rounded border p-2" />
          </label>
          <ClaimActionButton disabled={pending} className={button}>Zapisz numer reklamacji</ClaimActionButton>
        </form>
      </section>}
      {c.underReview && unresolved && <form action={d => run(d)} className="space-y-2">
        <input type="hidden" name="incidentId" value={c.id} />
        <input type="hidden" name="operation" value="evidence" />
        <label className="block">Dodatkowe informacje dla obsługi<textarea name="evidence" required maxLength={2000} className="block w-full rounded border p-2" /></label>
        <ClaimActionButton disabled={pending} className={button}>Dodaj informacje</ClaimActionButton>
      </form>}
      {c.status === "AGREEMENT_REACHED" && <form action={d => run(d)}><input type="hidden" name="incidentId" value={c.id} /><input type="hidden" name="operation" value="retry" /><p className="text-sm">Oczekujemy na rozliczenie Stripe. W razie opóźnienia można ponowić tę samą operację.</p><ClaimActionButton disabled={pending} className={button}>Sprawdź / ponów rozliczenie</ClaimActionButton></form>}
      {c.evidence.length > 0 && <details className="rounded-xl border border-slate-200 p-3"><summary className="cursor-pointer text-sm font-medium">Historia zgłoszenia ({c.evidence.length})</summary><div className="mt-3 space-y-2">{[...c.evidence].reverse().map(e => <p key={e.id} className="whitespace-pre-wrap rounded bg-gray-50 p-2 text-sm">{formatIncidentEvidenceText(e.text)} · {new Date(e.createdAt).toLocaleString("pl-PL", { timeZone: "Europe/Warsaw" })}</p>)}</div></details>}
      {c.stage === "RETURN" && <p className="text-xs text-gray-600">MojaSzafa zachowuje zgłoszenie i dowody do analizy historii konta. Nie ustala odszkodowania ani winy. Roszczenia dotyczące przedmiotu strony kierują poza platformą; dane mogą być udostępnione właściwym organom na podstawie ważnego żądania i obowiązujących zasad.</p>}
    </article>; })}
    {(["DELIVERY", "RETURN"] as const).map(stage => (stage === "DELIVERY" ? canOpenDelivery : canOpenReturn) && !cases.some(c => c.stage === stage) && <details id={`incident-${stage.toLowerCase()}`} key={stage} className="rounded-2xl border border-slate-200 p-5 scroll-mt-24">
      <summary className="cursor-pointer font-medium">Zgłoś problem — {stage === "DELIVERY" ? "dostawa" : "zwrot"}</summary>
      <form onSubmit={event => { event.preventDefault(); void run(new FormData(event.currentTarget), true); }} className="mt-3 space-y-3">
        <input type="hidden" name="stage" value={stage} />
        <label className="block text-sm">Powód<select required name="reason" value={selectedReasons[stage]} onChange={event => setSelectedReasons(current => ({ ...current, [stage]: event.target.value as keyof typeof incidentReasons }))} className="block rounded-xl border border-slate-300 px-3 py-2.5">{(stage === "DELIVERY" ? deliveryReasons : reasonsForStage.RETURN).map(r => <option key={r} value={r} disabled={stage === "DELIVERY" && !missingReportAllowed && ["NOT_SHIPPED", "NOT_RECEIVED"].includes(r)}>{incidentReasons[r]}</option>)}</select></label>
        {stage === "DELIVERY" && !missingReportAllowed && <p className="text-sm text-amber-900">Brak wysyłki lub odbioru możesz zgłosić od {formatCalendarDate(missingReportDay)}, godz. 00:00 (czas polski).</p>}
        {stage === "DELIVERY" && selectedReasons[stage] === "LATE_DELIVERY" && <label className="block text-sm">Data odbioru przedmiotu (wymagana)<input name="reportedDeliveryDate" type="date" required max={warsawCalendarDate(new Date())} className="mt-1 block rounded-xl border border-slate-300 px-3 py-2.5" /><span className="mt-1 block text-xs text-slate-600">Podaj dzień, w którym rzeczywiście otrzymałeś przedmiot. Właściciel zobaczy datę i sugerowany zwrot za dni opóźnienia.</span></label>}
        <label className="block text-sm">Opis<textarea name="description" required maxLength={2000} className="block w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
        {carrierStages[stage] && <div className="space-y-2">
          <label className="block text-sm"><input type="checkbox" name="carrierRelated" checked={carrierRelated[stage]} onChange={event => setCarrierRelated(current => ({ ...current, [stage]: event.target.checked }))} /> Problem może być związany z przewoźnikiem</label>
          {carrierRelated[stage] && <label className="block text-sm">Numer reklamacji u przewoźnika
            <input name="carrierClaimNumber" maxLength={120} className="block w-full rounded border p-2" />
          </label>}
        </div>}
        {incidentAllowsPhotos(stage, selectedReasons[stage]) && <IncidentPhotoPicker key={`${stage}-${selectedReasons[stage]}`} required={incidentRequiresPhotos(stage, selectedReasons[stage])} disabled={pending} />}
        <ClaimActionButton disabled={pending} className={button}>Wyślij zgłoszenie</ClaimActionButton>
      </form>
    </details>)}
    {deliveryPhotos}
    {pending && <p role="status" className="text-sm">Zapisywanie…</p>}
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
  </section>;
}
