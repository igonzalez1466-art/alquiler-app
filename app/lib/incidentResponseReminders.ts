import { prisma } from "@/app/lib/prisma";
import { beginIncidentReview } from "@/app/lib/incidentReviewDeadline";
import { isIsolatedStaging } from "@/app/lib/stagingCancellationCron";
import { queueIncidentEmail, sendPendingIncidentReminderEmails } from "@/app/lib/incidentNotification";
import { canActOnIncident } from "@/app/lib/incidentPolicy";
import { isPilotReminderBooking, pilotReminderFilter } from "@/app/lib/pilotReminderAccess";

const hour = 60 * 60 * 1000;
const waiting = ["OPEN", "AWAITING_OWNER", "AWAITING_RENTER", "ESCALATED"] as const;
const participants = { owner: { select: { email: true } }, renter: { select: { email: true } } } as const;

// Dedicated allowlist: never send automated QA reminders to arbitrary accounts.
export async function processIncidentResponseReminders(now = new Date()) {
  const staging = isIsolatedStaging();
  const allowed = (process.env.STAGING_INCIDENT_EMAILS ?? "").split(",").map(v => v.trim().toLowerCase()).filter(Boolean);
  const scope = staging
    ? allowed.length > 0 && { owner: { email: { in: allowed, mode: "insensitive" as const } }, renter: { email: { in: allowed, mode: "insensitive" as const } } }
    : pilotReminderFilter("INCIDENT");
  if (!scope) return { queued: 0 };
  const authorized = (booking: { id: string; ownerId: string; renterId: string;
    owner: { email: string | null }; renter: { email: string | null } }) =>
    staging ? [booking.owner.email, booking.renter.email].every(email => !!email && allowed.includes(email.toLowerCase()))
      : isPilotReminderBooking("INCIDENT", booking);
  const active = { status: { in: [...waiting] }, acceptedAt: null, responseDueAt: { lte: new Date(now.getTime() + 24 * hour) } };
  const candidates = await prisma.incident.findMany({
    where: { ...active, booking: { cancelledAt: null, ...scope } },
    select: { id: true, bookingId: true },
  });
  let queued = 0;
  const keysByBooking = new Map<string, string[]>();
  for (const candidate of candidates) {
    const reminder = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${candidate.bookingId} FOR UPDATE`;
      const current = await tx.incident.findUnique({ where: { id: candidate.id }, include: { booking: { include: participants } } });
      if (!current || current.acceptedAt || !waiting.some(s => s === current.status) || !current.responseDueAt || current.booking.cancelledAt) return;
      if (!authorized(current.booking)) return;
      const remaining = current.responseDueAt.getTime() - now.getTime();
      if (remaining > 24 * hour) return;
      if (remaining <= 0) await beginIncidentReview(tx, current.id, current.responseDueAt);
      const event = remaining <= 0 ? "response_overdue" : "response_reminder";
      const key = `${event}:${current.id}:${current.responseDueAt.toISOString()}`;
      const existing = await tx.incidentNotification.findFirst({ where: { incidentId: current.id, eventKey: { startsWith: `${key}:` } }, select: { id: true } });
      const recipientId = canActOnIncident(current, true) ? current.booking.ownerId : current.booking.renterId;
      const eventKey = `${key}:${recipientId}`;
      if (existing) return { eventKey, added: false };
      const detail = remaining <= 0
        ? "Minął termin odpowiedzi. Sprawa wymaga przeglądu przez obsługę. Brak odpowiedzi nie powoduje automatycznego rozliczenia."
        : "Zgłoszenie czeka na Twoją odpowiedź od 24 godzin. Sprawdź aktualny stan sprawy.";
      await queueIncidentEmail(tx, current, event, null, key, detail);
      return { eventKey, added: true };
    });
    if (!reminder) continue;
    if (reminder.added) queued++;
    const keys = keysByBooking.get(candidate.bookingId) ?? [];
    keys.push(reminder.eventKey);
    keysByBooking.set(candidate.bookingId, keys);
  }
  for (const [bookingId, keys] of keysByBooking) {
    await sendPendingIncidentReminderEmails(bookingId, keys, async email => {
      const current = await prisma.incident.findUnique({
        where: { id: email.incidentId, ...active },
        include: { booking: { include: participants } },
      });
      if (!current?.responseDueAt || current.bookingId !== bookingId ||
        current.booking.cancelledAt || !authorized(current.booking)) return false;
      const owner = canActOnIncident(current, true);
      const recipientId = owner ? current.booking.ownerId : current.booking.renterId;
      const address = owner ? current.booking.owner.email : current.booking.renter.email;
      const event = current.responseDueAt <= now ? "response_overdue" : "response_reminder";
      return email.recipientId === recipientId && email.to === address &&
        email.eventKey === `${event}:${current.id}:${current.responseDueAt.toISOString()}:${recipientId}`;
    });
  }
  return { queued };
}
