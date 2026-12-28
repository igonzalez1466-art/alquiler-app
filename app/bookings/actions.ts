"use server";

import { pilotAllows, pilotBookingMessage } from "@/app/lib/verificationPilot";
import { assertExceptionApproval, bookingDeliverySelection, type DeliveryMethod } from "@/app/lib/deliveryPolicy";
import { verifiedPhone } from "@/app/lib/phoneVerification";
import { earliestRentalStart, shippingOverlapWhere } from "@/app/lib/bookingShippingBuffer";
import { parseRentalDate, warsawCalendarDate } from "@/app/lib/rentalCalendarDate";


import { hasRequiredIdentity, getRequiredIdentity, IDENTITY_REQUIRED_MESSAGE, OWNER_IDENTITY_REQUIRED_MESSAGE } from "@/app/lib/identityRequirement";
import { hasPrivateListerDeclaration, PRIVATE_LISTER_BOOKING_BLOCKED, privateListerDeclarationSelect } from "@/app/lib/privateListerDeclaration";
import { assertMarketplaceAccountsActive } from "@/app/lib/marketplaceModeration";
import { effectiveMinimumRentalDays } from "@/app/lib/minimumRentalDays";

import { assertBookingAccountsAvailable } from "@/app/lib/bookingRestrictions";
import { prisma } from "@/app/lib/prisma";
import { getServerSession } from "next-auth/next";
import type { Session } from "next-auth";
import { authConfig } from "@/auth.config";
import { revalidatePath } from "next/cache";
import { sendMail } from "@/app/lib/mailer";
import { PAYMENT_WINDOW_MS } from "@/app/lib/paymentExpiry";
import { DEPOSITS_ENABLED } from "@/app/lib/features";
import {
  APPROVAL_WINDOW_MS,
  blockingBookingDates,
  getApprovalDeadline,
} from "@/app/lib/approvalExpiry";

// 1500 basis points = 15 %
const PLATFORM_FEE_RATE = 1500;

