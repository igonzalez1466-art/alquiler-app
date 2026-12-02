import { prisma } from "@/app/lib/prisma";
import { beginIncidentReview } from "@/app/lib/incidentReviewDeadline";
import { isIsolatedStaging } from "@/app/lib/stagingCancellationCron";
import { queueIncidentEmail, sendPendingIncidentEmails } from "@/app/lib/incidentNotification";

const hour = 60 * 60 * 1000;
const waiting = ["OPEN", "AWAITING_OWNER", "AWAITING_RENTER", "ESCALATED"] as const;

// Dedicated allowlist: never send automated QA reminders to arbitrary accounts.
export async function processIncidentResponseReminders(now = new Date()) {
  if (!isIsolatedStaging()) throw new Error("Isolated staging required");
  const allowed = (process.env.STAGING_INCIDENT_EMAILS ?? "").split(",").map(v => v.trim().toLowerCase()).filter(Boolean);
  if (!allowed.length) return { queued: 0 };
  const candidates = await prisma.incident.findMany({
    where: { status: { in: [...waiting] }, acceptedAt: null, responseDueAt: { lte: new Date(now.getTime() + 24 * hour) },
      booking: { cancelledAt: null, owner: { email: { in: allowed, mode: "insensitive" } }, renter: { email: { in: allowed, mode: "insensitive" } } } },
    select: { id: true, bookingId: true },
  });
  let queued = 0;
  for (const candidate of candidates) {
    const added = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${candidate.bookingId} FOR UPDATE`;
      const current = await tx.incident.findUnique({ where: { id: candidate.id }, include: { booking: { include: { owner: { select: { email: true } }, renter: { select: { email: true } } } } } });
      if (!current || current.acceptedAt || !waiting.some(s => s === current.status) || !current.responseDueAt || current.booking.cancelledAt) return false;
      if (![current.booking.owner.email, current.booking.renter.email].every(email => !!email && allowed.includes(email.toLowerCase()))) return false;
      const remaining = current.responseDueAt.getTime() - now.getTime();
      if (remaining > 24 * hour) return false;
      if (remaining <= 0) await beginIncidentReview(tx, current.id, current.responseDueAt);
      const event = remaining <= 0 ? "response_overdue" : "response_reminder";
      const key = `${event}:${current.id}:${current.responseDueAt.toISOString()}`;
      const existing = await tx.incidentNotification.findFirst({ where: { incidentId: current.id, eventKey: { startsWith: `${key}:` } }, select: { id: true } });
      if (existing) return false;
      const detail = remaining <= 0
        ? "Minął termin odpowiedzi. Sprawa wymaga przeglądu przez obsługę. Brak odpowiedzi nie powoduje automatycznego rozliczenia."
        : "Zgłoszenie czeka na Twoją odpowiedź od 24 godzin. Sprawdź aktualny stan sprawy.";
      await queueIncidentEmail(tx, current, event, null, key, detail);
      return true;
    });
    if (added) { queued++; await sendPendingIncidentEmails(candidate.bookingId); }
  }
  return { queued };
}
