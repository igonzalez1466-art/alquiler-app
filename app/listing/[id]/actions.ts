"use server";

import { pilotAllows } from "@/app/lib/verificationPilot";
import { bookingDeliverySelection } from "@/app/lib/deliveryPolicy";

import { isSzukamEnabled, isSzukamStagingEnabled } from "@/app/lib/szukamEnvironment";

import { hasPrivateListerDeclaration, privateListerDeclarationSelect } from "@/app/lib/privateListerDeclaration";
import { assertMarketplaceAccountsActive } from "@/app/lib/marketplaceModeration";
import { verifiedPhone } from "@/app/lib/phoneVerification";
import { earliestRentalStart, shippingOverlapWhere } from "@/app/lib/bookingShippingBuffer";


import { blockingBookingDates } from "@/app/lib/approvalExpiry";
import { accountIdentityUrl, getRequiredIdentity } from "@/app/lib/identityRequirement";
import { effectiveMinimumRentalDays } from "@/app/lib/minimumRentalDays";

import { assertBookingAccountsAvailable } from "@/app/lib/bookingRestrictions";
import { prisma } from "@/app/lib/prisma";
import { getServerSession } from "next-auth/next";
import type { Session } from "next-auth";
import { authConfig } from "@/auth.config";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { sendMail } from "@/app/lib/mailer";
import { DEPOSITS_ENABLED } from "@/app/lib/features";
import { matchesRequestAttributes } from "@/app/lib/szukamAttributes";
import { matchesExistingSzukamOfferCategory, isSzukamListing, szukamListingSelect, szukamRentCents } from "@/app/lib/szukam";
import { parseRentalDate, warsawCalendarDate } from "@/app/lib/rentalCalendarDate";

// 1500 basis points = 15 %
const PLATFORM_FEE_RATE = 1500;

/* ============================================================
   HELPERS
============================================================ */

function diffDaysInclusive(a: Date, b: Date) {
  const start = new Date(
    Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())
  );

  const end = new Date(
    Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())
  );

  return (
    Math.floor(
      (end.getTime() - start.getTime()) / 86_400_000
    ) + 1
  );
}

function pluralPLDay(n: number) {
  return n === 1 ? "dzień" : "dni";
}

function getEmailBaseUrl(): string {
  const raw =
    process.env.APP_URL || "http://localhost:3000";

  return raw.endsWith("/") ? raw.slice(0, -1) : raw;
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

/* ============================================================
   START CHAT
============================================================ */

export async function startChatAction(formData: FormData) {
  const session = (await getServerSession(
    authConfig
  )) as Session | null;

  const currentUserId = session?.user?.id;

  if (!currentUserId) {
    redirect("/login");
  }

  const listingId =
    formData.get("listingId")?.toString();

  const ownerId =
    formData.get("ownerId")?.toString();

  if (!listingId || !ownerId) {
    throw new Error("Uzupełnij wymagane dane.");
  }

  if (currentUserId === ownerId) {
    redirect("/");
  }

  const conversation = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Listing" WHERE id = ${listingId} FOR UPDATE`;
    const listing = await tx.listing.findUnique({ where: { id: listingId }, select: { userId: true, isDraft: true, available: true, moderationBlockedAt: true } });
    if (!listing || listing.isDraft || listing.moderationBlockedAt || listing.userId !== ownerId) throw new Error("Nie znaleziono ogłoszenia.");

    const existing = await tx.conversation.findFirst({ where: { listingId, buyerId: currentUserId, bookingId: null }, select: { id: true } });
    if (existing) return existing;
    if (!listing.available) throw new Error("To ogłoszenie jest niedostępne.");
    await assertMarketplaceAccountsActive(tx, currentUserId, ownerId);
    return tx.conversation.create({ data: { listingId, buyerId: currentUserId, sellerId: ownerId }, select: { id: true } });
  });

  redirect(`/chat/${conversation.id}`);
}

