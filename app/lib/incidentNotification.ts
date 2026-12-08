import type { Incident, Prisma } from "@prisma/client";
import { prisma } from "@/app/lib/prisma";
import { sendMail } from "@/app/lib/mailer";
import { beginIncidentReview } from "@/app/lib/incidentReviewDeadline";
import { canActOnIncident, incidentReasons, missingDelivery } from "@/app/lib/incidentPolicy";

type Event = "cancellation_requested" | "opened" | "proposed" | "rejected" | "accepted" | "evidence" | "photos" | "escalated" | "retry" | "resolved" | "response_reminder" | "response_overdue" | "review_extension" | "admin_information" | "admin_decision";
const titles: Record<Event, string> = {
  admin_information: "Prośba obsługi o dodatkowe informacje",
  admin_decision: "Decyzja obsługi w sprawie zgłoszenia",
  review_extension: "Przedłużenie terminu przeglądu zgłoszenia",
  response_reminder: "Przypomnienie o odpowiedzi na zgłoszenie",
  response_overdue: "Zgłoszenie wymaga przeglądu przez obsługę",
  cancellation_requested: "Prośba o anulowanie rezerwacji i zwrot 100% najmu",
  opened: "Nowe zgłoszenie", proposed: "Nowa propozycja rozwiązania", rejected: "Propozycja została odrzucona",
  accepted: "Propozycja została zaakceptowana", evidence: "Nowy dowód / komentarz", photos: "Dodano zdjęcia",
  escalated: "Prośba o wyjaśnienie sprawy", retry: "Ponowiono sprawdzenie rozliczenia", resolved: "Zgłoszenie zakończone — rozwiązanie zaakceptowane przez obie strony",
};
const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");

