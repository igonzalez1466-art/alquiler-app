import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";

type Reminder = "INCIDENT" | "PERSONAL_HANDOVER";
type Participants = { id: string; ownerId: string; renterId: string };

function pilotBookings(task: Reminder): Participants[] {
  const { APP_URL, DATABASE_URL, PROD_REMINDER_DATABASE_URL_SHA256, VERCEL_ENV } = process.env;
  if (VERCEL_ENV !== "production" || APP_URL?.replace(/\/$/, "") !== "https://mojaszafa.com" ||
    process.env[`PROD_${task}_REMINDERS_ENABLED`] !== "true" || !DATABASE_URL ||
    createHash("sha256").update(DATABASE_URL).digest("hex") !== PROD_REMINDER_DATABASE_URL_SHA256) return [];

  const entries = (process.env.PROD_REMINDER_BOOKINGS ?? "").split(",").map(entry => entry.trim());
  const bookings = new Map<string, Participants>();
  for (const entry of entries) {
    const [id, ownerId, renterId] = entry.split(":");
    if (!/^[\w-]+:[\w-]+:[\w-]+$/.test(entry) || bookings.has(id) || ownerId === renterId) return [];
    bookings.set(id, { id, ownerId, renterId });
  }
  return Array.from(bookings.values());
}

export function pilotReminderFilter(task: Reminder): Prisma.BookingWhereInput | undefined {
  const bookings = pilotBookings(task);
  if (bookings.length) return { OR: bookings };
}

export function isPilotReminderBooking(task: Reminder, booking: Participants): boolean {
  return pilotBookings(task).some(({ id, ownerId, renterId }) =>
    id === booking.id && ownerId === booking.ownerId && renterId === booking.renterId);
}
