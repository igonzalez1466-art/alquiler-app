"use server";

import { createHmac, timingSafeEqual } from "node:crypto";
import { revalidatePath } from "next/cache";
import { getSession } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { HANDOVER_PIN_LENGTH, MAX_HANDOVER_PIN_ATTEMPTS, personalHandover } from "@/app/lib/personalHandover";
import { receiptConfirmationData, type ReceiptStage } from "@/app/lib/receiptConfirmation";
import { trySettleRentOnlyBooking } from "@/app/lib/rentOnlySettlement";
import { tryInviteBookingReview } from "@/app/lib/reviewInvitations";

const unavailable = "Kod PIN jest niedostępny na tym etapie rezerwacji.";
const blocked = "Limit prób został wykorzystany. Odbiorca może potwierdzić odbiór ręcznie.";
type PinConfirmation = { confirmed: true; error?: never; locked?: never } |
  { error: string; confirmed?: never; locked?: boolean };

function handoverPin(bookingId: string, stage: ReceiptStage) {
  const secret = process.env.AUTH_SECRET?.trim();
  if (!secret) return null;
  const digest = createHmac("sha256", secret).update(JSON.stringify(["personal-handover-pin-v1", bookingId, stage])).digest();
  const digits = String(digest.readUIntBE(0, 6) % 10_000_000).padStart(HANDOVER_PIN_LENGTH - 1, "0");
  return (stage === "DELIVERY" ? "1" : "2") + digits;
}

const bookingSelect = {
  id: true, ownerId: true, renterId: true, status: true, paymentStatus: true, cancelledAt: true,
  shippingStatus: true, carrier: true, deliveryConfirmationStatus: true, deliveryPinAttempts: true,
  returnStatus: true, returnCarrier: true, returnConfirmationStatus: true, returnPinAttempts: true,
  incidents: { where: { status: { not: "RESOLVED" as const } }, select: { stage: true, status: true } },
} as const;

export async function revealPersonalHandoverPin(bookingId: string, stage: ReceiptStage) {
  const userId = (await getSession())?.user?.id;
  if (!userId || typeof bookingId !== "string" || !bookingId || (stage !== "DELIVERY" && stage !== "RETURN")) return { error: unavailable };
  const booking = await prisma.booking.findUnique({ where: { id: bookingId }, select: bookingSelect });
  const handover = booking && personalHandover(booking, stage, userId);
  if (handover?.role !== "receiver") return { error: unavailable };
  if (handover.locked) return { error: blocked };
  const pin = handoverPin(bookingId, stage);
  return pin ? { pin } : { error: unavailable };
}

export async function confirmPersonalHandoverPin(bookingId: string, stage: ReceiptStage, pin: string): Promise<PinConfirmation> {
  const userId = (await getSession())?.user?.id;
  if (!userId || typeof bookingId !== "string" || !bookingId || (stage !== "DELIVERY" && stage !== "RETURN")) return { error: unavailable };
  if (typeof pin !== "string" || pin.length !== HANDOVER_PIN_LENGTH || !/^\d+$/.test(pin)) return { error: "Wpisz ośmiocyfrowy kod PIN." };

  const result = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`;
    const booking = await tx.booking.findUnique({ where: { id: bookingId }, select: bookingSelect });
    const handover = booking && personalHandover(booking, stage, userId);
    if (!booking || handover?.role !== "sender") return { error: unavailable };
    if (handover.locked) return { error: blocked, locked: true };
    const expected = handoverPin(bookingId, stage);
    if (!expected) return { error: unavailable };
    if (!timingSafeEqual(Buffer.from(pin), Buffer.from(expected))) {
      const attempts = (stage === "DELIVERY" ? booking.deliveryPinAttempts : booking.returnPinAttempts) + 1;
      await tx.booking.update({
        where: { id: bookingId },
        data: stage === "DELIVERY" ? { deliveryPinAttempts: attempts } : { returnPinAttempts: attempts },
      });
      return attempts >= MAX_HANDOVER_PIN_ATTEMPTS ? { error: blocked, locked: true } : { error: "Kod PIN jest nieprawidłowy." };
    }
    await tx.booking.update({ where: { id: bookingId }, data: receiptConfirmationData(stage, userId, "PIN", new Date()) });
    return { confirmed: true as const };
  });
  if (!result.confirmed) return result;

  // The booking transition commits before calling the existing idempotent settlement flow.
  await trySettleRentOnlyBooking(bookingId);
  if (stage === "RETURN") await tryInviteBookingReview(bookingId);
  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath("/bookings");
  return result;
}
