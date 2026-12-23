import { verifiedPhone } from "@/app/lib/phoneVerification";
import { personalHandover } from "@/app/lib/personalHandover";
import PersonalHandoverPin from "./_components/PersonalHandoverPin";
import { assignDefaultDeliveryPoint } from "@/app/lib/defaultDeliveryPoint";
import { canRecordDisputedDispatch } from "@/app/lib/incidentPolicy";
import { canReturnCancelledIncidentBooking } from "@/app/lib/cancelledIncidentReturn";
import { formatCalendarDate, rentalCalendarDate } from "@/app/lib/rentalCalendarDate";
import RenterCancellationPanel from "./_components/RenterCancellationPanel";
import { canRecordDispatchAt, canRenterCancelBooking, renterCancellationDeadline, readRenterCancellation } from "@/app/lib/renterCancellationPolicy";
import { isPaymentDeadlineExpired } from "@/app/lib/paymentDeadline";
import { bookingPaymentPresentation, financialRows, money, ownerRentalQuoteLabel, rentRefundRows } from "@/app/lib/panelHistory";
import { Suspense } from "react";
import InpostTracking from "./_components/InpostTracking";
import { isInpost, normalizeInpostNumber } from "@/app/lib/inpostTracking";
import { prisma } from "@/app/lib/prisma";
import { notFound, redirect } from "next/navigation";
import BookingIncidents from "@/app/bookings/[id]/_components/BookingIncidents";
import Link from "next/link";
import IdentityBadge from "@/app/components/IdentityBadge";
import { getSession } from "@/app/lib/auth";
import { canUploadBookingEvidence } from "@/app/lib/bookingEvidence";
import { canViewBookingEvidencePhoto } from "@/app/lib/bookingEvidenceVisibility";
import { hasIncident, incidentState, incidentTopics } from "@/app/lib/incidentCase";
import { ApproveButton } from "../_components/ApproveButton";
import RejectButton from "../_components/RejectButton";
import { isBookingChatClosed } from "@/app/lib/chatAccess";
import { openChatFromBookingAction } from "./actions";

import ShippingForm from "./_components/ShippingForm";
import BookingProgress from "./_components/BookingProgress";
import { isBookingDisplayComplete } from "@/app/lib/bookingDisplayStatus";
import BookingNextAction from "./_components/BookingNextAction";
import BookingActionFeedback from "./_components/BookingActionFeedback";
import BookingEvidencePhotos from "./_components/BookingEvidencePhotos";
import InpostDestination from "./_components/InpostDestination";
import ReturnForm from "./_components/ReturnForm";
import ReturnSection from "./_components/ReturnSection";
import FinalSettlementSummary from "./_components/FinalSettlementSummary";
import DepositClaimPanel from "./_components/DepositClaimPanel";
import RentOnlySettlementButton from "./_components/RentOnlySettlementButton";
import { canClaimNotReturned, claimReasonFromReturnIssue, readDepositClaim } from "@/app/lib/depositClaim";
import { readIssue, hasReturnReceipt } from "@/app/lib/logisticsIssue";

import ReceiptActions from "./_components/ReceiptActions";
import { canReceive, hasOpenDeliveryIncident } from "@/app/lib/logistics";
import { getApprovalDeadline } from "@/app/lib/approvalExpiry";
import { DEPOSITS_ENABLED } from "@/app/lib/features";

/* ============================================================
   HELPERS
============================================================ */

