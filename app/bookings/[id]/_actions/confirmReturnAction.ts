"use server";

import { cancelledIncidentReturnWhere } from "@/app/lib/cancelledIncidentReturn";
import { prisma } from "@/app/lib/prisma";
import { getServerSession } from "next-auth";
import { authConfig } from "@/auth.config";
import { revalidatePath } from "next/cache";
import { receiptWhere } from "@/app/lib/logistics";
import { tryInviteBookingReview } from "@/app/lib/reviewInvitations";
import { trySettleRentOnlyBooking } from "@/app/lib/rentOnlySettlement";

export async function confirmReturnAction(formData: FormData) {
  const session = await getServerSession(authConfig);
  const userId = session?.user?.id;
  if (!userId) throw new Error("Brak dostępu");
  const bookingId = String(formData.get("bookingId") || "");
  if (!bookingId) throw new Error("Brak bookingId");
  const now = new Date();
  const updated = await prisma.booking.updateMany({
    where: {
      incidents: { none: { stage: "RETURN", status: { not: "RESOLVED" } } },
      OR: [receiptWhere(bookingId, userId, "RETURN"), { ...cancelledIncidentReturnWhere(), id: bookingId, ownerId: userId, returnStatus: { in: ["SHIPPED", "DELIVERED"] }, returnConfirmationStatus: { in: ["NOT_REQUESTED", "AWAITING_CONFIRMATION"] } }],
    },
    data: {
      returnStatus: "DELIVERED",
      returnDeliveredAt: now,
      returnConfirmationStatus: "CONFIRMED",
      returnConfirmedAt: now,
      returnConfirmedBy: "OWNER",
      returnConfirmBy: null,
    },
  });
  if (updated.count !== 1) throw new Error("Nie można potwierdzić odbioru. Odśwież stronę.");
  await trySettleRentOnlyBooking(bookingId);
  await tryInviteBookingReview(bookingId);
  revalidatePath("/bookings/" + bookingId);
  revalidatePath("/bookings");
}
