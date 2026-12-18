"use server";
import { assertAgreedCarrier } from "@/app/lib/deliveryPolicy";

import { canReturnCancelledIncidentBooking, cancelledIncidentReturnWhere } from "@/app/lib/cancelledIncidentReturn";
import { prisma } from "@/app/lib/prisma";
import { Prisma } from "@prisma/client";
import { getServerSession } from "next-auth/next";
import type { Session } from "next-auth";
import { authConfig } from "@/auth.config";
import { revalidatePath } from "next/cache";
import { sendMail } from "@/app/lib/mailer";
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

export async function updateReturnAction(formData: FormData) {
  const session = (await getServerSession(authConfig)) as Session | null;
  const userId = session?.user?.id;
  if (!userId) throw new Error("Brak dostępu");

  const bookingId = String(formData.get("bookingId") || "");
  const rawReturnStatus = String(formData.get("returnStatus") || "");
  const { carrier: returnCarrier, trackingNumber: returnTrackingNumber } = readShippingMethod(formData, "returnTrackingNumber");

  if (!bookingId) throw new Error("Brak bookingId");

  const returnStatus = rawReturnStatus;
  if (returnStatus !== "SHIPPED") {
    throw new Error("Można jedynie potwierdzić wysłanie przedmiotu");
  }

  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      bookingNumber: true,
      szukamOfferId: true, agreedDeliveryMethod: true,
      status: true,
      paymentStatus: true,
      depositCents: true,
      settlementCompletedAt: true,
      incidents: { select: { stage: true, status: true, acceptedAt: true, refundCents: true, reason: true, reportedDeliveryDate: true } },
      renterId: true,
      startDate: true,
      endDate: true,

      shippingStatus: true,
      deliveryConfirmationStatus: true,

      returnStatus: true,
      returnCarrier: true,
      returnTrackingNumber: true,
      returnShippedAt: true,
      returnDeliveredAt: true,
      returnInpostPointCode: true,

      returnConfirmationStatus: true,
      returnConfirmBy: true,
      returnConfirmedAt: true,

      listing: {
        select: {
          title: true,
        },
      },
      owner: {
        select: {
          name: true,
          email: true,
        },
      },
      renter: {
        select: {
          name: true,
        },
      },
    },
  });

  if (!booking) throw new Error("Rezerwacja nie istnieje");
  assertAgreedCarrier(booking.agreedDeliveryMethod, !!booking.szukamOfferId, returnCarrier);

  if (booking.renterId !== userId) {
    throw new Error("Brak uprawnień (tylko najemca)");
  }

  const cancelledIncidentReturn = canReturnCancelledIncidentBooking(booking);
  if (!cancelledIncidentReturn && (booking.status === "CANCELLED" || booking.paymentStatus !== "PAID")) {
  throw new Error("Zwrot można uzupełnić dopiero po opłaceniu rezerwacji");
}

  const deliveryCompleted =
    booking.shippingStatus === "DELIVERED" &&
    (booking.deliveryConfirmationStatus === "CONFIRMED" ||
      booking.deliveryConfirmationStatus === "AUTO_CONFIRMED");

  if (!deliveryCompleted && !cancelledIncidentReturn) {
    throw new Error("Zwrot można uzupełnić dopiero po potwierdzeniu dostawy");
  }

  if (
    booking.returnConfirmationStatus === "CONFIRMED" ||
    booking.returnConfirmationStatus === "AUTO_CONFIRMED" ||
    (booking.returnConfirmationStatus === "DISPUTED" && booking.depositCents !== 0)
  ) {
    throw new Error("Nie można edytować — zwrot został zakończony");
  }

  if (booking.returnStatus === "SHIPPED" || booking.returnConfirmationStatus === "AWAITING_CONFIRMATION") {
    throw new Error("Zwrot został już wysłany i oczekuje na potwierdzenie właściciela");
  }

  if (booking.returnStatus === "DELIVERED") {
    throw new Error("Zwrot oczekuje na potwierdzenie odbioru");
  }

  if (returnCarrier === "InPost" && !booking.returnInpostPointCode) {
    throw new Error("Właściciel musi dodać punkt InPost do zwrotu w tej rezerwacji przed nadaniem przesyłki.");
  }

  const now = new Date();

  const data: Prisma.BookingUpdateManyMutationInput = {
    returnStatus,
    returnCarrier: returnCarrier || null,
    returnTrackingNumber: returnTrackingNumber || null,

    ...(returnStatus === "SHIPPED" && !booking.returnShippedAt
      ? { returnShippedAt: now }
      : {}),

  };

  const shouldRequestReturnConfirmation =
    returnStatus === "SHIPPED" &&
    booking.returnConfirmationStatus === "NOT_REQUESTED";

  if (shouldRequestReturnConfirmation) {
    data.returnConfirmationStatus = "AWAITING_CONFIRMATION";
    /* Sending is not evidence of receipt: do not start an automatic confirmation clock. */
    data.returnConfirmBy = null;
  }

  const updated = await prisma.booking.updateMany({
    where: {
      id: bookingId,
      renterId: userId,
      ...(cancelledIncidentReturn ? cancelledIncidentReturnWhere() : { status: { not: "CANCELLED" as const }, paymentStatus: "PAID" as const }),
      returnStatus: booking.returnStatus,
      returnConfirmationStatus: booking.returnConfirmationStatus,
      ...(!cancelledIncidentReturn ? { shippingStatus: "DELIVERED" as const, deliveryConfirmationStatus: { in: ["CONFIRMED" as const, "AUTO_CONFIRMED" as const] } } : {}),
      ...(returnCarrier === "InPost" ? { returnInpostPointCode: { not: null } } : {}),
    },
    data,
  });
  if (updated.count !== 1) {
    throw new Error("Stan rezerwacji uległ zmianie. Odśwież stronę.");
  }

  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath("/bookings");

  if (shouldRequestReturnConfirmation) {
    const ownerEmail = booking.owner?.email;

    if (ownerEmail) {
      const ref = `#${booking.bookingNumber}`;
      const title = booking.listing?.title ?? "Przedmiot";
      const s = fmt(booking.startDate);
      const e = fmt(booking.endDate);
      const inpostNumber = returnCarrier === "InPost" ? normalizeInpostNumber(returnTrackingNumber) : null;
      const inpostTrackingUrl = inpostNumber
        ? `https://inpost.pl/sledzenie-przesylek?number=${inpostNumber}`
        : null;

      await sendMail({
        to: ownerEmail,
        subject: `Zwrot wysłany ${ref}: ${title}`,
        html: `
<div style="font-family:Arial,Helvetica,sans-serif; font-size:14px; color:#111; line-height:1.5;">

  <p>Cześć ${booking.owner?.name ?? ""},</p>

  <p>Najemca oznaczył zwrot jako <strong>wysłany</strong>.</p>

  <div style="margin:16px 0; padding:16px; border:1px solid #e5e7eb; border-radius:8px; background:#fafafa;">
    <p style="margin:0 0 8px 0; font-size:16px; font-weight:600;">
      ${title}
    </p>

    <p style="margin:4px 0;">
      <strong>Numer rezerwacji:</strong> ${ref}
    </p>

    <p style="margin:4px 0;">
      <strong>Najemca:</strong> ${booking.renter?.name ?? "Użytkownik"}
    </p>

    <p style="margin:4px 0;">
      <strong>Daty rezerwacji:</strong> ${s} → ${e}
    </p>

    ${
      returnCarrier
        ? `
    <p style="margin:4px 0;">
      <strong>Przewoźnik zwrotu:</strong> ${returnCarrier}
    </p>
    `
        : ""
    }

    ${
      returnTrackingNumber
        ? `
    <p style="margin:4px 0;">
      <strong>Numer śledzenia zwrotu:</strong> ${returnTrackingNumber}
    </p>
    `
        : ""
    }
  </div>

  ${inpostTrackingUrl ? `
  <p style="margin:16px 0;">
    <a href="${inpostTrackingUrl}" style="color:#1d4ed8; font-weight:600;">
      Sprawdź aktualny status zwrotu w InPost →
    </a>
  </p>
  <p style="font-size:12px; color:#555;">Status może pojawić się po zarejestrowaniu przesyłki przez InPost.</p>
  ` : ""}

  <p>
    Gdy otrzymasz przedmiot, zaloguj się do panelu i potwierdź odbiór zwracanego przedmiotu.
  </p>

  <p>
    <a href="${process.env.APP_URL}/bookings/${booking.id}"
       style="display:inline-block; margin-top:12px; padding:12px 18px;
              background:#111827; color:white; text-decoration:none;
              border-radius:6px; font-weight:600;">
      Potwierdź zwrot
    </a>
  </p>

  <div style="margin-top:18px; padding:14px; background:#dbeafe; border:1px solid #93c5fd; border-radius:8px; color:#1e3a8a;">
    <strong>Ważne:</strong><br/>
    Potwierdź zwrot dopiero po faktycznym otrzymaniu przedmiotu.<br/>
    ${cancelledIncidentReturn ? "Potwierdzenie zapisuje odbiór przedmiotu i nie zmienia uzgodnionego zwrotu pieniędzy." : (booking.depositCents ?? 0) > 0 ? "Po potwierdzeniu zwrotu będzie można rozliczyć kaucję." : "Potwierdzenie odbioru zwrotu nie zmienia wcześniejszego rozliczenia najmu."}
  </div>

  ${emailSignature()}

</div>
        `,
      }).catch(error => {
        console.error("[RETURN] Could not notify owner of the saved return", { bookingId, error });
      });
    }
  }

}