const fmt = (d?: Date | null) =>
  d
    ? d.toLocaleString("pl-PL", {
        timeZone: "Europe/Warsaw",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

const fmtDate = (d?: Date | null) =>
  d
    ? d.toLocaleDateString("pl-PL", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      })
    : "—";

const badge = (label: string, cls: string) => (
  <span className={`text-xs px-3 py-1.5 rounded-full border ${cls}`}>
    {label}
  </span>
);

const moneyCents = (value?: number | null) =>
  `${new Intl.NumberFormat("pl-PL", {
    maximumFractionDigits: 2,
  }).format((value ?? 0) / 100)} zł`;

function daysInclusive(a: Date, b: Date) {
  const start = new Date(a);
  start.setHours(0, 0, 0, 0);

  const end = new Date(b);
  end.setHours(0, 0, 0, 0);

  return (
    Math.floor(
      (end.getTime() - start.getTime()) / 86_400_000
    ) + 1
  );
}

/* ============================================================
   LABELS
============================================================ */

const statusLabel: Record<string, string> = {
  PENDING: "Oczekuje na akceptację",
  CONFIRMED: "Potwierdzona",
  AWAITING_PAYMENT: "Oczekuje na płatność",
  PAID: "Opłacona",
  COMPLETED: "Zakończona",
  CANCELLED: "Anulowana",
};

const statusClass: Record<string, string> = {
  PENDING: "bg-amber-100 text-amber-800 border-amber-200",
  CONFIRMED: "bg-sky-100 text-sky-800 border-sky-200",
  AWAITING_PAYMENT: "bg-blue-100 text-blue-800 border-blue-200",
  PAID: "bg-emerald-100 text-emerald-800 border-emerald-200",
  COMPLETED: "bg-emerald-100 text-emerald-800 border-emerald-200",
  CANCELLED: "bg-rose-100 text-rose-700 border-rose-200",
};

const shippingLabel: Record<string, string> = {
  NOT_REQUIRED: "Nie wymaga wysyłki",
  PENDING: "Oczekuje na przygotowanie",
  READY: "Gotowe do wysyłki",
  SHIPPED: "W drodze",
  DELIVERED: "Odbiór zapisany w MojaSzafa",
  LOST: "Zgubione lub uszkodzone",
  CANCELLED: "Anulowane",
};

const shippingClass: Record<string, string> = {
  NOT_REQUIRED: "bg-gray-100 text-gray-700 border-gray-200",
  PENDING: "bg-amber-100 text-amber-800 border-amber-200",
  READY: "bg-sky-100 text-sky-800 border-sky-200",
  SHIPPED: "bg-blue-100 text-blue-800 border-blue-200",
  DELIVERED: "bg-emerald-100 text-emerald-800 border-emerald-200",
  LOST: "bg-rose-100 text-rose-700 border-rose-200",
  CANCELLED: "bg-gray-100 text-gray-700 border-gray-200",
};

const deliveryConfirmLabel: Record<string, string> = {
  NOT_REQUESTED: "Nie wymaga potwierdzenia",
  AWAITING_CONFIRMATION: "Oczekuje na potwierdzenie odbioru",
  CONFIRMED: "Odbiór potwierdzony",
  DISPUTED: "Zgłoszono problem",
  AUTO_CONFIRMED: "Automatycznie potwierdzono",
};

const returnConfirmLabel: Record<string, string> = {
  NOT_REQUESTED: "Nie wymaga potwierdzenia",
  AWAITING_CONFIRMATION: "Czeka na potwierdzenie odbioru przez właściciela",
  CONFIRMED: "Odbiór przedmiotu potwierdzony",
  DISPUTED: "Zgłoszono problem",
  AUTO_CONFIRMED: "Automatycznie potwierdzono",
};

const depositLabel: Record<string, string> = {
  NONE: "Brak kaucji",
  PENDING: "Oczekuje",
  PAID: "Opłacona",
  REFUND_PENDING: "Zwrot kaucji w toku",
  REFUNDED: "Zwrócona",
  PARTIALLY_REFUNDED: "Częściowo zwrócona",
  RETAINED: "Zatrzymana",
  FAILED: "Błąd",
};

const depositClass: Record<string, string> = {
  NONE: "bg-gray-100 text-gray-700 border-gray-200",
  PENDING: "bg-amber-100 text-amber-800 border-amber-200",
  PAID: "bg-sky-100 text-sky-800 border-sky-200",
  REFUND_PENDING: "bg-amber-100 text-amber-800 border-amber-200",
  REFUNDED: "bg-emerald-100 text-emerald-800 border-emerald-200",
  PARTIALLY_REFUNDED: "bg-violet-100 text-violet-800 border-violet-200",
  RETAINED: "bg-rose-100 text-rose-700 border-rose-200",
  FAILED: "bg-rose-100 text-rose-700 border-rose-200",
};

function confirmationClass(status: string) {
  if (status === "AWAITING_CONFIRMATION") {
    return "bg-amber-50 text-amber-900 border-amber-200";
  }

  if (
    status === "CONFIRMED" ||
    status === "AUTO_CONFIRMED"
  ) {
    return "bg-emerald-50 text-emerald-900 border-emerald-200";
  }

  return "bg-gray-50 text-gray-700 border-gray-200";
}

/* ============================================================
   PAGE
============================================================ */

export default async function BookingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const session = await getSession();
  const userId = session?.user?.id ?? null;
  if (!userId) redirect(`/login?callbackUrl=${encodeURIComponent(`/bookings/${id}`)}`);

  const booking = await prisma.booking.findUnique({
    where: { id },
    select: {
      id: true,
      bookingNumber: true, agreedDeliveryMethod: true, deliveryExceptionRequested: true, deliveryExceptionAcceptedAt: true,
      listingId: true,
      renterId: true,
      ownerId: true,
      startDate: true,
      endDate: true,
      status: true,
      createdAt: true,
      cancelledAt: true,
      renterCancellation: true,
      conversation: { select: { id: true } },
      amountCents: true,
      rentSettlement: true,
      rentRefundedCents: true,

      paymentStatus: true,
      paidAt: true,
      paymentDueAt: true,

      // Snapshot económico
      pricePerDayCents: true,
      rentAmountCents: true,
      platformFeeRate: true,
      platformFeeCents: true,
      ownerPayoutCents: true,
      depositCents: true,

      // Fianza
      depositStatus: true,
      depositDecisionAt: true,
      depositClaim: true,
      settlementDecision: true,
      settlementCompletedAt: true,
      settlementLegacyReview: true,
      incidents: true,
      ownerTransferId: true,
      ownerTransferCents: true,
      depositTransferId: true,
      depositTransferredCents: true,
      depositRefundId: true,
      depositPaidAt: true,
      depositRefundedAt: true,
      depositRefundedCents: true,
      depositRetainedCents: true,
      depositLastError: true,

      // Entrega
      shippingStatus: true,
      carrier: true,
      szukamOffer: {select: {pickupFrom: true, pickupTo: true, request: {select: {district: true, city: true}}}},
      trackingNumber: true,
      shippedAt: true,
      deliveredAt: true,
      deliveryInpostPointCode: true,
      deliveryInpostPointAddress: true,

      deliveryConfirmationStatus: true,
      deliveryPinAttempts: true,
      deliveryConfirmedAt: true,
      deliveryConfirmBy: true,
      deliveryIssue: true,

      // Devolución
      returnStatus: true,
      returnCarrier: true,
      returnTrackingNumber: true,
      returnShippedAt: true,
      returnDeliveredAt: true,
      returnInpostPointCode: true,
      returnInpostPointAddress: true,

      returnConfirmationStatus: true,
      returnPinAttempts: true,
      returnConfirmedAt: true,
      returnConfirmBy: true,
      returnIssue: true,

      listing: {
        select: {
          id: true,
          title: true,
          fianza: true,
          pricePerDay: true,
          userId: true,
        },
      },

      renter: {
        select: {
          identityStatus: true,
          identityVerifiedAt: true,
          identityLivemode: true,
          id: true,
          name: true,
          email: true,
          phone: true,
          phoneVerifiedAt: true,
          preferredInpostPointCode: true,
          preferredInpostPointAddress: true,
        },
      },
      owner: {
        select: {
          identityStatus: true,
          identityVerifiedAt: true,
          identityLivemode: true,
          id: true,
          name: true,
          email: true,
          phone: true,
          phoneVerifiedAt: true,
          preferredInpostPointCode: true,
          preferredInpostPointAddress: true,
        },
      },
    },
  });

  if (!booking) {
    return notFound();
  }

  const isOwner =
    !!userId && booking.ownerId === userId;

  const isRenter =
    !!userId && booking.renterId === userId;
  if (!isOwner && !isRenter) return notFound();
  const defaultDeliveryPoint = booking.szukamOffer ? null : await assignDefaultDeliveryPoint(booking.id);
  if (defaultDeliveryPoint) {
    booking.deliveryInpostPointCode = defaultDeliveryPoint.deliveryInpostPointCode;
    booking.deliveryInpostPointAddress = defaultDeliveryPoint.deliveryInpostPointAddress;
  }
  const cancelledIncidentReturn = canReturnCancelledIncidentBooking(booking);
  const evidencePhotos = booking.paymentStatus === "PAID"
    ? await prisma.bookingEvidencePhoto.findMany({
        where: { bookingId: id },
        select: { id: true, stage: true, uploaderId: true, createdAt: true },
        orderBy: { createdAt: "asc" },
      })
    : [];
  const visibleEvidencePhotos = evidencePhotos.filter(photo => canViewBookingEvidencePhoto(booking, photo, userId));
  const contactVisible = (booking.paymentStatus === "PAID" || cancelledIncidentReturn) && (isOwner || isRenter);
  const counterpart = isOwner ? booking.renter : booking.owner;
  const ownerPhone = verifiedPhone(booking.owner);
  const renterPhone = verifiedPhone(booking.renter);
  const counterpartPhone = isOwner ? renterPhone : ownerPhone;
  const deliveryHandover = personalHandover(booking, "DELIVERY", userId);
  const returnHandover = personalHandover(booking, "RETURN", userId);

  const deliveryTracking = isInpost(booking.carrier) ? normalizeInpostNumber(booking.trackingNumber) : null;
  const returnTracking = isInpost(booking.returnCarrier) ? normalizeInpostNumber(booking.returnTrackingNumber) : null;
  const isCancelled =
    booking.status === "CANCELLED";
  const awaitingApproval = booking.status === "PENDING";

  const approvalDeadline = getApprovalDeadline(
    booking.createdAt
  );

  const approvalExpired =
    awaitingApproval && approvalDeadline <= new Date();

  const approvalDeadlineFormatted =
    new Intl.DateTimeFormat("pl-PL", {
      timeZone: "Europe/Warsaw",
      dateStyle: "short",
      timeStyle: "short",
    }).format(approvalDeadline);
  /* ==========================================================
     PLAZO DE PAGO
  ========================================================== */

  const awaitingPayment =
    booking.status === "AWAITING_PAYMENT" &&
    booking.paymentStatus === "PENDING";

  const paymentExpired = isPaymentDeadlineExpired(booking);

  const canPay =
    isRenter &&
    awaitingPayment &&
    (DEPOSITS_ENABLED || booking.depositCents === 0) &&
    booking.paymentDueAt !== null &&
    !paymentExpired;

  const paymentDeadline = booking.paymentDueAt
    ? new Intl.DateTimeFormat("pl-PL", {
        timeZone: "Europe/Warsaw",
        dateStyle: "short",
        timeStyle: "short",
      }).format(booking.paymentDueAt)
    : null;

  /* ==========================================================
     LOGÍSTICA
  ========================================================== */

  const logisticsEnabled =
    booking.paymentStatus === "PAID" || cancelledIncidentReturn;

  const dispatchWindowOpen = canRecordDispatchAt(booking.startDate);
  const openDeliveryIncident = hasOpenDeliveryIncident(booking);
  const canOwnerEditShipping =
    isOwner && logisticsEnabled && booking.status !== "CANCELLED" &&
    !booking.shippedAt && ["PENDING", "READY"].includes(booking.shippingStatus) &&
    ((!openDeliveryIncident && booking.deliveryConfirmationStatus !== "DISPUTED") || booking.incidents.some(canRecordDisputedDispatch));

  const deliveryLocked =
    booking.deliveryConfirmationStatus === "CONFIRMED" ||
    booking.deliveryConfirmationStatus === "AUTO_CONFIRMED";

  const returnLocked =
    booking.returnConfirmationStatus === "CONFIRMED" ||
    booking.returnConfirmationStatus === "AUTO_CONFIRMED";

  const renterCanConfirmDelivery = isRenter && canReceive(booking, "DELIVERY");
  const openReturnIncident = booking.incidents.some(incident => incident.stage === "RETURN" && incident.status !== "RESOLVED");
  const ownerCanConfirmReturn = isOwner && !openReturnIncident && (canReceive(booking, "RETURN") || cancelledIncidentReturn && ["SHIPPED", "DELIVERED"].includes(booking.returnStatus) && ["NOT_REQUESTED", "AWAITING_CONFIRMATION"].includes(booking.returnConfirmationStatus));
  const deliveryIncident = booking.incidents.find(incident => incident.stage === "DELIVERY");
  const reportedReceipt = deliveryIncident?.reportedDeliveryDate;

  const deliveryCompleted =
    booking.shippingStatus === "DELIVERED" &&
    deliveryLocked;

  const canRenterEditReturn =
    isRenter &&
    logisticsEnabled &&
    (deliveryCompleted || cancelledIncidentReturn) && !returnLocked &&
    !["SHIPPED", "DELIVERED"].includes(booking.returnStatus) &&
    (booking.returnConfirmationStatus !== "DISPUTED" || booking.depositCents === 0);

  /* ==========================================================
     IMPORTES
  ========================================================== */

  const days = daysInclusive(
    booking.startDate,
    booking.endDate
  );

  const pricePerDayCents =
    booking.pricePerDayCents ??
    (booking.listing?.pricePerDay ?? 0) * 100;

  const rentAmountCents =
    booking.rentAmountCents ??
    (days > 0 ? days * pricePerDayCents : 0);

  const depositCents =
    booking.depositCents ??
    (booking.depositStatus !== "NONE" ? (booking.listing?.fianza ?? 0) * 100 : 0);

  const renterCancellation = readRenterCancellation(booking.renterCancellation);
  const payment = bookingPaymentPresentation(booking);
  const rentRefund = payment.refund;
  const displayStatus = isBookingDisplayComplete(booking) ? "COMPLETED" : booking.status;
  const platformFeeRate =
    booking.platformFeeRate ?? 1500;

  const platformFeeCents =
    renterCancellation ? 0 : booking.platformFeeCents ??
    Math.round(
      (rentAmountCents * platformFeeRate) / 10_000
    );

  const ownerPayoutCents =
    renterCancellation ? 0 : booking.ownerPayoutCents ??
    rentAmountCents - platformFeeCents;

  const platformFeePercent = platformFeeRate / 100;

  /* ==========================================================
     FIANZA
  ========================================================== */

  const returnCompleted = returnLocked;

  const settlementPending =
    !!booking.settlementDecision &&
    !booking.settlementCompletedAt;

  const canOwnerManageDeposit =
    isOwner &&
    booking.paymentStatus === "PAID" &&
    returnCompleted &&
    !!booking.depositCents &&
    booking.depositCents > 0 &&
    (
      booking.depositStatus === "PAID" ||
      settlementPending
    );

  const bookingHasIncident = hasIncident(booking);
  const showIncidentSection = !isCancelled || bookingHasIncident || booking.incidents.length > 0;
  const currentIncidentState = bookingHasIncident ? incidentState(booking, userId) : null;
  const depositIncident = booking.returnIssue !== null || booking.depositClaim !== null || booking.returnConfirmationStatus === "DISPUTED";

  const paymentLabel =
    booking.paymentStatus === "PENDING" && paymentExpired ? "Termin płatności upłynął" : payment.label;

  const paymentClass =
    booking.paymentStatus === "PAID"
      ? "bg-emerald-100 text-emerald-800 border-emerald-200"
      : paymentExpired
        ? "bg-rose-100 text-rose-700 border-rose-200"
        : booking.status === "AWAITING_PAYMENT"
          ? "bg-amber-100 text-amber-800 border-amber-200"
          : "bg-gray-100 text-gray-800 border-gray-200";

  return (
    <div className="max-w-4xl min-w-0 mx-auto space-y-6">
      {/* HEADER */}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold">
            Szczegóły rezerwacji
          </h1>

          <span className="text-sm px-3 py-1 rounded-full bg-gray-100 text-gray-700 border">
            #{booking.bookingNumber}
          </span>
        </div>

        <Link
          href="/bookings"
          className="text-violet-700 underline"
        >
          ← Wróć
        </Link>
      </div>

      <BookingActionFeedback bookingId={id} />
      {booking.szukamOffer && <p className="surface-card p-4">
        Odbiór osobisty · {[booking.szukamOffer.request.district,booking.szukamOffer.request.city].filter(Boolean).join(", ")} · {booking.szukamOffer.pickupFrom}–{booking.szukamOffer.pickupTo}
      </p>}
      {/* INFORMACIÓN GENERAL */}

      <section className="surface-card p-5 sm:p-6 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm text-gray-500">
              Ogłoszenie
            </div>

            <Link
              href={`/listing/${booking.listingId}`}
              className="text-violet-700 hover:underline font-medium break-words"
            >
              {booking.listing?.title ?? "Ogłoszenie"}
            </Link>

            <div className="text-sm text-gray-600 mt-1">
              {booking.szukamOffer
                ? `${formatCalendarDate(rentalCalendarDate(booking.startDate))} — ${formatCalendarDate(rentalCalendarDate(booking.endDate))}`
                : <>{fmt(booking.startDate)} — {fmt(booking.endDate)}</>}
            </div>

            <div className="text-sm text-gray-500">
              Najemca:{" "}
              <span className="font-medium">
                {booking.renter?.name ?? "Użytkownik"}
              </span>
              {booking.renter && <IdentityBadge user={booking.renter} />}
            </div>
          </div>

          <div className="flex flex-col items-end gap-2">
            {isOwner && booking.renter && <div className="text-xs text-slate-600">Najemca: <Link href={`/users/${booking.renter.id}`} className="font-medium text-violet-700 hover:underline">{booking.renter.name ?? "Użytkownik"}</Link> <IdentityBadge user={booking.renter} /></div>} {booking.owner && <div className="text-xs text-slate-600">Właściciel: <Link href={`/users/${booking.owner.id}`} className="font-medium text-violet-700 hover:underline">{booking.owner.name ?? "Użytkownik"}</Link> <IdentityBadge user={booking.owner} /></div>}
            {badge(
              paymentExpired ? "Termin płatności upłynął" : statusLabel[displayStatus] ?? displayStatus,
              paymentExpired ? "bg-rose-100 text-rose-700 border-rose-200" : statusClass[displayStatus] ??
                "bg-gray-100 text-gray-800 border-gray-200"
            )}

            {userId && (booking.conversation || !isBookingChatClosed(booking)) && (
              <form action={openChatFromBookingAction}>
                <input
                  type="hidden"
                  name="bookingId"
                  value={id}
                />

                <button className="ui-btn">
                  {isBookingChatClosed(booking) ? "Zobacz rozmowę" : "Otwórz czat rezerwacji"}
                </button>
              </form>
            )}
          </div>
        </div>
      </section>

      <BookingNextAction booking={booking} userId={userId} ownerPhoneVerified={ownerPhone !== null} cancelledByRenter={!!renterCancellation} />
      {!isCancelled && <BookingProgress booking={booking} />}
      {(!isCancelled || cancelledIncidentReturn || showIncidentSection) && <nav aria-label="Sekcje rezerwacji" className="flex flex-wrap gap-2">
        {!isCancelled && <><a href="#payment-section" className="ui-btn">Płatność</a><a href="#delivery-section" className="ui-btn">Dostawa</a></>}
        {(!isCancelled || cancelledIncidentReturn) && <a href="#return-section" className="ui-btn">Zwrot przedmiotu</a>}
        {showIncidentSection && <a href="#incident-section" className="ui-btn">Zgłoszenia</a>}
      </nav>}
      <RenterCancellationPanel bookingId={id} deadline={renterCancellationDeadline(booking.startDate).toISOString()}
        isRenter={isRenter} canCancel={canRenterCancelBooking(booking, userId)} paid={booking.paymentStatus === "PAID"}
        amountCents={readRenterCancellation(booking.renterCancellation)?.amountCents ?? booking.rentAmountCents ?? booking.amountCents ?? 0}
        status={readRenterCancellation(booking.renterCancellation)?.status ?? null} />

      {contactVisible && (
        <section className="p-4 border border-slate-200 rounded-2xl bg-white space-y-2">
          <h2 className="text-lg font-semibold">Kontakt do {isOwner ? "najemcy" : "właściciela"}</h2>
          <p className="text-sm text-gray-600">Dane są udostępnione wyłącznie stronom opłaconej rezerwacji. Do ustaleń i zachowania historii rozmowy używaj przede wszystkim czatu MojaSzafa.</p>
          <p><strong>{counterpart.name ?? "Użytkownik"}:</strong>{" "}
            {counterpartPhone
              ? <a className="text-violet-700 underline" href={`tel:${counterpartPhone}`}>{counterpartPhone}</a>
              : "brak zweryfikowanego numeru"}
          </p>
        </section>
      )}

      {booking.agreedDeliveryMethod && <section className="surface-card p-4 space-y-2"><h2 className="font-semibold">Sposób przekazania i zwrotu</h2><p>{booking.agreedDeliveryMethod === "PERSONAL" ? "Odbiór osobisty" : "InPost"}</p>{booking.deliveryExceptionRequested && <p>{booking.deliveryExceptionAcceptedAt ? "Wyjątek zaakceptowany przez właściciela" : "Prośba o wyjątek — oczekuje na akceptację właściciela"}</p>}</section>}
      {awaitingApproval && (
        <section
          id="approval-actions"
          className={
            approvalExpired
              ? "p-4 border border-rose-200 rounded bg-rose-50 text-sm text-rose-900"
              : "p-4 border border-amber-200 rounded bg-amber-50 text-sm text-amber-900"
          }
        >
          <p>
            <strong>Termin akceptacji:</strong>{" "}
            {approvalDeadlineFormatted} (czas polski).
          </p>

          <p className="mt-1">
            {approvalExpired
              ? isOwner
                ? "Termin akceptacji upłynął. Nie możesz już zaakceptować tej prośby. Rezerwacja oczekuje na anulowanie."
                : "Właściciel nie zaakceptował prośby w terminie. Rezerwacja oczekuje na anulowanie."
              : isOwner
                ? "Masz 12 godzin od utworzenia prośby na jej akceptację. Jeśli nie zaakceptujesz jej w terminie, rezerwacja zostanie anulowana."
                : "Właściciel ma 12 godzin od utworzenia prośby na jej akceptację. Jeśli nie zaakceptuje jej w terminie, rezerwacja zostanie anulowana."}
          </p>
        </section>
      )}

      {/* RESERVA CANCELADA */}

      {isCancelled && !cancelledIncidentReturn && (
        <section className="p-4 border border-slate-200 rounded-2xl bg-white text-sm text-gray-600">
          {payment.cancelledWithoutCharge ? "Rezerwacja została anulowana. Nie pobrano płatności." :
            rentRefund ? "Rezerwacja została anulowana. Rozliczenie płatności znajduje się poniżej." :
            "Rezerwacja została anulowana — szczegóły płatności, dostawy i zwrotu nie są dostępne."}
        </section>
      )}

      {(!isCancelled || cancelledIncidentReturn) && (
        <>
          {cancelledIncidentReturn && <section className="rounded-xl border border-violet-200 bg-violet-50 p-4 text-sm text-violet-950"><p className="font-semibold">Rezerwacja anulowana — zwrot przedmiotu</p><p className="mt-2">{isRenter ? "Jeśli masz przedmiot, uzgodnij z właścicielem jego zwrot jak najszybciej. Uzupełnij sposób przekazania lub numer przesyłki w sekcji „Zwrot przedmiotu” poniżej." : "Uzgodnij z najemcą jak najszybszy zwrot przedmiotu. Po otrzymaniu przedmiotu potwierdź odbiór w sekcji „Zwrot przedmiotu” poniżej."}</p><p className="mt-2">Zapisanie wysyłki i potwierdzenie odbioru nie zmieniają uzgodnionego zwrotu pieniędzy.</p></section>}
          {/* PAGO */}

          {!isCancelled && !payment.cancelledWithoutCharge && <section id="payment-section" className="surface-card overflow-hidden scroll-mt-24">
            <div className="px-5 py-4 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">
                Płatność
              </h2>

              <div className="flex flex-wrap items-center gap-2">
                {badge(paymentLabel, paymentClass)}

                {canPay && (
                  <Link
                    href={`/bookings/${booking.id}/pay`}
                    className="px-3 py-1.5 rounded border bg-white text-gray-800 hover:bg-gray-50"
                  >
                    Opłać
                  </Link>
                )}
              </div>
            </div>

            <div className="p-4 space-y-3">
              {!DEPOSITS_ENABLED && awaitingPayment && booking.depositCents !== 0 && (
                <p className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                  Ta wcześniejsza rezerwacja zawiera kaucję i nie może być już opłacona. Po jej anulowaniu złóż nową prośbę bez kaucji.
                </p>
              )}
              {awaitingPayment && paymentDeadline && (
                <div
                  className={
                    paymentExpired
                      ? "rounded border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900"
                      : "rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
                  }
                >
                  <p>
                    <strong>Termin płatności:</strong>{" "}
                    {paymentDeadline} (czas polski).
                  </p>

                           {paymentExpired ? (
                    <p className="mt-1">
                      {isOwner
                        ? "Termin płatności najemcy upłynął. Po sprawdzeniu statusu płatności rezerwacja zostanie anulowana, jeśli nie została opłacona."
                        : "Twój termin płatności upłynął. Nie możesz rozpocząć nowej płatności. Po sprawdzeniu statusu płatności rezerwacja zostanie anulowana, jeśli nie została opłacona."}
                    </p>
                  ) : (
                    <p className="mt-1">
                      {isOwner
                        ? "Najemca ma 12 godzin od Twojej akceptacji na opłacenie rezerwacji. Jeśli nie zapłaci w terminie, rezerwacja zostanie anulowana."
                        : "Masz 12 godzin od akceptacji właściciela na opłacenie rezerwacji. Jeśli nie zapłacisz w terminie, rezerwacja zostanie anulowana."}
                    </p>
                  )}
                </div>
              )}

              {awaitingPayment && !paymentDeadline && (
                <p className="rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  Brak terminu płatności. Skontaktuj się z obsługą
                  serwisu, aby wyjaśnić status rezerwacji.
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-lg border p-3">
                  <div className="text-xs text-gray-500">
                    Od
                  </div>

                  <div className="font-semibold">
                    {fmtDate(booking.startDate)}
                  </div>
                </div>

                <div className="rounded-lg border p-3">
                  <div className="text-xs text-gray-500">
                    Do
                  </div>

                  <div className="font-semibold">
                    {fmtDate(booking.endDate)}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border">
                <div className="divide-y">
                  <div className="flex justify-between px-3 py-2 text-sm">
                    <span>Liczba dni</span>
                    <span>{days}</span>
                  </div>

                  <div className="flex justify-between px-3 py-2 text-sm">
                    <span>Cena za dzień</span>
                    <span>{moneyCents(pricePerDayCents)}</span>
                  </div>

                  {!rentRefund && <div className="flex justify-between px-3 py-2 text-sm">
                    <span>Koszt najmu</span>
                    <span>{moneyCents(rentAmountCents)}</span>
                  </div>}

                  {isOwner && !rentRefund && (
                    <div className="flex justify-between px-3 py-2 text-sm">
                      <span>
                        Prowizja MojaSzafa ({platformFeePercent}%)
                      </span>

                      <span className="text-gray-600">
                        −{moneyCents(platformFeeCents)}
                      </span>
                    </div>
                  )}

                  {depositCents > 0 && <div className="flex justify-between px-3 py-2 text-sm">
                    <span>Kaucja (zwrotna)</span>
                    <span>{moneyCents(depositCents)}</span>
                  </div>}
                </div>
              </div>

              {isOwner && !rentRefund && (
                <div className="rounded-lg border bg-emerald-50 px-3 py-3">
                  <div className="flex justify-between items-center">
                    <span className="font-semibold">
                      {ownerRentalQuoteLabel(booking)}
                    </span>

                    <span className="font-bold text-emerald-700">
                      {moneyCents(ownerPayoutCents)}
                    </span>
                  </div>

                  <p className="text-xs text-gray-500 mt-1">
                    Kwota za najem po odliczeniu prowizji MojaSzafa.
                    {depositCents > 0 && " Kaucja nie jest objęta prowizją."}
                  </p>
                </div>
              )}

              {isRenter && !rentRefund && (
                <div className="rounded-lg border bg-violet-50 px-3 py-3 flex justify-between">
                  <span className="font-semibold">
                    {payment.renterTotalLabel}
                  </span>

                  <span className="font-bold text-violet-700">
                    {moneyCents(rentAmountCents + depositCents)}
                  </span>
                </div>
              )}
              {!booking.szukamOffer && <p className="text-xs text-gray-600">Przy wysyłce InPost koszt etykiety nie jest wliczony w płatność za rezerwację. Osoba nadająca przesyłkę opłaca ją bezpośrednio w InPost.</p>}
            </div>
          </section>}

          {bookingHasIncident && currentIncidentState && <section className="rounded-lg border border-amber-200 bg-amber-50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Incydent w rezerwacji</h2><span className="rounded-full bg-white px-3 py-1 text-xs font-semibold">{currentIncidentState.label}</span></div>
            <div className="flex flex-wrap gap-2">{incidentTopics(booking).map(topic => <span key={topic.label} className="rounded border bg-white px-2 py-1 text-xs">{topic.label}: {topic.detail}</span>)}</div>
            <p className="text-sm">{currentIncidentState.next}</p>
            <Link href={`/account/incidents/${encodeURIComponent(id)}`} className="inline-flex rounded bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-800">Zobacz przebieg i dostępne działania</Link>
          </section>}

          {/* LOGÍSTICA */}

          {!logisticsEnabled ? (
            <section className="p-4 border border-slate-200 rounded-2xl bg-white text-sm text-gray-600">
              Logistyka (dostawa i zwrot) będzie dostępna dopiero
              po opłaceniu rezerwacji.
            </section>
          ) : (
            <>
              {/* ENTREGA */}

              {!cancelledIncidentReturn && <section id="delivery-section" className="p-4 border border-slate-200 rounded-2xl bg-white space-y-3 scroll-mt-24">
                <h2 className="text-lg font-semibold flex items-center gap-2">
                  Dostawa

                  <span className="text-xs text-gray-400 font-normal">
                    (uzupełnia właściciel)
                  </span>
                </h2>

                <div className="flex flex-wrap items-center gap-2">
                  {openDeliveryIncident
                    ? badge("Zgłoszenie dostawy w toku", confirmationClass("DISPUTED"))
                    : booking.deliveryConfirmationStatus !==
                  "NOT_REQUESTED"
                    ? badge(
                        deliveryConfirmLabel[
                          booking.deliveryConfirmationStatus
                        ] ?? booking.deliveryConfirmationStatus,
                        confirmationClass(
                          booking.deliveryConfirmationStatus
                        )
                      )
                    : badge(
                        shippingLabel[booking.shippingStatus] ??
                          booking.shippingStatus,
                        shippingClass[booking.shippingStatus] ??
                          "bg-gray-100 text-gray-800 border-gray-200"
                      )}
                </div>

                {booking.deliveryConfirmationStatus !==
                  "NOT_REQUESTED" && (
                  <div className="text-xs text-gray-500">
                    Stan dostawy w MojaSzafa:{" "}
                    <span className="font-medium text-gray-700">
                      {shippingLabel[booking.shippingStatus] ??
                        booking.shippingStatus}
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
                  <div>
                    Przewoźnik: {booking.carrier ?? "—"}
                  </div>

                  <div>
                    Numer śledzenia:{" "}
                    {booking.trackingNumber ?? "—"}
                  </div>

                  <div>
                    Wysłano: {fmt(booking.shippedAt)}
                  </div>

                  <div>
                    {reportedReceipt ? <>Data odbioru podana przez najemcę: {formatCalendarDate(rentalCalendarDate(reportedReceipt))}</> :
                      <>Data odbioru zapisana w MojaSzafa: {fmt(booking.deliveredAt)}</>}
                  </div>

                  <div>
                    {deliveryIncident?.acceptedAt ? <>Data akceptacji porozumienia: {fmt(deliveryIncident.acceptedAt)}</> :
                      <>Potwierdzenie odbioru w MojaSzafa: {fmt(booking.deliveryConfirmedAt)}</>}
                  </div>


                </div>

                {!booking.szukamOffer && (isOwner || isRenter) && booking.carrier !== "Odbiór osobisty" && <InpostDestination
                  bookingId={id}
                  stage="DELIVERY"
                  isRecipient={isRenter}
                  locked={!["PENDING", "READY"].includes(booking.shippingStatus)}
                  code={booking.deliveryInpostPointCode}
                  address={booking.deliveryInpostPointAddress}
                  preferredCode={isRenter ? booking.renter.preferredInpostPointCode : null}
                  preferredAddress={isRenter ? booking.renter.preferredInpostPointAddress : null}
                  geowidgetToken={process.env.INPOST_GEOWIDGET_TOKEN?.trim() || null}
                  recipient={{ name: booking.renter.name, email: booking.renter.email, phone: renterPhone }}
                />}



                {(isOwner || isRenter) && isInpost(booking.carrier) && booking.trackingNumber && (
                  deliveryTracking ? <Suspense key={deliveryTracking} fallback={<p className="text-sm text-gray-500">Pobieranie statusu InPost…</p>}>
                    <InpostTracking number={deliveryTracking} rentalStartAt={booking.startDate} />
                  </Suspense> : <p className="text-sm text-amber-800">Numer przesyłki InPost powinien zawierać 24 cyfry. Sprawdź zapisany numer.</p>
                )}

                {renterCanConfirmDelivery && (
                  <ReceiptActions bookingId={id} stage="DELIVERY" hasDeposit={depositCents > 0} remainingPhotos={Math.max(0, 3 - evidencePhotos.filter(photo => photo.stage === "DELIVERY" && photo.uploaderId === userId).length)} />
                )}

                {canOwnerEditShipping && !deliveryLocked && !dispatchWindowOpen && (
                  <p className="text-sm text-gray-600">
                    Wysyłkę lub przekazanie możesz zapisać po upływie terminu anulowania przez najemcę ({renterCancellationDeadline(booking.startDate).toLocaleString("pl-PL", { timeZone: "Europe/Warsaw" })}).
                  </p>
                )}

                {canOwnerEditShipping && !deliveryLocked && dispatchWindowOpen && (
                  <ShippingForm
                    bookingId={id}
                    personalOnly={!!booking.szukamOffer || booking.agreedDeliveryMethod === "PERSONAL"}
                    inpostOnly={!booking.szukamOffer && booking.agreedDeliveryMethod === "INPOST"}
                    initial={{
                      shippingStatus: booking.shippingStatus,
                      carrier: booking.carrier,
                      trackingNumber: booking.trackingNumber,
                      shippedAt: booking.shippedAt,
                      deliveredAt: booking.deliveredAt,
                    }}
                  />
                )}

                {deliveryHandover && <PersonalHandoverPin bookingId={id} stage="DELIVERY" {...deliveryHandover} />}
                {isOwner && booking.shippingStatus === "SHIPPED" && (
                  <p className="text-sm text-gray-600">Po oznaczeniu dostawy jako „Wysłano” nie można już zmienić przewoźnika ani numeru śledzenia.</p>
                )}

                {deliveryLocked && (
                  <p className="text-xs text-gray-500">
                    Odbiór został potwierdzony — edycja dostawy
                    zablokowana.
                  </p>
                )}
              </section>}

              {/* DEVOLUCIÓN */}

              <ReturnSection defaultOpen={!returnLocked && (cancelledIncidentReturn || deliveryLocked && (booking.endDate <= new Date() || booking.returnStatus === "SHIPPED" || booking.returnConfirmationStatus === "AWAITING_CONFIRMATION" || booking.returnConfirmationStatus === "DISPUTED"))}>

                <div className="flex flex-wrap items-center gap-2">
                  {booking.returnConfirmationStatus !==
                  "NOT_REQUESTED"
                    ? badge(
                        returnConfirmLabel[
                          booking.returnConfirmationStatus
                        ] ?? booking.returnConfirmationStatus,
                        confirmationClass(
                          booking.returnConfirmationStatus
                        )
                      )
                    : badge(
                        shippingLabel[booking.returnStatus] ??
                          booking.returnStatus,
                        shippingClass[booking.returnStatus] ??
                          "bg-gray-100 text-gray-800 border-gray-200"
                      )}
                </div>

                {booking.returnConfirmationStatus !==
                  "NOT_REQUESTED" && (
                  <div className="text-xs text-gray-500">
                    Stan zwrotu w MojaSzafa:{" "}
                    <span className="font-medium text-gray-700">
                      {shippingLabel[booking.returnStatus] ??
                        booking.returnStatus}
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
                  <div>
                    Przewoźnik:{" "}
                    {booking.returnCarrier ?? "—"}
                  </div>

                  <div>
                    Numer śledzenia:{" "}
                    {booking.returnTrackingNumber ?? "—"}
                  </div>

                  <div>
                    Wysłano: {fmt(booking.returnShippedAt)}
                  </div>

                  <div>
                    Data odbioru zwrotu zapisana w MojaSzafa: {fmt(booking.returnDeliveredAt)}
                  </div>

                  <div>
                    Potwierdzenie zwrotu w MojaSzafa:{" "}
                    {fmt(booking.returnConfirmedAt)}
                  </div>


                </div>

                {!booking.szukamOffer && (isOwner || isRenter) && booking.returnCarrier !== "Odbiór osobisty" && <InpostDestination
                  bookingId={id}
                  stage="RETURN"
                  isRecipient={isOwner}
                  locked={!["PENDING", "READY"].includes(booking.returnStatus)}
                  code={booking.returnInpostPointCode}
                  address={booking.returnInpostPointAddress}
                  preferredCode={isOwner ? booking.owner.preferredInpostPointCode : null}
                  preferredAddress={isOwner ? booking.owner.preferredInpostPointAddress : null}
                  geowidgetToken={process.env.INPOST_GEOWIDGET_TOKEN?.trim() || null}
                  recipient={{ name: booking.owner.name, email: booking.owner.email, phone: ownerPhone }}
                />}

                {userId && <BookingEvidencePhotos
                  bookingId={id}
                  stage="RETURN"
                  oneBatch={booking.returnIssue !== null || booking.incidents.some(incident => incident.stage === "RETURN")}
                  userId={userId}
                  ownerId={booking.ownerId}
                  renterId={booking.renterId}
                  canUpload={canUploadBookingEvidence(booking, "RETURN", userId)}
                  photos={visibleEvidencePhotos.filter(photo => photo.stage === "RETURN").map(photo => ({ ...photo, createdAt: photo.createdAt.toISOString() }))}
                />}

                {(isOwner || isRenter) && isInpost(booking.returnCarrier) && booking.returnTrackingNumber && (
                  returnTracking ? <Suspense key={returnTracking} fallback={<p className="text-sm text-gray-500">Pobieranie statusu InPost…</p>}>
                    <InpostTracking number={returnTracking} />
                  </Suspense> : <p className="text-sm text-amber-800">Numer przesyłki InPost powinien zawierać 24 cyfry. Sprawdź zapisany numer.</p>
                )}

                {isOwner && openReturnIncident && <p className="text-sm text-amber-900">
                  Zgłoszenie zwrotu jest już otwarte. Jeśli przedmiot dotarł, uzupełnij informacje w <a href="#incident-return" className="underline">istniejącym zgłoszeniu</a>.
                </p>}
                {ownerCanConfirmReturn && (
                  <ReceiptActions hideReport={cancelledIncidentReturn} bookingId={id} stage="RETURN" hasDeposit={depositCents > 0} remainingPhotos={Math.max(0, 3 - evidencePhotos.filter(photo => photo.stage === "RETURN" && photo.uploaderId === userId).length)} />
                )}

                {canRenterEditReturn && (
                  <ReturnForm
                    bookingId={id}
                    personalOnly={!!booking.szukamOffer || booking.agreedDeliveryMethod === "PERSONAL"}
                    inpostOnly={!booking.szukamOffer && booking.agreedDeliveryMethod === "INPOST"}
                    locked={returnLocked}
                    initial={{
                      returnStatus: booking.returnStatus,
                      returnCarrier: booking.returnCarrier,
                      returnTrackingNumber:
                        booking.returnTrackingNumber,
                    }}
                  />
                )}

                {returnHandover && <PersonalHandoverPin bookingId={id} stage="RETURN" {...returnHandover} />}
                {isRenter && booking.returnStatus === "SHIPPED" && !returnLocked && (
                  <p className="text-sm text-amber-800">
                    Zapisano zwrot przedmiotu. Czekamy na potwierdzenie odbioru przez właściciela.
                  </p>
                )}

                {!deliveryCompleted && !cancelledIncidentReturn && !returnLocked && (
                  <p className="text-xs text-gray-500">
                    Formularz zwrotu będzie dostępny dopiero po
                    potwierdzeniu dostawy.
                  </p>
                )}

                {returnLocked && (
                  <p className="text-xs text-gray-500">
                    Właściciel potwierdził odbiór przedmiotu.
                  </p>
                )}
              </ReturnSection>

              {/* FIANZA */}

              {depositCents > 0 && <section id="deposit-section" className="p-4 border border-slate-200 rounded-2xl bg-white space-y-3 scroll-mt-24">
                <h2 className="text-lg font-semibold">
                  Kaucja
                </h2>

                <div className="flex flex-wrap items-center gap-2">
                  {badge(
                    depositLabel[booking.depositStatus] ??
                      booking.depositStatus,
                    depositClass[booking.depositStatus] ??
                      "bg-gray-100 text-gray-800 border-gray-200"
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
                  <div>
                    Kaucja pobrana:{" "}
                    {moneyCents(booking.depositCents)}
                  </div>

                  <div>
                    Zwrócono:{" "}
                    {moneyCents(booking.depositRefundedCents)}
                  </div>

                  <div>
                    Zatrzymano:{" "}
                    {moneyCents(booking.depositRetainedCents)}
                  </div>

                  <div>
                    Data zwrotu:{" "}
                    {fmt(booking.depositRefundedAt)}
                  </div>
                </div>

                {booking.depositLastError && (
                  <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded p-3">
                    Ostatni błąd: {booking.depositLastError}
                  </div>
                )}

                {depositIncident && <Link href={`/account/incidents/${encodeURIComponent(id)}`} className="text-sm font-medium text-violet-700 underline">Szczegóły incydentu i działania dotyczące kaucji →</Link>}
                {(isOwner || isRenter) && !depositIncident && (
                  <DepositClaimPanel
                    bookingId={id}
                    depositCents={booking.depositCents ?? 0}
                    claim={readDepositClaim(booking.depositClaim)}
                    hasClaim={booking.depositClaim !== null}
                    isOwner={isOwner}
                    isRenter={isRenter}
                    returnCompleted={returnCompleted}
                    receiptKnown={hasReturnReceipt(booking)}
                    canPropose={isOwner && booking.paymentStatus === "PAID" && booking.depositStatus === "PAID" && !booking.settlementDecision && !booking.settlementCompletedAt && deliveryCompleted && ["SHIPPED", "DELIVERED"].includes(booking.returnStatus) && readIssue(booking.returnIssue)?.reason !== "NOT_RECEIVED"}
                    canProposeNotReturned={isOwner && booking.paymentStatus === "PAID" && booking.depositStatus === "PAID" && !booking.settlementDecision && !booking.settlementCompletedAt && canClaimNotReturned(booking)}
                    initialReason={readIssue(booking.returnIssue)?.description ?? ""}
                    initialReasonCode={claimReasonFromReturnIssue(readIssue(booking.returnIssue)?.reason)}
                    completed={!!booking.settlementCompletedAt}
                    settling={settlementPending}
                    canRefund={canOwnerManageDeposit && !booking.settlementDecision}
                  />
                )}

              </section>}
            </>
          )}
        </>
      )}

      {payment.cancelledWithoutCharge && (
        <section id="payment-section" className="rounded border bg-white p-4 space-y-2">
          <h2 className="text-lg font-semibold">Płatność — {payment.label}</h2>
          <dl className="grid gap-2 text-sm">
            {financialRows(booking, userId).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4 border-b pb-1">
                <dt>{label}</dt><dd className="font-medium whitespace-nowrap">{money(value)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {rentRefund && (
        <section id="rent-settlement-section" className="rounded border bg-white p-4 space-y-2 scroll-mt-24">
          <h2 className="text-lg font-semibold">Rozliczenie najmu po zwrocie</h2>
          <dl className="grid gap-2 text-sm">
            {rentRefundRows(booking, rentRefund, isOwner).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4 border-b pb-1">
                <dt>{label}</dt><dd className="font-medium whitespace-nowrap">{money(value)}</dd>
              </div>
            ))}
            {isOwner && booking.ownerTransferId && (
              <div className="flex justify-between gap-4 border-b pb-1">
                <dt>Przekazano na saldo Stripe</dt><dd className="font-medium whitespace-nowrap">{money(booking.ownerTransferCents)}</dd>
              </div>
            )}
          </dl>
        </section>
      )}

      {!rentRefund && !openDeliveryIncident && (isOwner || isRenter) && depositCents === 0 && booking.paymentStatus === "PAID" && deliveryCompleted && (
        <section id="rent-settlement-section" className="rounded border bg-white p-4 space-y-2 scroll-mt-24">
          <h2 className="text-lg font-semibold">Rozliczenie najmu</h2>
          {booking.settlementCompletedAt
            ? <p className="text-sm text-emerald-800">Wynagrodzenie właściciela zostało przekazane: {moneyCents(booking.ownerTransferCents)}.</p>
            : isOwner
              ? <><p className="text-sm text-gray-700">Po potwierdzeniu odbioru dokończ wypłatę za najem.</p><RentOnlySettlementButton bookingId={id} /></>
              : <p className="text-sm text-gray-700">Odbiór potwierdzony. Oczekujemy na wypłatę dla właściciela.</p>}
        </section>
      )}

      {(isOwner || isRenter) && depositCents > 0 && booking.settlementCompletedAt && (
        <FinalSettlementSummary
          isOwner={isOwner}
          rentCents={booking.rentAmountCents}
          feeCents={isOwner ? booking.platformFeeCents : null}
          ownerTransferCents={isOwner && booking.ownerTransferId ? booking.ownerTransferCents : null}
          retainedCents={booking.depositRetainedCents}
          compensationCents={booking.depositTransferId ? booking.depositTransferredCents : booking.depositRetainedCents === 0 ? 0 : null}
          refundCents={booking.depositRefundedCents}
          refundRecorded={!!booking.depositRefundId}
          depositStatus={booking.depositStatus}
          completedAt={booking.settlementCompletedAt}
        />
      )}

      {showIncidentSection && <BookingIncidents bookingId={id} userId={userId} />}
      {/* ACCIONES DEL PROPIETARIO */}

           {isOwner && awaitingApproval && !approvalExpired && (
        <section className="p-4 border border-slate-200 rounded-2xl bg-white">
          <h2 className="text-lg font-semibold mb-2">
            Akcje
          </h2>

          <div className="flex gap-3">
            <ApproveButton bookingId={id} phoneVerified={ownerPhone !== null} exceptionMethod={booking.deliveryExceptionRequested ? booking.agreedDeliveryMethod ?? undefined : undefined} />
            <RejectButton bookingId={id} />
          </div>
        </section>
      )}
    </div>
  );
}