function fmt(d: Date | string) {
  const dt = new Date(d);

  return `${dt.getFullYear()}-${String(
    dt.getMonth() + 1
  ).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function diffDaysInclusive(startDate: Date, endDate: Date) {
  const start = new Date(startDate);
  start.setHours(0, 0, 0, 0);

  const end = new Date(endDate);
  end.setHours(0, 0, 0, 0);

  return Math.floor(
    (end.getTime() - start.getTime()) / 86400000
  ) + 1;
}

function baseUrl() {
  return (
    process.env.APP_URL ||
    process.env.NEXT_PUBLIC_BASE_URL ||
    process.env.NEXTAUTH_URL ||
    "http://localhost:3000"
  ).replace(/\/$/, "");
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => {
    const replacements: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };

    return replacements[char];
  });
}

function emailSignature() {
  return `
    <hr style="border:none;border-top:1px solid #eee;margin:18px 0;" />

    <p style="margin:0;font-size:13px;color:#555;">
      Pozdrawiamy,<br/>
      <strong>Zespół MojaSzafa</strong>
    </p>

    <p style="margin-top:6px;font-size:11px;color:#888;">
      Ta wiadomość została wysłana automatycznie —
      prosimy na nią nie odpowiadać.
    </p>
  `;
}

/* ============================================
   CREAR RESERVA
============================================ */

export async function createBookingAction(input: {
  listingId: string;
  startDate: string;
  endDate: string;
  agreedDeliveryMethod?: DeliveryMethod;
  deliveryExceptionRequested?: boolean;
}) {
  const session = (await getServerSession(
    authConfig
  )) as Session | null;

  const renterId = session?.user?.id;

  if (!renterId) {
    throw new Error("Zaloguj się, aby kontynuować.");
  }

  if (!await getRequiredIdentity(renterId)) throw new Error(IDENTITY_REQUIRED_MESSAGE);
  await assertBookingAccountsAvailable(renterId);
  const renterContact = await prisma.user.findUnique({ where: { id: renterId }, select: { phone: true, phoneVerifiedAt: true } });
  if (!verifiedPhone(renterContact)) throw new Error("Przed rezerwacją zweryfikuj numer telefonu w sekcji „Moje konto”.");

  const listing = await prisma.listing.findUnique({
    where: {
      id: input.listingId,
    },
    include: {
      user: true,
    },
  });

  if (!listing) {
    throw new Error("Nie znaleziono ogłoszenia.");
  }

  if (listing.isDraft || !listing.available || listing.moderationBlockedAt) throw new Error("Ten przedmiot nie jest obecnie dostępny do rezerwacji.");
  if (!hasRequiredIdentity(listing.user)) throw new Error(OWNER_IDENTITY_REQUIRED_MESSAGE);
  await assertBookingAccountsAvailable(listing.userId);
  if (listing.userId === renterId) {
    throw new Error("Nie możesz zarezerwować własnego przedmiotu.");
  }
  if (!hasPrivateListerDeclaration(listing)) throw new Error(PRIVATE_LISTER_BOOKING_BLOCKED);

  const start = parseRentalDate(input.startDate);
  const end = parseRentalDate(input.endDate);

  if (
    !start || !end
  ) {
    throw new Error("Nieprawidłowe daty.");
  }

  // Permite que inicio y fin sean el mismo día.
  if (end < start) {
    throw new Error(
      "La fecha de fin no puede ser anterior a la fecha de inicio."
    );
  }

  // Los importes quedan guardados en la reserva.
  const days = diffDaysInclusive(start, end);
  if (days < effectiveMinimumRentalDays(listing.minimumRentalDays)) throw new Error(`Minimalny okres wynajmu: ${effectiveMinimumRentalDays(listing.minimumRentalDays)} dni.`);
  const pricePerDay = listing.pricePerDay;
  const deposit = DEPOSITS_ENABLED ? (listing.fianza ?? 0) : 0;

  if (!pricePerDay || pricePerDay <= 0) {
    throw new Error(
      "Cena za dzień w ogłoszeniu jest nieprawidłowa."
    );
  }

  if (deposit < 0) {
    throw new Error("Kwota kaucji w ogłoszeniu jest nieprawidłowa.");
  }

  const pricePerDayCents = Math.round(pricePerDay * 100);
  const rentAmountCents = days * pricePerDayCents;
  const depositCents = Math.round(deposit * 100);

  const platformFeeCents = Math.round(
    (rentAmountCents * PLATFORM_FEE_RATE) / 10_000
  );

  const ownerPayoutCents =
    rentAmountCents - platformFeeCents;

  const booking = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Listing" WHERE id = ${input.listingId} FOR UPDATE`;
    const current = await tx.listing.findUnique({
      where: { id: input.listingId },
      select: { userId: true, available: true, isDraft: true, moderationBlockedAt: true,
        pricePerDay: true, minimumRentalDays: true, metodoEnvio: true, ...privateListerDeclarationSelect },
    });
    if (!current?.available || current.isDraft || current.moderationBlockedAt) throw new Error("Ten przedmiot nie jest obecnie dostępny do rezerwacji.");
    if (current.userId !== listing.userId || !hasPrivateListerDeclaration(current)) throw new Error(PRIVATE_LISTER_BOOKING_BLOCKED);
    if (current.pricePerDay !== listing.pricePerDay || current.minimumRentalDays !== listing.minimumRentalDays) {
      throw new Error("Warunki ogłoszenia się zmieniły. Sprawdź aktualną cenę i minimalny okres wynajmu.");
    }
    const delivery = bookingDeliverySelection(current.metodoEnvio, input.agreedDeliveryMethod, input.deliveryExceptionRequested === true, false);
    await assertMarketplaceAccountsActive(tx, renterId, current.userId);
    if (!pilotAllows(renterId, current.userId)) throw new Error(pilotBookingMessage);
    if (start.toISOString().slice(0, 10) < earliestRentalStart(warsawCalendarDate(new Date()), delivery.agreedDeliveryMethod)) throw new Error("Wybierz termin zgodny z metodą przekazania: odbiór osobisty od dziś, InPost najwcześniej pojutrze.");
    const overlapping = await tx.booking.findFirst({
      where: {
        listingId: input.listingId,
        ...blockingBookingDates(),
        ...shippingOverlapWhere(start, end, delivery.agreedDeliveryMethod),
      },
    });

    if (overlapping) {
      throw new Error("Ten termin jest już zarezerwowany.");
    }

    const created = await tx.booking.create({
      data: {
        listingId: input.listingId,
        renterId,
        ownerId: listing.userId,
        startDate: start,
        endDate: end,
        status: "PENDING",
        pricePerDayCents,
        rentAmountCents,
        platformFeeRate: PLATFORM_FEE_RATE,
        platformFeeCents,
        ownerPayoutCents,
        depositCents,
        ...delivery,
      },
      include: {
        renter: true,
        listing: {
          include: {
            user: true,
          },
        },
      },
    });
    await tx.conversation.create({
      data: { bookingId: created.id, listingId: created.listingId, buyerId: created.renterId, sellerId: created.ownerId },
    });
    return created;
  });

  const ref = `#${booking.bookingNumber}`;
  const title = listing.title ?? "twój przedmiot";
  const safeTitle = escapeHtml(title);
  const startFormatted = fmt(start);
  const endFormatted = fmt(end);

  if (booking.listing.user?.email) {
    await sendMail({
      to: booking.listing.user.email,
      subject: `Nowa prośba o rezerwację ${ref}: ${title}`,
      html: `
        <p>Cześć ${escapeHtml(
          booking.listing.user.name ?? ""
        )},</p>

        <p><strong>Numer rezerwacji:</strong> ${ref}</p>

        <p>
          ${escapeHtml(booking.renter?.name ?? "Użytkownik")}
          chce dokonać rezerwacji
          <strong>${safeTitle}</strong>.
        </p>

        <p>
          Daty:
          <strong>${startFormatted} → ${endFormatted}</strong>
        </p>

        <p>
          Możesz zaakceptować lub odrzucić rezerwację
          w swoim panelu.
        </p>
        <p>
          <strong>Masz 12 godzin od utworzenia prośby
          na jej akceptację.</strong>
          Jeśli nie zaakceptujesz jej w terminie,
          rezerwacja zostanie anulowana.
        </p>
        ${emailSignature()}
      `,
    });
  }

  if (booking.renter?.email) {
    await sendMail({
      to: booking.renter.email,
      subject: `Wniosek ${ref} wysłany na ${title}`,
      html: `
        <p>Cześć ${escapeHtml(booking.renter.name ?? "")},</p>

        <p><strong>Numer rezerwacji:</strong> ${ref}</p>

        <p>
          Twoje zgłoszenie dotyczące
          <strong>${safeTitle}</strong>
          (${startFormatted} → ${endFormatted})
          zostało wysłane do właściciela.
        </p>

        <p>
          Poinformujemy Cię, gdy właściciel je zatwierdzi.
        </p>
        <p>
          Właściciel ma
          <strong>12 godzin od utworzenia prośby
          na jej akceptację.</strong>
          Jeśli nie zaakceptuje jej w terminie,
          rezerwacja zostanie anulowana.
        </p>
        ${emailSignature()}
      `,
    });
  }

  revalidatePath("/bookings");
  revalidatePath(`/listing/${listing.id}`);

  return {
    bookingId: booking.id,
    status: booking.status,
  };
}

