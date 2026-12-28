import { pilotListingMessage, pilotBookingMessage } from "@/app/lib/verificationPilot";
import { PUBLIC_TEXT_CONTACT_REQUIRED } from "@/app/lib/chatSafety";
import { isSzukamEnabled } from "@/app/lib/szukamEnvironment";
import { verifiedPhone } from "@/app/lib/phoneVerification";
import { warsawCalendarDate } from "@/app/lib/rentalCalendarDate";
import { occupiedDeliveryMethod } from "@/app/lib/bookingShippingBuffer";
import { blockingBookingDates } from "@/app/lib/approvalExpiry";
import { effectiveMinimumRentalDays } from "@/app/lib/minimumRentalDays";
// app/listing/[id]/page.tsx
import { prisma } from "@/app/lib/prisma";
import { sportLabel, accessoryLabel } from "@/app/lib/listingAttributes";
import { DEPOSITS_ENABLED } from "@/app/lib/features";
import ListingPhotoGallery from "@/app/components/ListingPhotoGallery";
import Link from "next/link";
import { reportHref } from "@/app/lib/marketplaceReports";
import IdentityBadge from "@/app/components/IdentityBadge";
import type { Metadata } from "next";
import { getSession } from "@/app/lib/auth";
import { accountIdentityUrl, hasRequiredIdentity, OWNER_IDENTITY_REQUIRED_MESSAGE } from "@/app/lib/identityRequirement";
import { notFound } from "next/navigation";
import BookingForm from "./_components/BookingForm";
import { matchesRequestAttributes } from "@/app/lib/szukamAttributes";
import { matchesExistingSzukamOfferCategory, isSzukamListing, szukamRentCents } from "@/app/lib/szukam";
import { startChatAction } from "./actions";
import { toggleListingAvailable } from "@/app/listing/actions";
import ListingTermsField from "../ListingTermsField";
import { LISTING_TERMS_REQUIRED } from "@/app/lib/listingTerms";
import PrivateListerDeclarationField from "../PrivateListerDeclarationField";
import { hasPrivateListerDeclaration, PRIVATE_LISTER_BOOKING_BLOCKED, PRIVATE_LISTER_DECLARATION_REQUIRED, privateListerDeclarationSelect } from "@/app/lib/privateListerDeclaration";
import { MARKETPLACE_SUSPENDED } from "@/app/lib/marketplaceModeration";
import SubmitButton from "@/app/components/ClaimActionButton";
import type { Estado, MetodoEnvio } from "@prisma/client";

/* ===================== TYPES ===================== */

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ blad?: string; availability?: string; edited?: string; szukam?: string }>;
};

/* ===================== LABELS ===================== */

const enumLabels: Record<string, string> = {
  WOMAN: "Kobieta",
  MAN: "Mężczyzna",
  UNISEX: "Unisex",
  KIDS: "Dziecko",

  ABRIGO: "Płaszcz",
  MARYNARKA: "Marynarka",
  CHAQUETA: "Kurtka",
  CAMISA: "Koszula",
  BLUSA: "Bluzka",
  VESTIDO: "Sukienka",
  PANTALON: "Spodnie",
  FALDA: "Spódnica",
  TRAJE: "Garnitur",
  SUDADERA: "Bluza",
  JERSEY: "Sweter",
  MONO: "Kombinezon",
  ACCESORIO: "Akcesoria",
  ZAPATO: "Buty",
  OTRO: "Inne",
};

const labelEnum = (v?: string | null) => {
  if (!v) return "—";
  const key = v.trim().toUpperCase();
  return enumLabels[key] ?? v;
};

const estadoLabels: Record<Estado, string> = {
  NUEVO: "Nowy",
  COMO_NUEVO: "Jak nowy",
  USADO: "Używany",
  MUY_USADO: "Bardzo zużyty",
};

const envioLabels: Record<MetodoEnvio, string> = {
  RECOGIDA_LOCAL: "Tylko odbiór osobisty",
  ENVIO_CORREOS: "Tylko InPost",
  MENSAJERIA: "Tylko InPost",
  OTRO: "Odbiór osobisty lub InPost",
  BOTH: "Odbiór osobisty lub InPost",
};