/** Record immutable email snapshots in the same transaction as the action. */
export async function queueIncidentEmail(tx: Prisma.TransactionClient, incident: Incident, event: Event, actorId: string | null, key: string, detail = "") {
  if (event === "rejected" || event === "escalated") await beginIncidentReview(tx, incident.id, new Date());
  // Only an actual change of turn starts a new response window.
  if (["opened", "proposed", "rejected", "cancellation_requested"].includes(event) ||
      (event === "evidence" && (key.startsWith("received:") || key.startsWith("waiting:")))) {
    await tx.incident.update({ where: { id: incident.id }, data: { responseDueAt: new Date(Date.now() + 48 * 60 * 60 * 1000) } });
  }
  if (event === "accepted" || event === "resolved") {
    await tx.incident.update({ where: { id: incident.id }, data: { responseDueAt: null } });
  }
  if (event === "resolved" && (!incident.acceptedAt && !incident.administrativeDecision || incident.status !== "RESOLVED")) return;
  const b = await tx.booking.findUniqueOrThrow({ where: { id: incident.bookingId }, include: {
    owner: { select: { id: true, name: true, email: true } }, renter: { select: { id: true, name: true, email: true } }, listing: { select: { title: true } },
  } });
  if (actorId && actorId !== b.ownerId && actorId !== b.renterId) throw new Error("Nieprawidłowy autor powiadomienia.");
  const adminEvent = event === "admin_information" || event === "admin_decision";
  const automated = adminEvent || event === "response_reminder" || event === "response_overdue" || event === "review_extension";
  const recipients = adminEvent || event === "review_extension" ? [b.owner, b.renter] : automated ? [canActOnIncident(incident, true) ? b.owner : b.renter] : event === "resolved" ? [b.owner, b.renter] : [actorId === b.ownerId ? b.renter : b.owner];
  const baseUrl = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || process.env.AUTH_URL;
  const actor = automated ? "MojaSzafa" : actorId === b.ownerId ? "Właściciel" : "Najemca";
  for (const recipient of recipients) {
    if (!recipient.email) { console.error("[INCIDENT EMAIL] Missing recipient address", incident.id, recipient.id); continue; }
    const title = event === "resolved" && incident.administrativeDecision ? "Zakończono rozliczenie po decyzji obsługi" : titles[event];
    const fullCancellation = event === "resolved" && incident.stage === "DELIVERY" && (b.rentAmountCents ?? 0) > 0 && incident.refundCents === b.rentAmountCents;
    const returnInstructions = fullCancellation && !missingDelivery(incident) ? recipient.id === b.renterId
      ? "Jeśli masz już przedmiot, jak najszybciej uzgodnij jego zwrot z właścicielem. Na stronie rezerwacji, w sekcji Zwrot, wpisz sposób przekazania lub przewoźnika i numer śledzenia, a następnie oznacz przedmiot jako wysłany / przekazany."
      : "Jeśli najemca otrzymał przedmiot, uzgodnij z nim jak najszybszy zwrot. Po otrzymaniu przedmiotu potwierdź odbiór na stronie rezerwacji." : "";
    const next = event === "admin_information" ? "Dodaj odpowiedź w zgłoszeniu."
      : incident.administrativeDecision ? incident.status === "RESOLVED" ? "Sprawa została zakończona." : "Decyzja została zapisana. Trwa rozliczenie Stripe."
      : incident.status === "RESOLVED" ? "Sprawa została zakończona. Rozwiązanie zaakceptowały obie strony."
      : incident.status === "AGREEMENT_REACHED" ? (incident.refundCents ?? 0) > 0
        ? "Obie strony zaakceptowały rozwiązanie. Uzgodniony zwrot pieniędzy jest w trakcie realizacji. To jeszcze nie potwierdzenie wpływu środków na konto; otrzymasz osobne powiadomienie po zakończeniu rozliczenia."
        : "Obie strony zaakceptowały rozwiązanie. Trwa realizacja uzgodnionego rozliczenia."
      : event === "cancellation_requested" ? "Prośba o anulowanie czeka na akceptację właściciela. Samo wysłanie prośby nie anuluje rezerwacji ani nie uruchamia zwrotu pieniędzy. Otwórz zgłoszenie, aby sprawdzić prośbę i odpowiedzieć."
      : canActOnIncident(incident, recipient.id === b.ownerId) ? "Teraz Twoja kolej. Otwórz zgłoszenie i podejmij działanie."
      : `Czekamy na działanie ${canActOnIncident(incident, true) ? "właściciela" : "najemcy"}. Możesz sprawdzić aktualny stan zgłoszenia.`;
    const refund = incident.stage === "DELIVERY" && incident.refundCents !== null
      ? `${event === "resolved" ? "Zrealizowany zwrot najmu" : incident.administrativeDecision ? "Zwrot zatwierdzony przez obsługę" : incident.acceptedAt ? "Uzgodniony zwrot najmu" : "Proponowany zwrot najmu"}: ${new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN" }).format(incident.refundCents / 100)}.` : "";
    const refundStatus = event === "resolved" && incident.stage === "DELIVERY" && (incident.refundCents ?? 0) > 0 ? "Zwrot został zrealizowany na pierwotną metodę płatności. Termin pojawienia się środków zależy od banku lub operatora płatności." : "";
    const text = [title, `Rezerwacja #${b.bookingNumber ?? b.id}: ${b.listing.title}`,
      `Etap: ${incident.stage === "DELIVERY" ? "Dostawa" : "Zwrot"}. Powód: ${incidentReasons[incident.reason]}.`,
      event === "resolved" ? "" : `${actor}: ${detail || title}.`, incident.description,
      incident.resolution ? `Rozwiązanie: ${incident.resolution}` : "", refund, refundStatus, next, returnInstructions,
      incident.stage === "RETURN" ? "Zgłoszenie zwrotu nie zmienia należnego wynagrodzenia za najem. MojaSzafa nie ustala odszkodowania ani winy." : "",
    ].filter(Boolean).join("\n\n");
    // Resolve the current application URL at send time if the deployment was not configured yet.
    const url = baseUrl ? `${baseUrl.replace(/\/$/, "")}/account/incidents/${encodeURIComponent(b.id)}` : "__INCIDENT_URL__";
    const bookingUrl = baseUrl ? `${baseUrl.replace(/\/$/, "")}/bookings/${encodeURIComponent(b.id)}#return-section` : "__INCIDENT_BOOKING_URL__";
    const greeting = `Cześć${recipient.name ? " " + recipient.name : ""}!`;
    const footer = "Pozdrawiamy,\nZespół MojaSzafa\n\nTa wiadomość została wysłana automatycznie — prosimy na nią nie odpowiadać.";
    const fullText = `${greeting}\n\n${text}\n\nOtwórz zgłoszenie: ${url}${returnInstructions ? "\n\nOtwórz rezerwację — zwrot: " + bookingUrl : ""}\n\n${footer}`;
    const details = [
      ["Rezerwacja", `#${b.bookingNumber ?? b.id}`], ["Przedmiot", b.listing.title],
      ["Etap", incident.stage === "DELIVERY" ? "Dostawa" : "Zwrot"], ["Powód", incidentReasons[incident.reason]],
      ["Data powiadomienia", new Date().toLocaleString("pl-PL", { timeZone: "Europe/Warsaw" })],
    ];
    const buttonLabel = canActOnIncident(incident, recipient.id === b.ownerId) ? "Otwórz zgłoszenie i odpowiedz" : "Zobacz zgłoszenie i uzgodnienia";
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#18181b;max-width:640px;">
      <p style="margin:0 0 24px;">${escapeHtml(greeting)}</p>
      <p style="margin:0 0 18px;"><strong>${escapeHtml(title)}</strong> — rezerwacja <strong>#${escapeHtml(String(b.bookingNumber ?? b.id))}</strong>.</p>
      ${event !== "resolved" ? `<p style="margin:0 0 18px;white-space:pre-wrap;overflow-wrap:anywhere;"><strong>${actor}:</strong> ${escapeHtml(detail || title)}</p>` : ""}
      <div style="margin:20px 0;padding:18px;border:1px solid #e4e4e7;border-radius:9px;background:#fafafa;">
        <p style="margin:0 0 14px;font-size:17px;"><strong>Podsumowanie zgłoszenia</strong></p>
        ${details.map(([label, value]) => `<p style="margin:0 0 8px;"><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</p>`).join("")}
        <p style="margin:12px 0 0;white-space:pre-wrap;overflow-wrap:anywhere;"><strong>Opis problemu:</strong> ${escapeHtml(incident.description)}</p>
        <p style="margin:8px 0 0;font-size:12px;color:#71717a;">Daty w czasie polskim. Stan opisany w wiadomości odpowiada chwili działania; aktualny stan znajdziesz pod przyciskiem poniżej.</p>
      </div>
      ${incident.resolution || refund ? `<div style="margin:20px 0;padding:18px;border:1px solid #c7d2fe;border-radius:9px;background:#eef2ff;">
        <p style="margin:0 0 14px;font-size:17px;"><strong>${incident.administrativeDecision ? "Decyzja obsługi" : incident.acceptedAt ? "Uzgodnione rozwiązanie" : "Propozycja rozwiązania"}</strong></p>
        ${incident.resolution ? `<p style="margin:0 0 10px;white-space:pre-wrap;overflow-wrap:anywhere;">${escapeHtml(incident.resolution)}</p>` : ""}
        ${refund ? `<p style="margin:0;"><strong>${escapeHtml(refund)}</strong></p>` : ""}
      </div>` : ""}
      <div style="margin:20px 0;padding:14px;border:1px solid #e4e4e7;border-radius:8px;background:#fafafa;">
        <strong>${event === "resolved" ? "Zakończenie sprawy" : "Następny krok"}</strong><p style="margin:7px 0 0;">${escapeHtml(next)}</p>
      </div>
      ${incident.stage === "RETURN" ? '<p style="margin:0 0 20px;font-size:12px;color:#71717a;">Zgłoszenie zwrotu nie zmienia należnego wynagrodzenia za najem. MojaSzafa nie ustala odszkodowania ani winy.</p>' : ""}
      <p style="margin:26px 0;"><a href="${escapeHtml(url)}" style="display:inline-block;padding:13px 18px;border-radius:6px;background:#111827;color:#ffffff;font-weight:700;text-decoration:none;">${buttonLabel}</a></p>
      ${refundStatus ? `<p style="margin:18px 0;">${escapeHtml(refundStatus)}</p>` : ""}
      ${returnInstructions ? `<div style="margin:20px 0;padding:18px;border:1px solid #e4e4e7;border-radius:9px;background:#fafafa;"><strong>Zwrot przedmiotu</strong><p>${escapeHtml(returnInstructions)}</p><a href="${escapeHtml(bookingUrl)}" style="display:inline-block;padding:13px 18px;border-radius:6px;background:#111827;color:#fff;font-weight:700;text-decoration:none;">${recipient.id === b.renterId ? "Uzupełnij dane zwrotu w rezerwacji" : "Otwórz rezerwację — zwrot"}</a></div>` : ""}
      <hr style="border:none;border-top:1px solid #eee;margin:18px 0;" />
      <p style="margin:0;font-size:13px;color:#555;">Pozdrawiamy,<br/><strong>Zespół MojaSzafa</strong></p>
      <p style="margin-top:6px;font-size:11px;color:#888;">Ta wiadomość została wysłana automatycznie — prosimy na nią nie odpowiadać.</p>
    </div>`;
    await tx.incidentNotification.upsert({ where: { eventKey: `${key}:${recipient.id}` }, create: {
      incidentId: incident.id, recipientId: recipient.id, eventKey: `${key}:${recipient.id}`, to: recipient.email,
      subject: `${title} — rezerwacja #${b.bookingNumber ?? b.id}`, text: fullText, html,
    }, update: {} });
  }
}