/* ============================================
   ACEPTAR RESERVA
============================================ */

export async function approveBookingAction(
  bookingId: string,
  acceptedExceptionMethod?: DeliveryMethod
) {
  const session = (await getServerSession(
    authConfig
  )) as Session | null;

  const userId = session?.user?.id;

  if (!userId) {
    throw new Error("Zaloguj się, aby kontynuować.");
  }

  const booking = await prisma.booking.findUnique({
    where: {
      id: bookingId,
    },
    include: {
      listing: {
        include: {
          user: true,
        },
      },
      renter: true,
    },
  });

  if (!booking) {
    throw new Error("Nie znaleziono rezerwacji.");
  }

  if (booking.ownerId !== userId || booking.listing.userId !== userId) {
    throw new Error("Brak uprawnień.");
  }

  await assertBookingAccountsAvailable(userId, booking.renterId);
  if (!verifiedPhone(booking.listing.user)) {
    throw new Error("Przed zaakceptowaniem rezerwacji zweryfikuj numer telefonu w sekcji „Moje konto”.");
  }

  assertExceptionApproval(booking, acceptedExceptionMethod);
  if (booking.status !== "PENDING") {
    throw new Error("Ta rezerwacja została już przetworzona.");
  }
    if (getApprovalDeadline(booking.createdAt) <= new Date()) {
    throw new Error(
      "Termin akceptacji minął. Prośbę o rezerwację można zaakceptować w ciągu 12 godzin od jej utworzenia."
    );
  }

  const days = diffDaysInclusive(
    booking.startDate,
    booking.endDate
  );

  // Conserva los importes guardados. El fallback mantiene
  // compatibilidad con solicitudes antiguas sin snapshot.
  const pricePerDayCents =
    booking.pricePerDayCents ??
    Math.round(booking.listing.pricePerDay * 100);

  const rentAmountCents =
    booking.rentAmountCents ?? days * pricePerDayCents;

  const depositCents = DEPOSITS_ENABLED
    ? booking.depositCents ?? Math.round((booking.listing.fianza ?? 0) * 100)
    : 0;

  const platformFeeRate =
    booking.platformFeeRate ?? PLATFORM_FEE_RATE;

  const platformFeeCents =
    booking.platformFeeCents ??
    Math.round(
      (rentAmountCents * platformFeeRate) / 10_000
    );

  const ownerPayoutCents =
    booking.ownerPayoutCents ??
    rentAmountCents - platformFeeCents;

  if (pricePerDayCents <= 0 || rentAmountCents <= 0) {
    throw new Error(
      "Kwota najmu w rezerwacji jest nieprawidłowa."
    );
  }

  if (depositCents < 0) {
    throw new Error("Kwota kaucji w rezerwacji jest nieprawidłowa.");
  }

  const { approved, paymentDueAt } = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Listing" WHERE id = ${booking.listingId} FOR UPDATE`;
    const approvedAt = Date.now();
    const paymentDueAt = new Date(approvedAt + PAYMENT_WINDOW_MS);
    const approved = await tx.booking.updateMany({
      where: {
        id: bookingId,
        status: "PENDING",
        createdAt: {
          gt: new Date(approvedAt - APPROVAL_WINDOW_MS),
        },
      },
      data: {
        status: "AWAITING_PAYMENT",
        paymentStatus: "PENDING",
        paymentDueAt,
        ...(booking.deliveryExceptionRequested ? { deliveryExceptionAcceptedAt: new Date(approvedAt), deliveryExceptionAcceptedById: userId } : {}),
        cancelledAt: null,
        amountCents: rentAmountCents,
        pricePerDayCents,
        rentAmountCents,
        platformFeeRate,
        platformFeeCents,
        ownerPayoutCents,
        depositCents,
      },
    });
    return { approved, paymentDueAt };
  });

  if (approved.count !== 1) {
    throw new Error(
      "Ta rezerwacja została już przetworzona."
    );
  }

  const ref = `#${booking.bookingNumber}`;
  const title = booking.listing.title ?? "twój przedmiot";
  const safeTitle = escapeHtml(title);
  const startFormatted = fmt(booking.startDate);
  const endFormatted = fmt(booking.endDate);
  const totalCents = rentAmountCents + depositCents;

  const totalFormatted =
    `${new Intl.NumberFormat("pl-PL").format(
      totalCents / 100
    )} zł`;

  const deadlineFormatted = new Intl.DateTimeFormat(
    "pl-PL",
    {
      timeZone: "Europe/Warsaw",
      dateStyle: "short",
      timeStyle: "short",
    }
  ).format(paymentDueAt);

  const bookingUrl =
    `${baseUrl()}/bookings/${booking.id}`;

  if (booking.renter?.email) {
    await sendMail({
      to: booking.renter.email,
      subject: `Rezerwacja potwierdzona ${ref}: ${title}`,
      html: `
        <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;line-height:1.5;">
          <p>Cześć ${escapeHtml(
            booking.renter.name ?? ""
          )},</p>

          <p>
            Twoja rezerwacja została
            <strong>zatwierdzona przez właściciela</strong>.
          </p>

          <div style="margin:16px 0;padding:16px;border:1px solid #e5e7eb;border-radius:8px;background:#fafafa;">
            <p style="margin:0 0 8px;font-size:16px;font-weight:600;">
              ${safeTitle}
            </p>

            <p><strong>Numer rezerwacji:</strong> ${ref}</p>
            ${booking.agreedDeliveryMethod ? `<p><strong>Przekazanie i zwrot:</strong> ${booking.agreedDeliveryMethod === "PERSONAL" ? "Odbiór osobisty" : "InPost"}${booking.deliveryExceptionRequested ? " — zaakceptowany wyjątek" : ""}</p>` : ""}

            <p>
              <strong>Daty:</strong>
              ${startFormatted} → ${endFormatted}
            </p>

            <p>
              <strong>Kwota do zapłaty:</strong>
              ${totalFormatted}
            </p>
          </div>

          <p>
            Aby sfinalizować rezerwację,
            dokonaj płatności w aplikacji.
          </p>

          <p>
            <a
              href="${escapeHtml(bookingUrl + "/pay")}"
              style="display:inline-block;margin-top:12px;padding:12px 18px;background:#16a34a;color:white;text-decoration:none;border-radius:6px;font-weight:600;"
            >
              Opłać rezerwację
            </a>
          </p>

          <p>
            Jeśli przedmiot będzie wysłany przez InPost, punktem dostawy
            stanie się punkt zapisany w Twoim profilu w chwili opłacenia
            rezerwacji. Będzie widoczny dla właściciela w szczegółach
            rezerwacji. Nie musisz go osobno potwierdzać. Jeśli chcesz
            użyć innego punktu, zmień go w tej rezerwacji przed nadaniem
            przesyłki. Jeśli nie masz punktu w profilu, dodaj go bezpośrednio
            w rezerwacji po opłaceniu.
            <a href="${escapeHtml(bookingUrl)}">Przejdź do rezerwacji</a>.
          </p>

          <div style="margin-top:18px;padding:14px;background:#fef3c7;border:1px solid #fcd34d;border-radius:8px;">
            <strong>Ważne:</strong><br/>

            Na opłacenie rezerwacji masz
            <strong>12 godzin od zatwierdzenia</strong>.
            <br/><br/>

            <strong>Termin płatności:</strong>
            ${deadlineFormatted} (czas polski).
            <br/><br/>

            Jeśli płatność nie zostanie dokonana w terminie,
            rezerwacja zostanie anulowana.
            <br/><br/>

            Po potwierdzeniu płatności otrzymasz
            kolejne powiadomienie.
          </div>

          ${emailSignature()}
        </div>
      `,
    }).catch(() => console.error("[BOOKING] Approval notification failed", booking.id));
  }

  if (booking.listing.user?.email) {
    await sendMail({
      to: booking.listing.user.email,
      subject: `Potwierdziłeś rezerwację ${ref}: ${title}`,
      html: `
        <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;line-height:1.5;">
          <p>Cześć ${escapeHtml(
            booking.listing.user.name ?? ""
          )},</p>

          <p>
            Pomyślnie
            <strong>zatwierdziłeś rezerwację</strong>.
          </p>

          <div style="margin:16px 0;padding:16px;border:1px solid #e5e7eb;border-radius:8px;background:#fafafa;">
            <p style="margin:0 0 8px;font-size:16px;font-weight:600;">
              ${safeTitle}
            </p>

            <p><strong>Numer rezerwacji:</strong> ${ref}</p>
            ${booking.agreedDeliveryMethod ? `<p><strong>Przekazanie i zwrot:</strong> ${booking.agreedDeliveryMethod === "PERSONAL" ? "Odbiór osobisty" : "InPost"}${booking.deliveryExceptionRequested ? " — zaakceptowany wyjątek" : ""}</p>` : ""}

            <p>
              <strong>Klient:</strong>
              ${escapeHtml(
                booking.renter?.name ?? "Użytkownik"
              )}
            </p>

            <p>
              <strong>Daty:</strong>
              ${startFormatted} → ${endFormatted}
            </p>
          </div>

          <p>
            Rezerwacja oczekuje teraz na dokonanie
            płatności przez klienta.
          </p>

          <p>
            Termin płatności:
            <strong>${deadlineFormatted}</strong>
            (czas polski).
          </p>

          <p>
            Otrzymasz osobne powiadomienie e-mail,
            gdy płatność zostanie potwierdzona.
          </p>

          <div style="margin-top:18px;padding:14px;background:#fee2e2;border:1px solid #fca5a5;border-radius:8px;color:#991b1b;">
            <strong>Ważne:</strong><br/>
            Nie przekazuj przedmiotu do momentu
            potwierdzenia płatności w aplikacji.
          </div>

          <p>
            <a
              href="${escapeHtml(bookingUrl)}"
              style="display:inline-block;margin-top:14px;padding:10px 16px;background:#111827;color:white;text-decoration:none;border-radius:6px;"
            >
              Zobacz szczegóły rezerwacji
            </a>
          </p>

          ${emailSignature()}
        </div>
      `,
    }).catch(() => console.error("[BOOKING] Approval notification failed", booking.id));
  }

  revalidatePath("/bookings");
  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath(`/listing/${booking.listingId}`);

  return {
    ok: true,
  };
}

