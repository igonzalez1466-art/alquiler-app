"use server";

import { cancelledIncidentReturnWhere } from "@/app/lib/cancelledIncidentReturn";
import { getSession } from "@/app/lib/auth";
import { fetchInpostPointAddress, readInpostPoint } from "@/app/lib/inpostPoint";
import { prisma } from "@/app/lib/prisma";
import { revalidatePath } from "next/cache";

export async function updateInpostPointAction(formData: FormData) {
  const userId = (await getSession())?.user?.id;
  if (!userId) throw new Error("Brak dostępu.");

  const bookingId = String(formData.get("bookingId") ?? "");
  const stage = formData.get("stage");
  if (!bookingId || (stage !== "DELIVERY" && stage !== "RETURN")) {
    throw new Error("Nieprawidłowa rezerwacja lub etap wysyłki.");
  }
  const booking = await prisma.booking.findFirst({
    where: {id: bookingId, ...(stage === "DELIVERY" ? {renterId: userId} : {ownerId: userId}), szukamOfferId: null},
    select: {id: true},
  });
  if (!booking) throw new Error("Punkt InPost jest niedostępny dla tej rezerwacji.");
  const point = readInpostPoint(formData);
  const pointAddress = (await fetchInpostPointAddress(point.code)) ?? point.address;

  const updated = stage === "DELIVERY"
    ? await prisma.booking.updateMany({
        where: {
          id: bookingId,
          renterId: userId,
          szukamOfferId: null,
          status: { not: "CANCELLED" },
          paymentStatus: "PAID",
          shippingStatus: { in: ["PENDING", "READY"] },
        },
        data: {
          deliveryInpostPointCode: point.code,
          deliveryInpostPointAddress: pointAddress,
        },
      })
    : await prisma.booking.updateMany({
        where: {
          id: bookingId,
          ownerId: userId,
          szukamOfferId: null,
          OR: [{ status: { not: "CANCELLED" }, paymentStatus: "PAID" }, cancelledIncidentReturnWhere()],
          returnStatus: { in: ["PENDING", "READY"] },
        },
        data: {
          returnInpostPointCode: point.code,
          returnInpostPointAddress: pointAddress,
        },
      });

  if (updated.count !== 1) {
    throw new Error("Nie można już zmienić punktu dla tej przesyłki. Odśwież stronę.");
  }
  revalidatePath(`/bookings/${bookingId}`);
  return pointAddress;
}

export async function lookupBookingInpostPointAddressAction(code: string) {
  const userId = (await getSession())?.user?.id;
  if (!userId) throw new Error("Brak dostępu.");
  return fetchInpostPointAddress(code.trim().toUpperCase());
}
