import Image from "next/image";
import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/app/lib/prisma";
import { getSession } from "@/app/lib/auth";
import { chatBookingSelect, isBookingChatClosed } from "@/app/lib/chatAccess";
import { bookingListPresentation, type BookingListGroup } from "@/app/lib/bookingListPresentation";
import { formatRentalDateRange } from "@/app/lib/rentalCalendarDate";
import { readRenterCancellation } from "@/app/lib/renterCancellationPolicy";
import { verifiedPhone } from "@/app/lib/phoneVerification";
import { bookingWaitingMessage } from "./[id]/_components/BookingNextAction";
import { openChatFromBookingAction } from "./[id]/actions";
import BookingIncidentBadge from "./_components/BookingIncidentBadge";
import BookingDetailsLink from "./_components/BookingDetailsLink";
import PaymentConfirmationPending from "./_components/PaymentConfirmationPending";
import BookingListFilters from "./_components/BookingListFilters";

const statusLabels = {
  PENDING: "Oczekująca",
  AWAITING_PAYMENT: "Oczekuje na płatność",
  CONFIRMED: "Potwierdzona",
  PAID: "Opłacona",
  CANCELLED: "Anulowana",
} as const;
type BookingStatus = keyof typeof statusLabels;
const statusClasses: Record<BookingStatus, string> = {
  PENDING: "bg-amber-100 text-amber-800 border-amber-200",
  AWAITING_PAYMENT: "bg-amber-100 text-amber-800 border-amber-200",
  CONFIRMED: "bg-emerald-100 text-emerald-800 border-emerald-200",
  PAID: "bg-emerald-100 text-emerald-800 border-emerald-200",
  CANCELLED: "bg-rose-100 text-rose-700 border-rose-200",
};