/* ============================================
   RECHAZAR RESERVA Y CERRAR CHAT
============================================ */

export async function rejectBookingAction(
  bookingId: string
) {
  const session = (await getServerSession(
    authConfig
  )) as Session | null;

  const userId = session?.user?.id;

  if (!userId) {
    throw new Error("Zaloguj się, aby kontynuować.");
  }

  const booking = await prisma.booking.findUnique({
    where: {
      id: bookingId,
    },
    include: {
      listing: {
        include: {
          user: true,
        },
      },
      renter: true,
    },
  });

  if (!booking) {
    throw new Error("Nie znaleziono rezerwacji.");
  }

  if (booking.listing.userId !== userId) {
    throw new Error("Brak uprawnień.");
  }

  if (booking.status !== "PENDING") {
    throw new Error(
      "Można odrzucić tylko oczekujące rezerwacje."
    );
  }

  // Check the booking and payment together in case either changed since the read.
  const rejected = await prisma.booking.updateMany({
    where: {
      id: bookingId,
      listing: { userId },
      status: "PENDING",
      cancelledAt: null,
      paymentStatus: "PENDING",
      paidAt: null,
      paymentRef: null,
      refundedAt: null,
      rentRefundedCents: 0,
      ownerTransferId: null,
      depositStatus: "NONE",
      depositPaidAt: null,
      depositPaymentIntentId: null,
      depositChargeId: null,
      depositRefundId: null,
      depositTransferId: null,
      settlementCompletedAt: null,
      settlementOperations: { none: {} },
    },
    data: {
      status: "CANCELLED",
      paymentStatus: "CANCELLED",
      cancelledAt: new Date(),
    },
  });

  if (rejected.count !== 1) {
    throw new Error(
      "Ta rezerwacja została już przetworzona."
    );
  }

  const ref = `#${booking.bookingNumber}`;
  const title = booking.listing.title ?? "twój przedmiot";
  const safeTitle = escapeHtml(title);
  const startFormatted = fmt(booking.startDate);
  const endFormatted = fmt(booking.endDate);

  const listingUrl =
    `${baseUrl()}/listing/${booking.listingId}`;

  if (booking.renter?.email) {
    await sendMail({
      to: booking.renter.email,
      subject: `Rezerwacja odrzucona ${ref}: ${title}`,
      html: `
        <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;line-height:1.5;">
          <p>Cześć ${escapeHtml(
            booking.renter.name ?? ""
          )},</p>

          <p>
            Niestety właściciel odrzucił Twoją rezerwację.
          </p>

          <div style="margin:16px 0;padding:16px;border:1px solid #e5e7eb;border-radius:8px;background:#fafafa;">
            <p><strong>${safeTitle}</strong></p>
            <p><strong>Numer rezerwacji:</strong> ${ref}</p>

            <p>
              <strong>Daty:</strong>
              ${startFormatted} → ${endFormatted}
            </p>
          </div>

          <p>
            Możesz spróbować wybrać inne daty
            lub znaleźć podobny przedmiot dostępny
            w tym terminie.
          </p>

          <p>
            <a href="${escapeHtml(listingUrl)}">
              Zobacz ogłoszenie
            </a>
          </p>

          ${emailSignature()}
        </div>
      `,
    });
  }

  if (booking.listing.user?.email) {
    await sendMail({
      to: booking.listing.user.email,
      subject: `Odrzuciłeś rezerwację ${ref}: ${title}`,
      html: `
        <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;line-height:1.5;">
          <p>Cześć ${escapeHtml(
            booking.listing.user.name ?? ""
          )},</p>

          <p>
            Pomyślnie
            <strong>odrzuciłeś rezerwację</strong>.
          </p>

          <div style="margin:16px 0;padding:16px;border:1px solid #e5e7eb;border-radius:8px;background:#fafafa;">
            <p><strong>${safeTitle}</strong></p>
            <p><strong>Numer rezerwacji:</strong> ${ref}</p>

            <p>
              <strong>Klient:</strong>
              ${escapeHtml(
                booking.renter?.name ?? "Użytkownik"
              )}
            </p>

            <p>
              <strong>Daty:</strong>
              ${startFormatted} → ${endFormatted}
            </p>
          </div>

          <p>
            <strong>Rezerwacja została anulowana.</strong>
            Te terminy mogą być ponownie dostępne
            dla innych klientów.
          </p>

          <p>
            <a href="${escapeHtml(listingUrl)}">
              Zobacz ogłoszenie
            </a>
          </p>

          ${emailSignature()}
        </div>
      `,
    });
  }

  revalidatePath("/bookings");
  revalidatePath("/chat");
  revalidatePath(`/listing/${booking.listingId}`);

  return {
    ok: true,
    closedChat: true,
  };
}