/* ============================================================
   CREATE BOOKING
============================================================ */

export async function createBookingAction(
  formData: FormData
) {
  const session = (await getServerSession(
    authConfig
  )) as Session | null;

  const renterId = session?.user?.id;

  if (!renterId) {
    redirect("/login");
  }

  if (!await getRequiredIdentity(renterId)) redirect(accountIdentityUrl(`/listing/${formData.get("listingId")?.toString() ?? ""}`));
  await assertBookingAccountsAvailable(renterId);
  const renterContact = await prisma.user.findUnique({ where: { id: renterId }, select: { phone: true, phoneVerifiedAt: true } });
  if (!verifiedPhone(renterContact)) {
    redirect(`/account?returnTo=${encodeURIComponent(`/listing/${formData.get("listingId")?.toString() ?? ""}`)}#telefon`);
  }

  const listingId =
    formData.get("listingId")?.toString();

  const startStr =
    formData.get("startDate")?.toString();

  const endStr =
    formData.get("endDate")?.toString();
  const szukamOfferId = formData.get("szukamOfferId")?.toString();
  const bookingErrorUrl = szukamOfferId
    ? `/listing/${listingId}?szukam=${encodeURIComponent(szukamOfferId)}&blad=`
    : `/listing/${listingId}?blad=`;
  if (szukamOfferId && !isSzukamEnabled()) redirect("/listing");

  if (!listingId || !startStr || !endStr) {
    redirect(
      `/listing/${listingId ?? ""}?blad=brak-danych`
    );
  }

  const startDate = parseRentalDate(startStr);
  const endDate = parseRentalDate(endStr);

  if (
    !startDate || !endDate
  ) {
    redirect(
      `/listing/${listingId}?blad=nieprawidlowe-daty`
    );
  }

  // Permite una reserva con inicio y fin el mismo día.
  if (endDate < startDate) {
    redirect(
      `/listing/${listingId}?blad=data-zakonczenia-przed-poczatkiem`
    );
  }

  const listing = await prisma.listing.findUnique({
    where: {
      id: listingId,
    },
    select: {
      id: true,
      title: true,
      pricePerDay: true,
      minimumRentalDays: true,
      fianza: true,
      userId: true,
      available: true,
      isDraft: true,
      moderationBlockedAt: true,
      ...privateListerDeclarationSelect,
      user: {
        select: {
          email: true,
          name: true,
        },
      },
    },
  });

  if (!listing) {
    redirect(
      `/listing/${listingId}?blad=ogloszenie-nie-istnieje`
    );
  }

  await assertBookingAccountsAvailable(listing.userId);
  if (listing.userId === renterId) {
    redirect(
      `/listing/${listingId}?blad=wlasne-ogloszenie`
    );
  }

  if (!await getRequiredIdentity(listing.userId)) redirect(`/listing/${listingId}?blad=tozsamosc-wlasciciela`);

  if (listing.isDraft || listing.available === false || listing.moderationBlockedAt) {
    redirect(
      `/listing/${listingId}?blad=ogloszenie-niedostepne`
    );
  }
  if (!hasPrivateListerDeclaration(listing)) redirect(`/listing/${listingId}?blad=oswiadczenie-wlasciciela`);

  /* ==========================================================
     SNAPSHOT ECONÓMICO
  ========================================================== */

  const days = diffDaysInclusive(startDate, endDate);
  if (days < effectiveMinimumRentalDays(listing.minimumRentalDays)) redirect(`/listing/${listingId}?blad=zbyt-krotki-okres`);

  if (days <= 0) {
    redirect(
      `/listing/${listingId}?blad=nieprawidlowe-daty`
    );
  }

  if (
    !listing.pricePerDay ||
    listing.pricePerDay <= 0
  ) {
    redirect(
      `/listing/${listingId}?blad=nieprawidlowa-cena`
    );
  }

  if (
    DEPOSITS_ENABLED &&
    listing.fianza !== null &&
    listing.fianza < 0
  ) {
    redirect(
      `/listing/${listingId}?blad=nieprawidlowa-kaucja`
    );
  }

  const pricePerDayCents = listing.pricePerDay * 100;
  const rentAmountCents = days * pricePerDayCents;
  const depositCents = DEPOSITS_ENABLED ? (listing.fianza ?? 0) * 100 : 0;

  const platformFeeCents = Math.round(
    (rentAmountCents * PLATFORM_FEE_RATE) / 10_000
  );

  const ownerPayoutCents =
    rentAmountCents - platformFeeCents;

  /* ==========================================================
     CREACIÓN Y COMPROBACIÓN DE FECHAS
  ========================================================== */

  const booking = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Listing" WHERE id = ${listingId} FOR UPDATE`;
    const current = await tx.listing.findUnique({
      where: { id: listingId },
      select: szukamListingSelect,
    });
    if (!current?.available || current.isDraft || current.moderationBlockedAt) redirect(`/listing/${listingId}?blad=ogloszenie-niedostepne`);
    if (current.userId !== listing.userId || !hasPrivateListerDeclaration(current)) redirect(`/listing/${listingId}?blad=oswiadczenie-wlasciciela`);
    if (current.pricePerDay !== listing.pricePerDay || current.minimumRentalDays !== listing.minimumRentalDays) {
      redirect(bookingErrorUrl + "ogloszenie-zmienione");
    }
    if (szukamOfferId) {
      const offer = await tx.szukamOffer.findUnique({
        where: {id: szukamOfferId},
        include: {request: true, booking: {select: {id: true}}},
      });
      if (!offer || offer.listingId !== listingId || offer.request.renterId !== renterId) redirect("/szukam?error=offer");
      if (offer.booking) redirect(`/bookings/${offer.booking.id}`);
      if (!isSzukamListing(current,offer.request) || !matchesExistingSzukamOfferCategory(offer.request.category, current.category, current.garmentType) || !matchesRequestAttributes(offer.request,current) ||
          startStr !== offer.request.startDate.toISOString().slice(0, 10) ||
          endStr !== offer.request.endDate.toISOString().slice(0, 10) ||
          startStr < warsawCalendarDate(new Date()) ||
          szukamRentCents(current.pricePerDay, current.minimumRentalDays, offer.request.startDate, offer.request.endDate) !== offer.rentAmountCents ||
          rentAmountCents !== offer.rentAmountCents) redirect("/szukam?error=offer");
    }
    const delivery = bookingDeliverySelection(current.metodoEnvio, formData.get("agreedDeliveryMethod"), formData.get("deliveryExceptionRequested") === "true", !!szukamOfferId);
    await assertMarketplaceAccountsActive(tx, renterId, current.userId);
    if (!pilotAllows(renterId, current.userId)) redirect(bookingErrorUrl + "pilot");
    if (startDate.toISOString().slice(0, 10) < earliestRentalStart(warsawCalendarDate(new Date()), delivery.agreedDeliveryMethod)) redirect(bookingErrorUrl + "termin-za-wczesny");
    const overlap = await tx.booking.findFirst({
      where: {
        listingId,
        ...blockingBookingDates(),
        ...shippingOverlapWhere(startDate, endDate, delivery.agreedDeliveryMethod),
      },
      select: {
        id: true,
      },
    });

    if (overlap) {
      redirect(
        bookingErrorUrl + "termin-jest-zajety"
      );
    }

    const newBooking = await tx.booking.create({
      data: {
        listingId,
        renterId,
        ownerId: listing.userId,
        startDate,
        endDate,
        status: "PENDING",
        pricePerDayCents,
        rentAmountCents,
        platformFeeRate: PLATFORM_FEE_RATE,
        platformFeeCents,
        ownerPayoutCents,
        depositCents,
        ...delivery,
        ...(szukamOfferId ? {szukamOfferId} : {}),
      },
      select: {
        id: true,
        bookingNumber: true,
        startDate: true,
        endDate: true,
        status: true,
        pricePerDayCents: true,
        rentAmountCents: true,
        platformFeeRate: true,
        platformFeeCents: true,
        ownerPayoutCents: true,
        depositCents: true,
      },
    });

    await tx.conversation.create({
      data: { bookingId: newBooking.id, listingId, buyerId: renterId, sellerId: listing.userId },
    });

    return newBooking;
  });

  if (szukamOfferId && !isSzukamStagingEnabled()) redirect(`/bookings/${booking.id}`);

  const renter = await prisma.user.findUnique({
    where: {
      id: renterId,
    },
    select: {
      email: true,
      name: true,
    },
  });

  /* ==========================================================
     IMPORTES Y FORMATO PARA EMAIL
  ========================================================== */

  const alquiler = rentAmountCents / 100;
  const fianza = depositCents / 100;
  const total = (rentAmountCents + depositCents) / 100;
  const platformFeePercent = PLATFORM_FEE_RATE / 100;
  const platformFee = platformFeeCents / 100;
  const ownerEarnings = ownerPayoutCents / 100;

  const d = (value: Date) =>
    value.toLocaleDateString("pl-PL", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });

  const moneyPLN = (value: number) =>
    `${new Intl.NumberFormat("pl-PL").format(value)} zł`;

  const baseUrl = getEmailBaseUrl();
  const ref = `#${booking.bookingNumber}`;
  const ownerTo = listing.user?.email?.trim() || "";
  const renterTo = renter?.email?.trim() || "";
  const bookingUrl = `${baseUrl}/bookings/${booking.id}`;

  /* ==========================================================
     EMAILS
  ========================================================== */

  await Promise.allSettled([
    ownerTo
      ? sendMail({
          to: ownerTo,
          subject:
            `Nowa prośba o rezerwację ${ref}: ${listing.title}`,
          html: `
            <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;line-height:1.5;">
              <p>Cześć ${listing.user?.name ?? ""},</p>

              <p>
                Otrzymałeś nową prośbę o rezerwację.
              </p>

              <div style="margin:16px 0;padding:16px;border:1px solid #e5e7eb;border-radius:8px;background:#fafafa;">
                <p style="margin:0 0 8px;font-size:16px;font-weight:600;">
                  ${listing.title}
                </p>

                <p style="margin:4px 0;">
                  <strong>Numer rezerwacji:</strong>
                  ${ref}
                </p>

                <p style="margin:4px 0;">
                  <strong>Daty:</strong>
                  ${d(startDate)} → ${d(endDate)}
                  (${days} ${pluralPLDay(days)})
                </p>

                <p style="margin:4px 0;">
                  <strong>Koszt najmu:</strong>
                  ${moneyPLN(alquiler)}
                </p>

                <p style="margin:4px 0;">
                  <strong>
                    Prowizja MojaSzafa (${platformFeePercent}%):
                  </strong>
                  −${moneyPLN(platformFee)}
                </p>

                <p style="margin:8px 0 4px;padding-top:8px;border-top:1px solid #e5e7eb;">
                  <strong>Twoje wynagrodzenie:</strong>

                  <span style="font-weight:700;color:#047857;font-size:15px;">
                    ${moneyPLN(ownerEarnings)}
                  </span>
                </p>

                ${
                  fianza > 0
                    ? `
                      <p style="margin:8px 0 4px;">
                        <strong>Kaucja (zwrotna):</strong>
                        ${moneyPLN(fianza)}
                      </p>
                    `
                    : ""
                }

                <p style="margin:8px 0 4px;font-size:12px;color:#6b7280;">
                  Prowizja MojaSzafa jest naliczana wyłącznie
                  od kosztu najmu.
                </p>

                <p style="margin:10px 0 4px;">
                  <strong>Klient:</strong>
                  ${renter?.name ?? "Użytkownik"}
                </p>
              </div>

              <p>
                Status rezerwacji:
                <strong>Oczekuje na Twoją decyzję</strong>
              </p>

              <p>
                Zaloguj się do panelu i zdecyduj,
                czy chcesz zaakceptować lub odrzucić tę rezerwację.
              </p>
              <p>
                <strong>Masz 12 godzin od utworzenia prośby
                na jej akceptację.</strong>
                Jeśli nie zaakceptujesz jej w terminie,
                rezerwacja zostanie anulowana.
              </p>
              <p>
                <a
                  href="${bookingUrl}"
                  style="display:inline-block;margin-top:10px;padding:10px 16px;background:#111827;color:white;text-decoration:none;border-radius:6px;font-weight:500;"
                >
                  Zobacz rezerwację
                </a>
              </p>

              <div style="margin-top:18px;padding:14px;background:#e0f2fe;border:1px solid #7dd3fc;border-radius:8px;">
                <strong>Ważne:</strong><br/>

                Płatność nie została jeszcze dokonana.<br/>

                Klient będzie mógł zapłacić dopiero po
                Twojej akceptacji rezerwacji.<br/><br/>

                Nie przekazuj przedmiotu przed potwierdzeniem
                płatności w aplikacji.
              </div>

              ${emailSignature()}
            </div>
          `,
        })
      : Promise.resolve(),

    renterTo
      ? sendMail({
          to: renterTo,
          subject: `Nowa rezerwacja: ${listing.title}`,
          html: `
            <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;line-height:1.5;">
              <p>Cześć ${renter?.name ?? ""},</p>

              <p>
                Dziękujemy za Twoje zgłoszenie rezerwacji.
              </p>

              <div style="margin:16px 0;padding:16px;border:1px solid #e5e7eb;border-radius:8px;background:#fafafa;">
                <p style="margin:0 0 8px;font-size:16px;font-weight:600;">
                  ${listing.title}
                </p>

                <p style="margin:4px 0;">
                  <strong>Numer rezerwacji:</strong>
                  ${ref}
                </p>

                <p style="margin:4px 0;">
                  <strong>Daty:</strong>
                  ${d(startDate)} → ${d(endDate)}
                  (${days} ${pluralPLDay(days)})
                </p>

                <p style="margin:4px 0;">
                  <strong>
                    Kwota do zapłaty (po akceptacji):
                  </strong>
                  ${moneyPLN(total)}
                </p>
              </div>

              <p>
                Status rezerwacji:
                <strong>
                  Oczekuje na zatwierdzenie przez właściciela
                </strong>
              </p>

              <p>
                Otrzymasz powiadomienie e-mail,
                gdy właściciel podejmie decyzję.
              </p>
                            <p>
                Właściciel ma
                <strong>12 godzin od utworzenia prośby
                na jej akceptację.</strong>
                Jeśli nie zaakceptuje jej w terminie,
                rezerwacja zostanie anulowana.
              </p>
              <p>
                <a
                  href="${bookingUrl}"
                  style="display:inline-block;margin-top:10px;padding:10px 16px;background:#111827;color:white;text-decoration:none;border-radius:6px;font-weight:500;"
                >
                  Zobacz rezerwację
                </a>
              </p>

              <div style="margin-top:18px;padding:14px;background:#fef3c7;border:1px solid #fcd34d;border-radius:8px;">
                <strong>Uwaga:</strong><br/>

                Na tym etapie nie dokonuj żadnej płatności.<br/>

                Płatność będzie możliwa dopiero po akceptacji
                rezerwacji przez właściciela.
              </div>

              ${emailSignature()}
            </div>
          `,
        })
      : Promise.resolve(),
  ]);

  revalidatePath(`/listing/${listingId}`);
  revalidatePath("/bookings");

  redirect(`/bookings/${booking.id}`);
}