function StatusBadge({ status, expired, complete }: { status: BookingStatus; expired: boolean; complete: boolean }) {
  const classes = complete ? "bg-slate-100 text-slate-700 border-slate-200" : expired ? statusClasses.CANCELLED : statusClasses[status];
  const label = complete ? "Zakończona" : expired ? "Termin płatności upłynął" : statusLabels[status];
  return <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${classes}`}>{label}</span>;
}

type Sort = "start_desc" | "start_asc" | "created_desc" | "created_asc" | "num_desc" | "num_asc";
type SP = {
  section?: "renter" | "owner";
  view?: "all" | BookingListGroup;
  review?: string;
  payment?: string;
  mStatus?: "all" | BookingStatus;
  mFrom?: string;
  mTo?: string;
  mSort?: Sort;
  oStatus?: "all" | BookingStatus;
  oFrom?: string;
  oTo?: string;
  oSort?: Sort;
};

const parseDay = (value?: string) => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : undefined;
};
const endOfDay = (date: Date) => new Date(date.getTime() + 86_400_000 - 1);
const orderBy: Record<Sort, Prisma.BookingOrderByWithRelationInput> = {
  start_desc: { startDate: "desc" }, start_asc: { startDate: "asc" },
  created_desc: { createdAt: "desc" }, created_asc: { createdAt: "asc" },
  num_desc: { bookingNumber: "desc" }, num_asc: { bookingNumber: "asc" },
};
const normalizedSort = (value?: Sort): Sort => value && Object.hasOwn(orderBy, value) ? value : "start_asc";
const normalizedStatus = (value?: string): BookingStatus | "all" => value && Object.hasOwn(statusLabels, value) ? value as BookingStatus : "all";
const sections = [
  { id: "action", name: "Do działania", dot: "bg-amber-500" },
  { id: "active", name: "W trakcie", dot: "bg-emerald-600" },
  { id: "history", name: "Historia", dot: "bg-slate-400" },
] as const;

const listSelect = {
  ...chatBookingSelect,
  bookingNumber: true, ownerId: true, renterId: true, listingId: true,
  startDate: true, endDate: true, cancelledAt: true, renterCancellation: true, paidAt: true,
  shippingStatus: true, deliveryConfirmationStatus: true, returnStatus: true, returnConfirmationStatus: true, returnConfirmedAt: true,
  depositClaim: true, settlementDecision: true, deliveryIssue: true, returnIssue: true, settlementLegacyReview: true, depositDecisionAt: true,
  rentAmountCents: true, amountCents: true, pricePerDayCents: true,
  agreedDeliveryMethod: true, szukamOfferId: true, carrier: true,
  deliveryExceptionRequested: true, deliveryExceptionAcceptedAt: true,
  listing: { select: { title: true, isDraft: true, moderationBlockedAt: true, pricePerDay: true,
    user: { select: { marketplaceSuspendedAt: true } }, images: { select: { url: true }, orderBy: { order: "asc" }, take: 1 } } },
  renter: { select: { id: true, name: true } },
  owner: { select: { id: true, name: true } },
  conversation: { select: { id: true } },
  reviews: { select: { reviewerId: true, role: true } },
  incidents: { select: { stage: true, status: true, reason: true, acceptedAt: true, reportedDeliveryDate: true,
    administrativeDecision: true, refundCents: true, responseDueAt: true, reviewStartedAt: true, reviewDueAt: true }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.BookingSelect;
type ListBooking = Prisma.BookingGetPayload<{ select: typeof listSelect }>;
type RenterStats = { avg: number | null; count: number };
const formatMoney = (cents: number) => new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN" }).format(cents / 100);
const formatDeadline = (date: Date) => date.toLocaleString("pl-PL", { timeZone: "Europe/Warsaw", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

type ReviewEligibility = {
  status: string;
  paymentStatus: string;
  paidAt: Date | null;
  endDate: Date;
  returnConfirmationStatus: string;
  depositCents: number | null;
  depositStatus: string;
  settlementCompletedAt: Date | null;
};

// Shared by the form and server action: hiding the form alone is not sufficient.
function isReadyForReview(booking: ReviewEligibility, now: Date) {
  const returnConfirmed =
    booking.returnConfirmationStatus === "CONFIRMED" ||
    booking.returnConfirmationStatus === "AUTO_CONFIRMED";

  // A missing historical snapshot must not be treated as a zero deposit.
  const noDeposit = booking.depositCents === 0 && booking.depositStatus === "NONE";
  const depositResolved =
    booking.settlementCompletedAt != null &&
    ["REFUNDED", "PARTIALLY_REFUNDED", "RETAINED"].includes(booking.depositStatus);

  return booking.status === "CONFIRMED" &&
    booking.paymentStatus === "PAID" &&
    booking.paidAt != null &&
    booking.endDate < now &&
    returnConfirmed &&
    (noDeposit || depositResolved);
}

/* ============ Server Action: crear review ============ */
async function createReviewAction(formData: FormData) {
  "use server";

  const session = await getSession();
  if (!session?.user?.id) throw new Error("Brak autoryzacji");

  const reviewerId = session.user.id;
  const bookingId = String(formData.get("bookingId") || "");
  const role = String(formData.get("role") || ""); // "OWNER" | "RENTER"
  const rating = Number(formData.get("rating") || "0");
  const comment = String(formData.get("comment") || "").trim();

  if (!bookingId || !["OWNER", "RENTER"].includes(role)) {
    throw new Error("Nieprawidłowe dane");
  }
  if (!Number.isInteger(rating) || !(rating >= 1 && rating <= 5)) throw new Error("Ocena poza zakresem");

const booking = await prisma.booking.findUnique({
  where: { id: bookingId },
  select: {
    id: true,
    renterId: true,
    ownerId: true,
    status: true,
    paymentStatus: true,
  paymentDueAt: true,
    paidAt: true,
    returnConfirmationStatus: true,
    depositCents: true,
    depositStatus: true,
    settlementCompletedAt: true,
    endDate: true,
  },
});
if (!booking) throw new Error("Nie znaleziono rezerwacji");

  const now = new Date();
  const isParticipant =
  booking.renterId === reviewerId || booking.ownerId === reviewerId;

 if (!isParticipant) throw new Error("Brak uprawnień");
if (!isReadyForReview(booking, now)) {
  throw new Error("Ocena jest możliwa po zakończeniu opłaconej rezerwacji, potwierdzeniu zwrotu przedmiotu i rozliczeniu kaucji (jeśli była pobrana).");
}

let revieweeId: string;
if (role === "OWNER") {
  // Najemca ocenia właściciela
  if (booking.renterId !== reviewerId)
    throw new Error("Nieprawidłowa rola dla tej rezerwacji");
  revieweeId = booking.ownerId;
} else {
  // Właściciel ocenia najemcę
  if (booking.ownerId !== reviewerId)
    throw new Error("Nieprawidłowa rola dla tej rezerwacji");
  revieweeId = booking.renterId;
}

  const existing = await prisma.review.findFirst({
    where: { bookingId, reviewerId, revieweeId },
    select: { id: true },
  });
  if (existing) throw new Error("Ocena dla tej rezerwacji już istnieje");

  await prisma.review.create({
    data: {
      bookingId,
      reviewerId,
      revieweeId,
      role: role as "OWNER" | "RENTER",
      rating,
      comment: comment || null,
    },
  });
}



function ReviewForm({ bookingId, role, open }: { bookingId: string; role: "OWNER" | "RENTER"; open: boolean }) {
  return <details open={open || undefined} className="rounded-xl border border-violet-100 bg-violet-50 p-3">
    <summary className="cursor-pointer text-sm font-semibold text-violet-800">Oceń wynajem</summary>
    <form action={createReviewAction} className="mt-3 space-y-2">
    <input type="hidden" name="bookingId" value={bookingId} />
    <input type="hidden" name="role" value={role} />
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-xs">Ocena<select name="rating" required defaultValue="" className="mt-1 block w-full rounded-lg border p-2"><option value="" disabled>—</option>{[5,4,3,2,1].map(n=><option key={n}>{n}</option>)}</select></label>
      <label className="min-w-0 flex-1 text-xs">Komentarz (opcjonalnie)<input name="comment" placeholder="Jak oceniasz to doświadczenie?" className="mt-1 block w-full rounded-lg border p-2" /></label>
      <button className="ui-btn ui-btn-primary text-xs">Oceń</button>
    </div>
  </form>
  </details>;
}

function BookingCard({ booking: b, userId, now, ownerRole, stats, reviewAvailable, ownerPhoneVerified, state, reviewOpen }: {
  booking: ListBooking; userId: string; now: Date; ownerRole: boolean; stats?: RenterStats; reviewAvailable: boolean; ownerPhoneVerified: boolean; state: ReturnType<typeof bookingListPresentation>; reviewOpen: boolean;
}) {
  const href = `/bookings/${encodeURIComponent(b.id)}`;
  const photo = !b.listing.isDraft && !b.listing.moderationBlockedAt && !b.listing.user.marketplaceSuspendedAt ? b.listing.images[0]?.url : undefined;
  const waiting = !state.tasks.length && state.payment !== "pending" && !state.complete && b.status !== "CANCELLED" ?
    bookingWaitingMessage(b, userId, !!readRenterCancellation(b.renterCancellation), now) : null;
  const task = state.tasks[0];
  const taskKind = task?.id.slice(b.id.length + 1);
  const actionHref = taskKind === "pay" ? href + "/pay" :
    taskKind === "approve" && !ownerPhoneVerified ? `/account?returnTo=${encodeURIComponent(href)}#telefon` : task?.href;
  const actionLabel = taskKind === "pay" ? "Przejdź do płatności" :
    taskKind === "approve" && !ownerPhoneVerified ? "Zweryfikuj numer telefonu" :
      taskKind === "approve" ? "Sprawdź rezerwację" : task?.actionLabel ?? "Przejdź do rezerwacji";
  const urgent = state.overdueIncident;
  const canChat = !!b.conversation || !isBookingChatClosed(b, now);
  const status = state.payment === "pending" ? <PaymentConfirmationPending key={b.id} /> :
    <StatusBadge status={b.status} expired={state.paymentExpired} complete={state.complete} />;
  return <li id={`review-${b.id}`} className="booking-list-card flex min-w-0 flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm lg:p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Link href={href} className="text-xs font-medium text-slate-600 hover:text-violet-700">Rezerwacja #{b.bookingNumber}</Link>
      {status}
    </div>
    <div className="flex items-start gap-3">
      <Link href={`/listing/${b.listingId}`} aria-label={b.listing.title} className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-100 text-xs text-slate-500 lg:h-[86px] lg:w-[86px]">
        {photo ? <Image src={photo} alt="" fill sizes="86px" className="object-cover" /> : <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-6 w-6"><path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 5 9-5M12 12v9"/></svg>}
      </Link>
      <div className="min-w-0 flex-1">
        <h3 className="mb-1 text-sm font-bold leading-tight text-slate-900 lg:text-base"><Link href={href} className="hover:text-violet-700">{b.listing.title}</Link></h3>
        <p className="text-xs text-slate-600">{formatRentalDateRange(b.startDate, b.endDate)}</p>
        <p className="mt-1 text-xs text-slate-600">{state.method ?? "Sposób przekazania w szczegółach"}</p>
        {b.deliveryExceptionRequested && <p className="mt-1 text-xs text-violet-700">{b.deliveryExceptionAcceptedAt ? "Wyjątek zaakceptowany" : "Prośba o wyjątek oczekuje na akceptację"}</p>}
        {ownerRole ? <p className="mt-1 text-xs text-slate-500">Najemca: <Link href={`/users/${b.renter.id}`} className="font-medium text-violet-700 hover:underline">{b.renter.name ?? "Użytkownik"}</Link>{stats?.count ? ` · ★ ${stats.avg?.toFixed(1)} (${stats.count})` : " · Brak ocen"}</p> : <p className="mt-1 text-xs text-slate-500">Właściciel: <Link href={`/users/${b.owner.id}`} className="font-medium text-violet-700 hover:underline">{b.owner.name ?? "Użytkownik"}</Link></p>}
      </div>
      <div className="max-w-[35%] shrink-0 text-right">
        {state.amountCents !== null ? <><p className="text-base font-bold text-slate-900 lg:text-xl">{formatMoney(state.amountCents)}</p><p className="text-[11px] text-slate-500">Za wynajem</p></> :
          <><p className="text-sm font-semibold text-slate-900">{b.pricePerDayCents !== null ? formatMoney(b.pricePerDayCents) : `${b.listing.pricePerDay} zł`}</p><p className="text-[11px] text-slate-500">/ dzień</p></>}
        {(b.depositCents ?? 0) > 0 && <p className="mt-1 text-xs text-slate-600">Kaucja: {formatMoney(b.depositCents!)}</p>}
      </div>
    </div>
    {state.payment === "paid" && <p role="status" className="text-xs font-medium text-emerald-800">Płatność potwierdzona</p>}
    {(task || state.hasIncident || waiting || state.cancelledReturn || state.paymentExpired || state.approvalDeadline || state.paymentDeadline) && <div className={`space-y-1 rounded-xl border p-3 text-xs leading-relaxed ${urgent ? "border-rose-200 bg-rose-50 text-rose-900" : task?.priority === 0 || state.hasIncident || state.paymentExpired ? "border-amber-200 bg-amber-50 text-amber-900" : "border-violet-100 bg-violet-50 text-violet-900"}`}>
      {task ? <><p className="font-bold">{task.title}</p><p>{taskKind === "approve" && !ownerPhoneVerified ? "Zweryfikuj numer telefonu przed zaakceptowaniem rezerwacji." : task.description}</p></> : state.cancelledReturn ? <><p className="font-bold">Zwrot po anulowaniu</p><p>Sprawdź aktualny status zwrotu przedmiotu w rezerwacji.</p></> : waiting && <p>{waiting}</p>}
      {state.hasIncident && <div className="pt-1"><BookingIncidentBadge booking={b} userId={userId} /></div>}
      {state.responseDeadline && <p className={state.responseDeadline <= now ? "font-bold text-rose-800" : "font-medium"}>Termin odpowiedzi: {formatDeadline(state.responseDeadline)}{state.responseDeadline <= now ? " · Po terminie" : ""}</p>}
      {state.reviewDeadline && <p className={state.reviewDeadline <= now ? "font-bold text-rose-800" : "font-medium"}>Termin decyzji obsługi: {formatDeadline(state.reviewDeadline)}{state.reviewDeadline <= now ? " · Po terminie" : ""}</p>}
      {task?.deadline ? <p className="font-semibold">Termin: {formatDeadline(new Date(task.deadline))}</p> : <>
        {state.approvalDeadline && <p className="font-medium">Termin decyzji: {formatDeadline(state.approvalDeadline)}{state.approvalDeadline <= now ? " · Po terminie" : ""}</p>}
        {state.paymentDeadline && <p className="font-medium">Termin płatności: {formatDeadline(state.paymentDeadline)}{state.paymentExpired ? " · Po terminie" : ""}</p>}
      </>}
      {state.tasks.slice(1).map(secondary => <Link key={secondary.id} href={secondary.href} className="block font-semibold underline">{secondary.actionLabel ?? secondary.title}</Link>)}
    </div>}
    <div className="mt-auto flex flex-wrap items-center gap-2">
      {actionHref && actionHref !== href ? <Link href={actionHref} prefetch={taskKind === "pay" ? false : undefined} className="ui-btn ui-btn-primary flex-1 text-center text-xs sm:text-sm">{actionLabel}</Link> :
        <BookingDetailsLink bookingId={b.id} primary={!!task} label={task ? actionLabel : "Zobacz szczegóły"} />}
      {actionHref && actionHref !== href && <Link href={href} aria-label="Zobacz szczegóły" className="ui-btn px-3 text-xs">Szczegóły</Link>}
      {canChat && (b.conversation ? <Link href={`/chat/${b.conversation.id}`} className="ui-btn px-3 text-xs">Chat</Link> :
        <form action={openChatFromBookingAction}><input type="hidden" name="bookingId" value={b.id}/><button type="submit" className="ui-btn px-3 text-xs">Chat</button></form>)}
    </div>
    {reviewAvailable && <ReviewForm bookingId={b.id} role={ownerRole ? "RENTER" : "OWNER"} open={reviewOpen} />}
  </li>;
}