const reminderKeys = ["response_reminder:", "response_overdue:"]
  .map(startsWith => ({ eventKey: { startsWith } }));

type IncidentEmail = Prisma.IncidentNotificationGetPayload<{
  include: { incident: { select: { bookingId: true } } };
}>;

export async function sendPendingIncidentEmails(bookingId?: string) {
  await sendIncidentEmails({ NOT: { OR: reminderKeys }, ...(bookingId ? { incident: { bookingId } } : {}) });
}

export async function sendPendingIncidentReminderEmails(
  bookingId: string,
  eventKeys: string[],
  authorize: (email: IncidentEmail) => Promise<boolean>,
) {
  await sendIncidentEmails({ OR: reminderKeys, eventKey: { in: eventKeys }, incident: { bookingId } }, authorize);
}

/** SMTP failures do not roll back actions. Leases prevent concurrent workers sending the same event. */
async function sendIncidentEmails(
  scope: Prisma.IncidentNotificationWhereInput,
  authorize?: (email: IncidentEmail) => Promise<boolean>,
) {
  try {
    const now = new Date();
    const pending = await prisma.incidentNotification.findMany({ where: { sentAt: null, nextAttemptAt: { lte: now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }], AND: [scope] },
      include: { incident: { select: { bookingId: true } } }, orderBy: { createdAt: "asc" }, take: 10 });
    for (const email of pending) {
      const leaseUntil = new Date(Date.now() + 5 * 60000);
      const claim = await prisma.incidentNotification.updateMany({ where: { id: email.id, sentAt: null, nextAttemptAt: { lte: new Date() },
        OR: [{ leaseUntil: null }, { leaseUntil: { lte: new Date() } }] }, data: { leaseUntil, attempts: { increment: 1 } } });
      if (!claim.count) continue;
      try {
        if (!process.env.APP_URL && !process.env.NEXT_PUBLIC_APP_URL && !process.env.NEXTAUTH_URL && !process.env.AUTH_URL) throw new Error("Application URL missing");
        const baseUrl = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || process.env.AUTH_URL;
        const url = `${baseUrl!.replace(/\/$/, "")}/account/incidents/${encodeURIComponent(email.incident.bookingId)}`;
        const bookingUrl = `${baseUrl!.replace(/\/$/, "")}/bookings/${encodeURIComponent(email.incident.bookingId)}#return-section`;
        if (authorize && !(await authorize(email))) continue;
        await sendMail({ to: email.to, subject: email.subject, text: email.text.replaceAll("__INCIDENT_URL__", url).replaceAll("__INCIDENT_BOOKING_URL__", bookingUrl), html: email.html.replaceAll("__INCIDENT_URL__", escapeHtml(url)).replaceAll("__INCIDENT_BOOKING_URL__", escapeHtml(bookingUrl)) });
        await prisma.incidentNotification.updateMany({ where: { id: email.id, leaseUntil, sentAt: null }, data: { sentAt: new Date(), leaseUntil: null, lastError: null } });
      } catch {
        await prisma.incidentNotification.updateMany({ where: { id: email.id, leaseUntil, sentAt: null }, data: {
          leaseUntil: null, lastError: "Email delivery failed; retry scheduled", nextAttemptAt: new Date(Date.now() + Math.min(60, 2 ** Math.min(email.attempts + 1, 6)) * 60000),
        } });
        console.error("[INCIDENT EMAIL] Delivery requires retry", email.id);
      }
    }
  } catch (error) { console.error("[INCIDENT EMAIL] Queue requires retry", error); }
}
