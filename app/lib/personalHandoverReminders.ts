import type { IncidentStage, Prisma } from "@prisma/client";
import { sendMail } from "@/app/lib/mailer";
import { prisma } from "@/app/lib/prisma";
import { isIsolatedStaging } from "@/app/lib/stagingCancellationCron";
import { isPilotReminderBooking, pilotReminderFilter } from "@/app/lib/pilotReminderAccess";

const stages = ["DELIVERY", "RETURN"] as const;
const hour = 60 * 60 * 1000;
const pending = ["NOT_REQUESTED", "AWAITING_CONFIRMATION"] as const;
const personal = "Odbiór osobisty";
const reminderBooking = {
  id: true,
  bookingNumber: true,
  ownerId: true,
  renterId: true,
  renter: { select: { email: true } },
  owner: { select: { email: true } },
} as const;

export const personalHandoverStageLabel = {
  DELIVERY: "Przekazanie",
  RETURN: "Zwrot",
};

function pendingReceipt(stage: IncidentStage, cutoff: Date): Prisma.BookingWhereInput {
  const common: Prisma.BookingWhereInput = {
    status: { not: "CANCELLED" },
    cancelledAt: null,
    paymentStatus: "PAID",
    incidents: { none: { status: { not: "RESOLVED" } } },
  };
  if (stage === "DELIVERY") return {
    ...common,
    carrier: personal,
    shippedAt: { lte: cutoff },
    shippingStatus: { in: ["SHIPPED", "DELIVERED"] },
    deliveryConfirmationStatus: { in: [...pending] },
  };
  return {
    ...common,
    shippingStatus: "DELIVERED",
    deliveryConfirmationStatus: { in: ["CONFIRMED", "AUTO_CONFIRMED"] },
    returnCarrier: personal,
    returnShippedAt: { lte: cutoff },
    returnStatus: { in: ["SHIPPED", "DELIVERED"] },
    returnConfirmationStatus: { in: [...pending] },
  };
}

function allowedRecipients() {
  return (process.env.STAGING_PERSONAL_HANDOVER_EMAILS ?? "")
    .split(",")
    .map(email => email.trim().toLowerCase())
    .filter(email => /^[a-z0-9][a-z0-9._+-]*@(gmail|hotmail)\.com$/.test(email));
}

export async function listPersonalHandoverAlerts(now = new Date()) {
  if (!isIsolatedStaging()) return [];
  const cutoff = new Date(now.getTime() - 48 * hour);
  const alerts = await Promise.all(stages.map(async stage => {
    const bookings = await prisma.booking.findMany({
      where: pendingReceipt(stage, cutoff),
      select: { id: true, bookingNumber: true, shippedAt: true, returnShippedAt: true },
    });
    return bookings.flatMap(booking => {
      const dispatchedAt = stage === "DELIVERY" ? booking.shippedAt : booking.returnShippedAt;
      if (!dispatchedAt) return [];
      return [{
        id: booking.id,
        bookingNumber: booking.bookingNumber,
        stage,
        hours: Math.floor((now.getTime() - dispatchedAt.getTime()) / hour),
      }];
    });
  }));
  return alerts.flat().sort((a, b) => b.hours - a.hours || a.bookingNumber - b.bookingNumber);
}

export async function processPersonalHandoverReminders(now = new Date()) {
  const allowed = allowedRecipients();
  const staging = isIsolatedStaging();
  const pilot = staging ? undefined : pilotReminderFilter("PERSONAL_HANDOVER");
  const result = { sent: 0, failed: 0 };
  if (staging ? !allowed.length : !pilot) return result;
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    throw new Error("Brak konfiguracji poczty dla przypomnień o odbiorze osobistym.");
  }
  const cutoff = new Date(now.getTime() - 24 * hour);
  for (const stage of stages) {
    const recipient = stage === "DELIVERY" ? "renter" : "owner";
    const eligibility: Prisma.BookingWhereInput = {
      ...pendingReceipt(stage, cutoff),
      ...(staging ? { [recipient]: { email: { in: allowed, mode: "insensitive" } } } : pilot),
    };
    const where: Prisma.BookingWhereInput = {
      ...eligibility,
      personalHandoverReminders: { none: { stage } },
    };
    const candidates = await prisma.booking.findMany({
      where,
      select: { id: true },
      orderBy: [{ [stage === "DELIVERY" ? "shippedAt" : "returnShippedAt"]: "asc" }, { id: "asc" }],
      take: 10,
    });
    for (const { id } of candidates) {
      const booking = await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${id} FOR UPDATE`;
        const current = await tx.booking.findFirst({
          where: { id, ...where },
          select: reminderBooking,
        });
        const email = current?.[recipient].email?.toLowerCase();
        if (!current || !email || (staging ? !allowed.includes(email) :
          !isPilotReminderBooking("PERSONAL_HANDOVER", current))) return;
        const claim = await tx.personalHandoverReminder.createMany({
          data: { bookingId: id, stage, claimedAt: now },
          skipDuplicates: true,
        });
        if (claim.count) return { email, number: current.bookingNumber, ownerId: current.ownerId, renterId: current.renterId };
      });
      if (!booking) continue;

      if (!staging) {
        const current = await prisma.booking.findFirst({
          where: { id, ...eligibility },
          select: reminderBooking,
        });
        if (!current || current.ownerId !== booking.ownerId || current.renterId !== booking.renterId ||
          current[recipient]?.email?.toLowerCase() !== booking.email ||
          !isPilotReminderBooking("PERSONAL_HANDOVER", current)) {
          // There was no SMTP attempt, so the booking may be claimed again if reapproved.
          await prisma.personalHandoverReminder.deleteMany({ where: { bookingId: id, stage, claimedAt: now, sentAt: null } });
          continue;
        }
      }

      const label = personalHandoverStageLabel[stage];
      const url = new URL(`/bookings/${encodeURIComponent(id)}`, process.env.APP_URL).href;
      const subject = `Przypomnienie o odbiorze osobistym – rezerwacja #${booking.number}`;
      const message = `W rezerwacji #${booking.number} etap „${label}” nadal czeka na potwierdzenie odbioru. Jeśli przedmiot został Ci przekazany, otwórz rezerwację i pokaż kod PIN osobie, która Ci go przekazała.`;
      try {
        await sendMail({
          to: booking.email,
          subject,
          text: `${message}\n\n${url}`,
          html: `<p>${message}</p><p><a href="${url}">Otwórz rezerwację</a></p>`,
        });
      } catch {
        // SMTP may have accepted the message before failing. Keep the claim to prevent a duplicate.
        console.error("Nie udało się potwierdzić wysłania przypomnienia", { bookingNumber: booking.number, stage });
        result.failed++;
        continue;
      }
      await prisma.personalHandoverReminder.update({
        where: { bookingId_stage: { bookingId: id, stage } },
        data: { sentAt: now },
      });
      result.sent++;
    }
  }
  return result;
}