const colorMap: Record<string, string> = {
  negro: "#111111",
  blanco: "#f5f5f5",
  gris: "#9ca3af",
  azul: "#2563eb",
  rojo: "#dc2626",
  verde: "#16a34a",
  beige: "#d1bfa7",
  marrón: "#8b5e34",
  marron: "#8b5e34",
  rosa: "#ec4899",
  morado: "#7e22ce",
  amarillo: "#f59e0b",
  naranja: "#f97316",
};

/* ===================== HELPERS ===================== */

function plOceny(n: number) {
  if (n === 1) return "ocena";
  if (n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14)) {
    return "oceny";
  }
  return "ocen";
}

function materialsToArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

const pill = (text: string, cls = "bg-gray-50 text-gray-700 border-gray-200") => (
  <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs ${cls}`}>
    {text}
  </span>
);

/* ===================== PAGE ===================== */

export default async function ListingDetail({ params, searchParams }: PageProps) {
  const { id } = await params;
  const sp = (await searchParams) ?? {};
  const error = sp.blad;

  const [listing, session] = await Promise.all([
    prisma.listing.findUnique({
      where: { id, moderationBlockedAt: null },
      select: {
        id: true,
        title: true,
        description: true,
        pricePerDay: true,
        minimumRentalDays: true,
        city: true,
        postalCode: true,
        createdAt: true,
        userId: true,
        user: { select: { id: true, name: true, identityStatus: true, identityVerifiedAt: true, identityLivemode: true, marketplaceSuspendedAt: true } },
        estado: true,
        fianza: true,
        metodoEnvio: true,
        marca: true,
        available: true,
        isDraft: true,
        ...privateListerDeclarationSelect,
        images: true,
        gender: true,
        sport: true,
        pregnancy: true,
        size: true,
        color: true,
        category:true,itemType:true,model:true,specifications:true,dimensions:true,
        garmentType: true,
        accessoryType: true,
        otherGarmentType: true,
        otherAccessoryType: true,
        otherSport: true,
        materials: true,
      },
    }),
    getSession(),
  ]);
  const renterAccount = session?.user?.id ? await prisma.user.findUnique({ where: { id: session.user.id }, select: { phone: true, phoneVerifiedAt: true, identityStatus: true, identityVerifiedAt: true, identityLivemode: true, marketplaceSuspendedAt: true } }) : null;
  const phoneVerified = verifiedPhone(renterAccount) !== null;
  const identityVerified = hasRequiredIdentity(renterAccount);

  const szukamId = isSzukamEnabled() && typeof sp.szukam === "string" ? sp.szukam : null;
  const offer = szukamId && session?.user?.id ? await prisma.szukamOffer.findFirst({
    where: {id: szukamId, listingId: id, request: {renterId: session.user.id}, booking: null},
    include: {request: true},
  }) : null;
  const localPickup = offer && listing && isSzukamListing(listing,offer.request) && matchesExistingSzukamOfferCategory(offer.request.category, listing.category, listing.garmentType) && matchesRequestAttributes(offer.request,listing) &&
    szukamRentCents(listing.pricePerDay, listing.minimumRentalDays, offer.request.startDate, offer.request.endDate) === offer.rentAmountCents
    ? {
      offerId: offer.id,
      city: offer.request.city, district: offer.request.district,
      pickupFrom: offer.pickupFrom,
      pickupTo: offer.pickupTo,
      startDate: offer.request.startDate.toISOString().slice(0, 10),
      endDate: offer.request.endDate.toISOString().slice(0, 10),
    } : undefined;

  if (!listing) notFound();
  const isOwner = session?.user?.id === listing.userId;
  if (!isOwner && (listing.isDraft || listing.user.marketplaceSuspendedAt)) notFound();
  const ownerIdentityVerified = hasRequiredIdentity(listing.user);
  const ownerDeclared = hasPrivateListerDeclaration(listing);

  const today = warsawCalendarDate(new Date());
  const occupiedBookings = !isOwner && phoneVerified ? await prisma.booking.findMany({
    where: {
      listingId: listing.id,
      ...blockingBookingDates(),
      endDate: { gte: new Date(Date.parse(`${today}T00:00:00Z`) - 2 * 86_400_000) },
    },
    select: { startDate: true, endDate: true, agreedDeliveryMethod: true, szukamOfferId: true },
  }) : [];
  const occupiedRanges = occupiedBookings.map(booking => ({
    start: booking.startDate.toISOString().slice(0, 10),
    end: booking.endDate.toISOString().slice(0, 10),
    method: occupiedDeliveryMethod(booking),
  }));

  const ownerStats = await prisma.review.aggregate({
    where: { revieweeId: listing.userId, role: "OWNER" },
    _avg: { rating: true },
    _count: { rating: true },
  });

  const ownerAvg = ownerStats._avg.rating ?? 0;
  const ownerCount = ownerStats._count.rating ?? 0;

  const materials = materialsToArray(listing.materials);

  const colorBg = colorMap[(listing.color ?? "").toLowerCase()] ?? "transparent";

  return (
    <div className="max-w-6xl mx-auto p-6">
      {listing.isDraft && <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 space-y-3"><p><strong>Szkic — widoczny tylko dla Ciebie.</strong> Dane i zdjęcia zostały zapisane. Aby udostępnić ogłoszenie, zweryfikuj tożsamość i wybierz „Opublikuj ogłoszenie”.</p>{!ownerIdentityVerified && <Link href={accountIdentityUrl(`/listing/${listing.id}`)} className="ui-btn ui-btn-primary">Zweryfikuj tożsamość</Link>}</div>}
      {/* Top bar */}
      <div className="flex items-center justify-between mb-6">
        <Link href="/listing" className="text-blue-600 underline">
          ← Wróć do ogłoszeń
        </Link>

        {!isOwner && !renterAccount?.marketplaceSuspendedAt && listing.available && !listing.isDraft && (
          <form action={startChatAction}>
            <input type="hidden" name="listingId" value={listing.id} />
            <input type="hidden" name="ownerId" value={listing.userId} />
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition"
            >
              Zapytaj o przedmiot
            </button>
          </form>
        )}
      </div>

      {error && <p role="alert" className="mb-6 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
        {error === "zbyt-krotki-okres"
          ? `Minimalny okres wynajmu tego przedmiotu: ${effectiveMinimumRentalDays(listing.minimumRentalDays)} ${effectiveMinimumRentalDays(listing.minimumRentalDays) === 1 ? "dzień" : "dni"}. Wybierz dłuższy okres.`
          : ({
              pilot: pilotBookingMessage,
              "tozsamosc-wlasciciela": OWNER_IDENTITY_REQUIRED_MESSAGE,
              "oswiadczenie-wlasciciela": PRIVATE_LISTER_BOOKING_BLOCKED,
              "termin-za-wczesny": "Wybierz termin zgodny z metodą przekazania: odbiór osobisty od dziś, InPost najwcześniej pojutrze.",
              "termin-jest-zajety": "Wybrany termin jest już zajęty. Wybierz inne daty.",
              "ogloszenie-zmienione": "Warunki ogłoszenia się zmieniły. Sprawdź aktualną cenę i minimalny okres wynajmu.",
              "brak-danych": "Uzupełnij datę rozpoczęcia i zakończenia rezerwacji.",
              "nieprawidlowe-daty": "Podano nieprawidłowe daty. Wybierz termin ponownie.",
              "data-zakonczenia-przed-poczatkiem": "Data zakończenia nie może być wcześniejsza niż data rozpoczęcia.",
              "ogloszenie-nie-istnieje": "Nie znaleziono tego ogłoszenia.",
              "wlasne-ogloszenie": "Nie możesz zarezerwować własnego przedmiotu.",
              "ogloszenie-niedostepne": "Ten przedmiot nie jest obecnie dostępny do rezerwacji.",
              "nieprawidlowa-cena": "Nie można zarezerwować przedmiotu z powodu nieprawidłowej ceny.",
              "nieprawidlowa-kaucja": "Nie można zarezerwować przedmiotu z powodu nieprawidłowej kaucji.",
            } as Record<string, string>)[error] ?? "Nie udało się wysłać prośby o rezerwację. Spróbuj ponownie."}
      </p>}

      {/* Layout: content + sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* LEFT: main content */}
        <div className="min-w-0 lg:col-span-2 space-y-6">
          {/* Header card */}
          <section className="surface-card p-5 sm:p-7">
            <div className="flex flex-col gap-3">
              <div className="flex min-w-0 flex-col gap-3">
                <div className="min-w-0">
                  <h1 className="text-2xl font-bold leading-tight whitespace-normal [overflow-wrap:anywhere]">
                    {listing.title}
                  </h1>

                  <div className="mt-1 text-sm text-gray-600">
                    {listing.city ?? "—"}{" "}
                    {listing.postalCode ? `(${listing.postalCode})` : ""}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {listing.estado && pill(`Stan: ${estadoLabels[listing.estado]}`)}
                  {!localPickup && listing.metodoEnvio && pill(`Dozwolone przekazanie: ${envioLabels[listing.metodoEnvio]}`)}
                  {pill(
                    listing.isDraft ? "Szkic — prywatny" : listing.available ? "Aktywne" : "Nieaktywne",
                    listing.available
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-rose-50 text-rose-700 border-rose-200"
                  )}
                </div>
              </div>

              <div className="text-sm text-gray-500">
                Opublikowane przez{" "}
                <Link href={`/users/${listing.userId}`} className="font-medium text-violet-700 hover:underline">
                  {listing.user?.name ?? "Użytkownik"}
                </Link>{" "}
                ({new Date(listing.createdAt).toLocaleDateString("pl-PL")})
                {listing.user && <IdentityBadge user={listing.user} />}
                {!isOwner && (
                  <div className="mt-2">
                    <Link href={reportHref("LISTING", listing.id)} className="text-sm text-slate-600 underline">Zgłoś ogłoszenie</Link>
                  </div>
                )}
                {ownerCount > 0 && (
                  <>
                    {" • "}★ {ownerAvg.toFixed(1)} ({ownerCount} {plOceny(ownerCount)})
                  </>
                )}
              </div>

              {listing.description ? (
                <p className="text-gray-800 whitespace-pre-wrap leading-relaxed">
                  {listing.description}
                </p>
              ) : (
                <p className="text-gray-400">Brak opisu.</p>
              )}
            </div>
          </section>

          {/* Details as chips */}
          <section className="surface-card p-5 sm:p-7">
            <h2 className="text-lg font-semibold mb-3">Szczegóły</h2>

            <div className="flex flex-wrap gap-2">
              {pill(`Marka: ${listing.marca ?? "—"}`)}
              {listing.category!=="FASHION" ? <>{pill(listing.category==="HOME"?"Dom i ogród":"Sport i rekreacja")}{listing.itemType&&pill(listing.itemType)}{listing.model&&pill(`Model: ${listing.model}`)}{listing.specifications&&pill(listing.specifications)}{listing.dimensions&&pill(listing.dimensions)}{listing.sport&&pill(`Sport: ${sportLabel(listing.sport)??listing.sport}`)}{listing.gender&&pill(`Płeć: ${labelEnum(listing.gender)}`)}{listing.size&&pill(`Rozmiar: ${listing.size}`)}{listing.color&&pill(`Kolor: ${labelEnum(listing.color)}`)}{listing.otherGarmentType&&pill(listing.otherGarmentType)}{listing.otherAccessoryType&&pill(listing.otherAccessoryType)}</> : <>{pill(`Kategoria: ${labelEnum(listing.garmentType)}`)}
              {accessoryLabel(listing.accessoryType) && pill(`Akcesorium: ${listing.accessoryType === "INNE" && listing.otherAccessoryType ? listing.otherAccessoryType : accessoryLabel(listing.accessoryType)}`)}
              {pill(`Płeć: ${labelEnum(listing.gender)}`)}
              {listing.garmentType === "OTRO" && listing.otherGarmentType && pill(`Przedmiot: ${listing.otherGarmentType}`)}
              {listing.sport && pill(`Sport: ${listing.sport === "INNY" && listing.otherSport ? listing.otherSport : sportLabel(listing.sport) ?? listing.sport}`)}
              {listing.pregnancy && pill("Odzież ciążowa")}
              {pill(`Rozmiar: ${listing.size ?? "—"}`)}

              <span className="inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs bg-gray-50 text-gray-700 border-gray-200">
                Kolor:
                <span
                  className="inline-block h-3 w-3 rounded-full border"
                  style={{ backgroundColor: colorBg }}
                  title={listing.color ?? ""}
                />
                {listing.color ?? "—"}
              </span>

              {pill(`Materiały: ${materials.length ? materials.join(", ") : "—"}`)}</>}
            </div>
          </section>

          {/* Images */}
          {listing.images.length > 0 && (
            <section className="surface-card p-5 sm:p-7">
              <h2 className="text-lg font-semibold mb-3">Zdjęcia</h2>
              <ListingPhotoGallery title={listing.title} photos={listing.images.slice().sort((a, b) => a.order - b.order)} />
            </section>
          )}

          {/* Owner controls (left bottom) */}
          {isOwner && (
            <section className="surface-card p-5 sm:p-7 space-y-3">
              <h2 className="text-lg font-semibold">Panel właściciela</h2>
              {!listing.isDraft && sp.edited === "1" && (
                <p role="status" className="text-sm text-emerald-800">Zmiany w ogłoszeniu zostały zapisane.</p>
              )}
              {!listing.isDraft && <Link href={`/listing/${listing.id}/edit`} className="ui-btn">Edytuj ogłoszenie</Link>}

              {!listing.isDraft && sp.availability === (listing.available ? "active" : "inactive") && (
                <p role="status" className="text-sm text-emerald-800">
                  {listing.available ? "Ogłoszenie zostało aktywowane." : "Ogłoszenie zostało dezaktywowane."}
                </p>
              )}
              <div className="text-sm text-gray-700">
                Status ogłoszenia:{" "}
                <strong>{listing.isDraft ? "Szkic — prywatny" : listing.available ? "Aktywne" : "Nieaktywne"}</strong>
              </div>

              {sp.availability === "pilot" && <p role="alert" className="text-sm text-red-700">{pilotListingMessage}</p>}
              {sp.availability === "contact-required" && <p role="alert" className="text-sm text-red-700">{PUBLIC_TEXT_CONTACT_REQUIRED}</p>}
              {sp.availability === "terms-required" && <p role="alert" className="text-sm text-red-700">{LISTING_TERMS_REQUIRED}</p>}
              {sp.availability === "declaration-required" && <p role="alert" className="text-sm text-red-700">{PRIVATE_LISTER_DECLARATION_REQUIRED}</p>}
              {sp.availability === "declared" && ownerDeclared && <p role="status" className="text-sm text-emerald-800">Oświadczenie zostało zapisane.</p>}
              {listing.available && !listing.isDraft && !ownerDeclared && (
                <form action={toggleListingAvailable} className="space-y-3">
                  <input type="hidden" name="listingId" value={listing.id} />
                  <input type="hidden" name="availabilityIntent" value="declare" />
                  <PrivateListerDeclarationField required />
                  <SubmitButton type="submit" className="ui-btn">Zapisz oświadczenie</SubmitButton>
                </form>
              )}
              <form action={toggleListingAvailable} className="space-y-3">
                <input type="hidden" name="listingId" value={listing.id} />
                <input type="hidden" name="availabilityIntent" value={listing.available ? "deactivate" : "activate"} />
                {!listing.available && <><PrivateListerDeclarationField required /><ListingTermsField required /></>}
                <SubmitButton
                  type="submit"
                  className={`px-4 py-2 rounded-lg text-white transition ${
                    listing.available
                      ? "bg-red-600 hover:bg-red-700"
                      : "bg-emerald-600 hover:bg-emerald-700"
                  }`}
                >
                  {listing.isDraft ? "Opublikuj" : listing.available ? "Dezaktywuj" : "Aktywuj"} ogłoszenie
                </SubmitButton>
              </form>
            </section>
          )}
        </div>

        {/* RIGHT: sidebar */}
        <aside className="lg:col-span-1 space-y-4 lg:sticky lg:top-6">
          {/* Price card */}
          <section className="surface-card p-5 sm:p-7">
            <h2 className="text-lg font-semibold mb-3">Cena</h2>
            <p className="mb-3 text-sm"><strong>Minimalny okres wynajmu:</strong> {effectiveMinimumRentalDays(listing.minimumRentalDays)} {effectiveMinimumRentalDays(listing.minimumRentalDays) === 1 ? "dzień" : "dni"}</p>

            <div className={`grid grid-cols-1 ${DEPOSITS_ENABLED ? "sm:grid-cols-2" : ""} gap-3`}>
              <div className="rounded-lg border bg-gray-50 p-3">
                <div className="text-xs text-gray-600">Cena za dzień</div>
                <div className="text-2xl font-bold text-gray-900">
                  {listing.pricePerDay} zł
                </div>
              </div>

              {DEPOSITS_ENABLED && <div className="rounded-lg border bg-gray-50 p-3">
                <div className="text-xs text-gray-600">Kaucja</div>
                <div className="text-2xl font-bold text-gray-900">
                  {listing.fianza != null ? `${listing.fianza} zł` : "—"}
                </div>
              </div>}
            </div>

            {DEPOSITS_ENABLED && <p className="mt-3 text-xs text-gray-600">
              Kaucja jest zwrotna zgodnie z warunkami (po zwrocie produktu i potwierdzeniu braku uszkodzeń).
            </p>}
            {!localPickup && <p className="mt-2 text-xs text-gray-600">
              Jeśli wybierzecie wysyłkę InPost, koszt etykiety nie jest wliczony w cenę najmu. Osoba nadająca przesyłkę opłaca ją bezpośrednio w InPost.
            </p>}
          </section>

          {/* Booking (only not owner) */}
          {!isOwner && (
            <section className="surface-card p-5 sm:p-7">
              <h2 className="text-lg font-semibold mb-3">Rezerwacja</h2>
              <p className="mb-3 text-sm text-slate-700">
                Standardowe czyszczenie jest w cenie najmu. Nie musisz prać ani prasować
                przedmiotu przed zwrotem. Zwykłe ślady użytkowania nie wiążą się z dodatkową
                opłatą. W razie uszkodzenia lub trudnego zabrudzenia skontaktuj się
                z właścicielem przed czyszczeniem lub naprawą.{" "}
                <Link href="/regulamin#czyszczenie-zwykle-zuzycie-i-uszkodzenia" className="underline underline-offset-2">
                  Zasady czyszczenia i zwrotu
                </Link>
              </p>
              {ownerDeclared && <p className="mb-3 text-sm text-slate-700">Właściciel: osoba prywatna — na podstawie oświadczenia</p>}
              {renterAccount?.marketplaceSuspendedAt ? <p className="text-sm text-slate-700">{MARKETPLACE_SUSPENDED}</p> : szukamId && session?.user?.id && !localPickup
                ? <p>Oferta jest niedostępna. <Link href="/szukam">Wróć do Szukam</Link></p>
                : ownerDeclared ? <BookingForm
                key={localPickup?.offerId ?? listing.id}
                listingId={listing.id}
                deliveryPolicy={listing.metodoEnvio}
                isLoggedIn={!!session?.user?.id}
                pricePerDay={listing.pricePerDay}
                minimumRentalDays={effectiveMinimumRentalDays(listing.minimumRentalDays)}
                fianza={DEPOSITS_ENABLED ? listing.fianza ?? 0 : 0}
                phoneVerified={phoneVerified}
                identityVerified={identityVerified}
                ownerIdentityVerified={ownerIdentityVerified}
                occupiedRanges={occupiedRanges}
                localPickup={localPickup}
              /> : <p className="text-sm text-slate-700">{PRIVATE_LISTER_BOOKING_BLOCKED}</p>}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

/* ===================== SEO ===================== */

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;

  const listing = await prisma.listing.findUnique({
    where: { id, moderationBlockedAt: null, user: { marketplaceSuspendedAt: null } },
    select: { title: true, city: true, postalCode: true, isDraft: true },
  });

  return {
    title: listing && !listing.isDraft ? `${listing.title} | Ogłoszenia` : "Ogłoszenie",
    description: listing && !listing.isDraft && listing.city
      ? listing.postalCode
        ? `Ogłoszenie w ${listing.city} (${listing.postalCode})`
        : `Ogłoszenie w ${listing.city}`
      : undefined,
  };
}
