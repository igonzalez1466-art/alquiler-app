"use server";
import { assertAgreedCarrier } from "@/app/lib/deliveryPolicy";

import { assignDefaultDeliveryPoint } from "@/app/lib/defaultDeliveryPoint";
import { prisma } from "@/app/lib/prisma";
import { Prisma } from "@prisma/client";
import { getServerSession } from "next-auth/next";
import type { Session } from "next-auth";
import { authConfig } from "@/auth.config";
import { revalidatePath } from "next/cache";
import { sendMail } from "@/app/lib/mailer";
import { canRecordDisputedDispatch, lateDispatchIncident } from "@/app/lib/incidentPolicy";
import { canRecordDispatchAt, RENTER_CANCELLATION_NOTICE_MS } from "@/app/lib/renterCancellationPolicy";
import { readShippingMethod } from "@/app/lib/shippingMethod";
import { normalizeInpostNumber } from "@/app/lib/inpostTracking";

function fmt(d: Date | string) {
  const dt = new Date(d);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(
    dt.getDate()
  ).padStart(2, "0")}`;
}

function emailSignature() {
  return `
    <hr style="border:none;border-top:1px solid #eee;margin:18px 0;" />
    <p style="margin:0; font-size:13px; color:#555;">
      Pozdrawiamy,<br/>
      <strong>Zespół MojaSzafa</strong>
    </p>
    <p style="margin-top:6px; font-size:11px; color:#888;">
      Ta wiadomość została wysłana automatycznie — prosimy na nią nie odpowiadać.
    </p>
  `;
}

export async function updateShippingAction(formData: FormData) {
  const session = (await getServerSession(authConfig)) as Session | null;
  const userId = session?.user?.id;
  if (!userId) throw new Error("Brak dostępu");

  const bookingId = String(formData.get("bookingId") || "");
  const rawStatus = String(formData.get("shippingStatus") || "");
  const { carrier, trackingNumber } = readShippingMethod(formData, "trackingNumber");

  if (!bookingId) throw new Error("Brak bookingId");

  const shippingStatus = rawStatus;
  if (shippingStatus !== "SHIPPED") {
    throw new Error("Można jedynie potwierdzić wysłanie przedmiotu");
  }

  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      bookingNumber: true,
      szukamOfferId: true, agreedDeliveryMethod: true,
      status: true,
      shippingStatus: true,
      paymentStatus: true,
      shippedAt: true,
      incidents: { where: { stage: "DELIVERY" }, select: { stage: true, reason: true, status: true, acceptedAt: true, reportedDeliveryDate: true } },
      deliveredAt: true,
      deliveryInpostPointCode: true,
      startDate: true,
      endDate: true,

      // permisos
      ownerId: true,

      // handshake entrega
      deliveryConfirmationStatus: true,
      deliveryConfirmBy: true,
      deliveryConfirmedAt: true,

      listing: {
        select: {
          title: true,
        },
      },
      renter: {
        select: {
          name: true,
          email: true,
        },
      },
      owner: {
        select: {
          name: true,
        },
      },
    },
  });

  if (!booking) throw new Error("Rezerwacja nie istnieje");
  assertAgreedCarrier(booking.agreedDeliveryMethod, !!booking.szukamOfferId, carrier);

  // solo owner
  if (booking.ownerId !== userId) {
    throw new Error("Brak uprawnień (tylko właściciel)");
  }

  // Puedes dejar CONFIRMED + PAID si quieres permitir preparar antes del pago.
  // Si prefieres alinear con la page, cambia a solo PAID.
 if (booking.status === "CANCELLED" || booking.paymentStatus !== "PAID") {
  throw new Error("Wysyłkę można edytować dopiero po opłaceniu rezerwacji");
}

  if (booking.shippedAt || !["PENDING", "READY"].includes(booking.shippingStatus)) {
    throw new Error("Po oznaczeniu dostawy jako „Wysłano” nie można już zmienić danych przesyłki.");
  }

  // bloqueo total si ya se cerró la entrega
  if (
    booking.deliveryConfirmationStatus === "CONFIRMED" ||
    booking.deliveryConfirmationStatus === "AUTO_CONFIRMED" ||
    booking.deliveryConfirmationStatus === "DISPUTED" && !booking.incidents.some(canRecordDisputedDispatch)
  ) {
    throw new Error("Nie można edytować — odbiór został już potwierdzony");
  }

  if (carrier === "InPost" && !booking.deliveryInpostPointCode) {
    const destination = await assignDefaultDeliveryPoint(bookingId);
    booking.deliveryInpostPointCode = destination?.deliveryInpostPointCode ?? null;
  }

  if (carrier === "InPost" && !booking.deliveryInpostPointCode) {
    throw new Error("Najemca musi dodać punkt InPost do dostawy w tej rezerwacji przed nadaniem przesyłki.");
  }

  const now = new Date();
  if (!canRecordDispatchAt(booking.startDate, now)) {
    throw new Error("Wysyłkę lub przekazanie możesz zapisać po upływie terminu anulowania przez najemcę.");
  }

  const data: Prisma.BookingUpdateManyMutationInput = {
    shippingStatus,
    carrier: carrier || null,
    trackingNumber: trackingNumber || null,

    shippedAt: now,

  };

  const shouldRequestDeliveryConfirmation =
    shippingStatus === "SHIPPED" &&
    booking.deliveryConfirmationStatus === "NOT_REQUESTED";

  if (shouldRequestDeliveryConfirmation) {
    data.deliveryConfirmationStatus = "AWAITING_CONFIRMATION";
    /* Sending is not evidence of receipt: do not start an automatic confirmation clock. */
    data.deliveryConfirmBy = null;
  }

  const updated = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`;
    return tx.booking.updateMany({
      where: {
        id: bookingId,
        ownerId: userId,
        status: { not: "CANCELLED" },
        paymentStatus: "PAID",
        startDate: { lt: new Date(Date.now() + RENTER_CANCELLATION_NOTICE_MS) },
        shippingStatus: booking.shippingStatus,
        shippedAt: null,
        deliveryConfirmationStatus: booking.deliveryConfirmationStatus,
        ...(booking.deliveryConfirmationStatus === "DISPUTED" ? { incidents: { some: lateDispatchIncident } } : {}),
        ...(carrier === "InPost" ? { deliveryInpostPointCode: { not: null } } : {}),
      },
      data,
    });
  });
  if (updated.count !== 1) {
    throw new Error("Stan rezerwacji uległ zmianie. Odśwież stronę.");
  }

  if (shouldRequestDeliveryConfirmation) {
    const renterEmail = booking.renter?.email;

    if (renterEmail) {
      const ref = `#${booking.bookingNumber}`;
      const title = booking.listing?.title ?? "Przedmiot";
      const s = fmt(booking.startDate);
      const e = fmt(booking.endDate);
      const isPersonalDelivery = carrier === "Odbiór osobisty";
      const inpostNumber = carrier === "InPost" ? normalizeInpostNumber(trackingNumber) : null;
      const inpostTrackingUrl = inpostNumber
        ? `https://inpost.pl/sledzenie-przesylek?number=${inpostNumber}`
        : null;

      await sendMail({
        to: renterEmail,
        subject: `${isPersonalDelivery ? "Przedmiot przekazany osobiście" : "Przedmiot wysłany"} ${ref}: ${title}`,
        html: `
<div style="font-family:Arial,Helvetica,sans-serif; font-size:14px; color:#111; line-height:1.5;">

  <p>Cześć ${booking.renter?.name ?? ""},</p>

  <p>${isPersonalDelivery
    ? "Właściciel przekazał przedmiot <strong>osobiście</strong>."
    : "Właściciel oznaczył przedmiot jako <strong>wysłany</strong>."}</p>

  <div style="margin:16px 0; padding:16px; border:1px solid #e5e7eb; border-radius:8px; background:#fafafa;">
    <p style="margin:0 0 8px 0; font-size:16px; font-weight:600;">
      ${title}
    </p>

    <p style="margin:4px 0;">
      <strong>Numer rezerwacji:</strong> ${ref}
    </p>

    <p style="margin:4px 0;">
      <strong>Daty rezerwacji:</strong> ${s} → ${e}
    </p>

    ${
      carrier
        ? `
    <p style="margin:4px 0;">
      <strong>${isPersonalDelivery ? "Sposób przekazania" : "Przewoźnik"}:</strong> ${carrier}
    </p>
    `
        : ""
    }

    ${
      !isPersonalDelivery && trackingNumber
        ? `
    <p style="margin:4px 0;">
      <strong>Numer śledzenia:</strong> ${trackingNumber}
    </p>
    `
        : ""
    }
  </div>

  ${inpostTrackingUrl ? `
  <p style="margin:16px 0;">
    <a href="${inpostTrackingUrl}" style="color:#1d4ed8; font-weight:600;">
      Sprawdź aktualny status przesyłki w InPost →
    </a>
  </p>
  <p style="font-size:12px; color:#555;">Status może pojawić się po zarejestrowaniu przesyłki przez InPost.</p>
  ` : ""}

  <p>
    ${isPersonalDelivery
      ? "Zaloguj się do panelu i potwierdź odbiór przekazanego przedmiotu."
      : "Gdy otrzymasz przedmiot, zaloguj się do panelu i potwierdź odbiór przedmiotu."}
  </p>

  <p>
    <a href="${process.env.APP_URL}/bookings/${booking.id}"
       style="display:inline-block; margin-top:12px; padding:12px 18px;
              background:#111827; color:white; text-decoration:none;
              border-radius:6px; font-weight:600;">
      Potwierdź odbiór
    </a>
  </p>

  <div style="margin-top:18px; padding:14px; background:#dbeafe; border:1px solid #93c5fd; border-radius:8px; color:#1e3a8a;">
    <strong>Ważne:</strong><br/>
    Potwierdź odbiór dopiero wtedy, gdy rzeczywiście otrzymasz przedmiot.<br/>
    Jeśli wystąpił problem z dostawą, wybierz „Zgłoś problem” w rezerwacji.
  </div>

  ${emailSignature()}

</div>
        `,
      });
    }
  }

  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath(`/bookings`);
}