export default async function BookingsPage({ searchParams }: { searchParams?: Promise<SP> }) {
  const p = (await searchParams) ?? {};
  const session = await getSession();
  const userId = session?.user?.id;
  if (!userId) return <div className="mx-auto max-w-4xl p-6"><p className="mb-2 text-red-600">Musisz się zalogować, aby zobaczyć swoje rezerwacje.</p><Link href={`/login?callbackUrl=${encodeURIComponent(p.review ? `/bookings?review=${encodeURIComponent(p.review)}#review-${encodeURIComponent(p.review)}` : "/bookings")}`} className="font-semibold text-violet-700 underline">Zaloguj się</Link></div>;

  const mStatus = normalizedStatus(p.mStatus), oStatus = normalizedStatus(p.oStatus);
  const mSort = normalizedSort(p.mSort), oSort = normalizedSort(p.oSort);
  const mFrom = parseDay(p.mFrom), mTo = parseDay(p.mTo), oFrom = parseDay(p.oFrom), oTo = parseDay(p.oTo);
  const madeWhere: Prisma.BookingWhereInput = { renterId: userId };
  const ownerWhere: Prisma.BookingWhereInput = { ownerId: userId };
  if (p.review) { madeWhere.id = p.review; ownerWhere.id = p.review; }
  else {
    if (mStatus !== "all") madeWhere.status = mStatus;
    if (oStatus !== "all") ownerWhere.status = oStatus;
    if (mFrom || mTo) madeWhere.startDate = { gte: mFrom, lte: mTo ? endOfDay(mTo) : undefined };
    if (oFrom || oTo) ownerWhere.startDate = { gte: oFrom, lte: oTo ? endOfDay(oTo) : undefined };
  }
  const [asRenter, asOwner, currentUser] = await Promise.all([
    prisma.booking.findMany({ where: madeWhere, select: listSelect, orderBy: [orderBy[mSort], { id: "desc" }] }),
    prisma.booking.findMany({ where: ownerWhere, select: listSelect, orderBy: [orderBy[oSort], { id: "desc" }] }),
    prisma.user.findUnique({ where: { id: userId }, select: { phone: true, phoneVerifiedAt: true } }),
  ]);
  const renterIds = [...new Set(asOwner.map(b => b.renter.id))];
  const renterAgg = renterIds.length ? await prisma.review.groupBy({ by: ["revieweeId"], where: { revieweeId: { in: renterIds }, role: "RENTER" }, _avg: { rating: true }, _count: { rating: true } }) : [];
  const renterStats = new Map(renterAgg.map(r => [r.revieweeId, { avg: r._avg.rating ?? null, count: r._count.rating }]));
  const section = p.review ? asOwner.length ? "owner" : "renter" : p.section === "owner" || !p.section && !asRenter.length && asOwner.length ? "owner" : "renter";
  const ownerRole = section === "owner";
  const paymentId = ownerRole ? undefined : p.payment;
  const group = p.review ? "all" : sections.some(s => s.id === p.view) ? p.view! : "all";
  const now = new Date();
  const phoneVerified = !!verifiedPhone(currentUser);
  const all = (ownerRole ? asOwner : asRenter).map(b => {
    const reviewAvailable = isReadyForReview(b, now) && !b.reviews.some(r => r.reviewerId === userId && r.role === (ownerRole ? "RENTER" : "OWNER"));
    const state = bookingListPresentation(b, userId, now, reviewAvailable, paymentId);
    return { b, reviewAvailable, group: state.group, state };
  });
  const filters = { mStatus, mFrom: mFrom?.toISOString().slice(0,10) ?? "", mTo: mTo?.toISOString().slice(0,10) ?? "", mSort,
    oStatus, oFrom: oFrom?.toISOString().slice(0,10) ?? "", oTo: oTo?.toISOString().slice(0,10) ?? "", oSort };
  const other: Record<string, string> = ownerRole ? { mStatus, mFrom: filters.mFrom, mTo: filters.mTo, mSort } : { oStatus, oFrom: filters.oFrom, oTo: filters.oTo, oSort };
  const listUrl = (changes: Record<string,string>) => "/bookings?" + new URLSearchParams({ ...filters, section, view: group, ...changes }).toString();
  const clearHref = listUrl(ownerRole ? { oStatus:"all", oFrom:"", oTo:"", oSort:"start_asc", view:"all" } : { mStatus:"all", mFrom:"", mTo:"", mSort:"start_asc", view:"all" });
  return <div className="booking-list-page mx-auto space-y-4 pb-8 lg:space-y-5">
    <header><h1 className="text-2xl font-bold tracking-tight lg:text-3xl">Rezerwacje</h1><p className="mt-1 hidden text-sm text-slate-500 lg:block">Sprawdź status wynajmu i kolejne działania.</p></header>
    <nav aria-label="Rola w rezerwacji" className="grid grid-cols-2 gap-2 lg:gap-3">
      {([{ id: "renter", label: "Wypożyczam", subtitle: "Rezerwacje jako najemca", count: asRenter.length }, { id: "owner", label: "Udostępniam", subtitle: "Rezerwacje moich przedmiotów", count: asOwner.length }] as const).map(role => <Link key={role.id} href={listUrl({ section:role.id, view:"all" })} aria-current={section === role.id ? "page" : undefined} className={`flex min-w-0 items-center gap-2 rounded-xl border p-3 lg:gap-3 lg:p-4 ${section === role.id ? "border-violet-700 bg-violet-700 text-white" : "border-slate-200 bg-white text-slate-900"}`}>
        <span aria-hidden="true" className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg lg:h-10 lg:w-10 ${section === role.id ? "bg-white/20" : "bg-violet-100 text-violet-700"}`}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-5 w-5">{role.id === "renter" ? <path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 5 9-5M12 12v9"/> : <path d="m3 11 4-4 4 2 4-2 6 4-7 8-7-2zM9 10l5 4 3-3"/>}</svg></span>
        <span className="min-w-0 flex-1"><span className="block text-xs font-bold sm:text-sm lg:text-lg">{role.label}</span><span className={`hidden text-xs lg:block ${section === role.id ? "text-violet-100" : "text-slate-500"}`}>{role.subtitle}</span></span><span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold ${section === role.id ? "bg-white/20" : "bg-violet-100 text-violet-800"}`}>{role.count}</span>
      </Link>)}
    </nav>
    {p.review && <Link href={listUrl({view:"all"})} className="inline-block text-sm font-semibold text-violet-700">← Wszystkie rezerwacje</Link>}
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <nav aria-label="Stan rezerwacji" className="flex max-w-full items-center gap-1 overflow-x-auto">
          {[{id:"all",name:"Wszystkie"},...sections].map(s => <Link key={s.id} href={listUrl({view:s.id})} aria-current={group===s.id?"page":undefined} className={`shrink-0 rounded-full px-3 py-2 text-xs font-semibold lg:text-sm ${group===s.id?"bg-violet-100 text-violet-800":"text-slate-600 hover:bg-white"}`}>{s.name}</Link>)}
        </nav>
        <div className="w-full lg:w-auto"><BookingListFilters key={section+JSON.stringify(filters)} section={section} group={group} status={ownerRole?oStatus:mStatus} from={ownerRole?filters.oFrom:filters.mFrom} to={ownerRole?filters.oTo:filters.mTo} sort={ownerRole?oSort:mSort} other={other} clearHref={clearHref} /></div>
      </div>
      {sections.filter(s => group==="all" || s.id===group).map(s => {
        const rows=all.filter(row=>row.group===s.id);
        if (s.id === "action") rows.sort((a,b) => a.state.actionPriority - b.state.actionPriority);
        if (!rows.length) return null;
        return <section key={s.id} className="space-y-3 pt-1"><h2 className="flex items-center gap-2 text-lg font-bold"><span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${s.dot}`} />{s.name} <span className="text-xs font-normal text-slate-500">({rows.length})</span></h2>
          <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-4">{rows.map(({b,reviewAvailable,state})=><BookingCard key={b.id} booking={b} userId={userId} now={now} ownerRole={ownerRole} stats={renterStats.get(b.renter.id)} ownerPhoneVerified={phoneVerified} reviewAvailable={reviewAvailable} reviewOpen={p.review === b.id} state={state}/>)}</ul>
        </section>;
      })}
      {!all.some(row => group==="all" || row.group===group) && <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">Brak rezerwacji dla wybranych filtrów.</p>}
    </div>
  </div>;
}