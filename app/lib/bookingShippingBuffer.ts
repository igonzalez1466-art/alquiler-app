import type { DeliveryMethod } from "@/app/lib/deliveryPolicy";
import type { Prisma } from "@prisma/client";

const DAY_MS = 86_400_000;

export const PERSONAL_PICKUP_NOTICE = "Przed dokonaniem rezerwacji skontaktuj się z właścicielem, aby potwierdzić możliwość odbioru przedmiotu w wybranym terminie.";
export const PERSONAL_RETURN_NOTICE = "Odbiór osobisty w pierwszym dniu najmu, zwrot w ostatnim dniu najmu.";

export function shiftBookingDay(day: string, offset: number): string {
  return new Date(Date.parse(day + "T00:00:00Z") + offset * DAY_MS).toISOString().slice(0, 10);
}

export function earliestRentalStart(today: string, method: DeliveryMethod): string {
  return method === "PERSONAL" ? today : shiftBookingDay(today, 2);
}

export type BookingDateRange = { start: string; end: string; method?: DeliveryMethod | null };

export function bookingBufferDays(method: DeliveryMethod | null | undefined): number {
  // Reservations predating agreedDeliveryMethod retained the original shipping margins.
  return method === "PERSONAL" ? 0 : 1;
}

export function shippingRange(range: BookingDateRange): BookingDateRange {
  const buffer = bookingBufferDays(range.method);
  return { start: shiftBookingDay(range.start, -buffer), end: shiftBookingDay(range.end, buffer) };
}

export function shippingRangesOverlap(a: BookingDateRange, b: BookingDateRange): boolean {
  const left = shippingRange(a), right = shippingRange(b);
  return left.start <= right.end && left.end >= right.start;
}

function dateOverlap(start: Date, end: Date, buffer: number) {
  return {
    startDate: { lte: new Date(end.getTime() + buffer * DAY_MS) },
    endDate: { gte: new Date(start.getTime() - buffer * DAY_MS) },
  };
}

export function shippingOverlapWhere(start: Date, end: Date, method: DeliveryMethod = "INPOST"): Prisma.BookingWhereInput {
  const buffer = bookingBufferDays(method);
  // Keep the OR for booking status independent of the OR for delivery mode.
  return { AND: [{ OR: [
    { OR: [{ agreedDeliveryMethod: "PERSONAL" }, { szukamOfferId: { not: null } }], ...dateOverlap(start, end, buffer) },
    { szukamOfferId: null, OR: [{ agreedDeliveryMethod: "INPOST" }, { agreedDeliveryMethod: null }], ...dateOverlap(start, end, buffer + 1) },
  ] }] };
}

export function occupiedDeliveryMethod(booking: { agreedDeliveryMethod?: DeliveryMethod | null; szukamOfferId?: string | null }): DeliveryMethod | null {
  return booking.szukamOfferId ? "PERSONAL" : booking.agreedDeliveryMethod ?? null;
}
