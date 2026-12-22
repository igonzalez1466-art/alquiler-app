import { isSzukamEnabled } from "@/app/lib/szukamEnvironment";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { authConfig } from "@/auth.config";
import { prisma } from "@/app/lib/prisma";
import { warsawCalendarDate } from "@/app/lib/rentalCalendarDate";
import { CATEGORIES, categoryLabel, isListingCategory } from "@/app/lib/listingCategories";
import { matchesSzukamCategory, matchesExistingSzukamOfferCategory, szukamRequestFilters, isSzukamListing, PERSONAL_PICKUP, SZUKAM_CITY, SZUKAM_DISTRICTS, szukamListingSelect, szukamRentCents } from "@/app/lib/szukam";
import { publishSzukamRequest } from "./actions";
import OfferForm from "./OfferForm";

const money = new Intl.NumberFormat("pl-PL", {style: "currency", currency: "PLN"});
const date = new Intl.DateTimeFormat("pl-PL", {dateStyle: "medium", timeZone: "UTC"});

export default async function SzukamPage({searchParams}: {searchParams: Promise<{error?: string; category?: string; district?: string; request?: string; listing?: string}>}) {
  if (!isSzukamEnabled()) notFound();
  const session = await getServerSession(authConfig);
  const userId = session?.user?.id;
  const {error, category, district, request: requestId, listing: listingId} = await searchParams;
  const filters = szukamRequestFilters(category, district);
  const today = warsawCalendarDate(new Date());
  const [requests, owned] = await Promise.all([
    prisma.szukamRequest.findMany({
      where: {startDate: {gte: new Date(today)}, ...(typeof requestId === "string" && requestId ? {id:requestId}:filters)},
      orderBy: {createdAt: "desc"},
      take: 50,
      include: {offers: {
        where: {OR: userId ? [{request: {renterId: userId}}, {listing: {userId}}] : []},
        include: {listing: {select: {title: true, ...szukamListingSelect}}, booking: {select: {id: true}}},
      }},
    }),
    userId ? prisma.listing.findMany({
      where: {userId, available: true, isDraft: false},
      select: {id: true, title: true, ...szukamListingSelect},
      orderBy: {title: "asc"},
    }) : [],
  ]);
  return (
    <div className="mx-auto max-w-2xl space-y-5 px-4 py-8">
      <header><h1 className="text-3xl font-bold">Szukam do wypożyczenia</h1><p>{SZUKAM_CITY} · {PERSONAL_PICKUP}</p></header>
      {error && <p role="alert" className="text-red-700">
        {error === "request" ? "Sprawdź tytuł, kategorię, dzielnicę i daty." :
          error === "pickup" ? "Potwierdź, że możesz przekazać przedmiot osobiście." :
          "Sprawdź dostępność ogłoszenia, okres najmu i godziny odbioru."}
      </p>}
      {userId ? <details className="surface-card space-y-3 p-4">
        <summary className="cursor-pointer font-semibold">Dodaj prośbę</summary>
        <form action={publishSzukamRequest} className="grid gap-3">
          <label className="grid gap-1">Czego szukasz?<input className="ui-input" name="title" placeholder="Np. wiertarka, kurtka narciarska" required maxLength={120} /></label>
          <label className="grid gap-1">Kategoria<select className="ui-input" name="category" required>
            <option value="">Wybierz kategorię</option>
            {CATEGORIES.map(category => <option key={category.value} value={category.value}>{category.label}</option>)}
          </select></label>
          <label className="grid gap-1">Dzielnica<select className="ui-input" name="district" required>
            <option value="">Wybierz dzielnicę</option>
            {SZUKAM_DISTRICTS.map(district => <option key={district}>{district}</option>)}
          </select></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1">Dzień odbioru<input className="ui-input" type="date" name="startDate" min={today} required /></label>
            <label className="grid gap-1">Dzień zwrotu<input className="ui-input" type="date" name="endDate" min={today} required /></label>
          </div>
          <button className="ui-btn ui-btn-primary">Opublikuj prośbę</button>
        </form>
      </details> : <Link className="ui-btn ui-btn-primary" href="/login?callbackUrl=%2Fszukam">Zaloguj się, aby dodać prośbę lub ofertę</Link>}
      <form method="get" className="surface-card grid gap-3 p-4" aria-label="Filtruj prośby">
        <h2 className="font-semibold">Filtruj prośby</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">Kategoria<select className="ui-input" name="category" defaultValue={filters.category ?? ""}>
            <option value="">Wszystkie kategorie</option>
            {CATEGORIES.map(category => <option key={category.value} value={category.value}>{category.label}</option>)}
          </select></label>
          <label className="grid gap-1">Dzielnica<select className="ui-input" name="district" defaultValue={filters.district ?? ""}>
            <option value="">Wszystkie dzielnice</option>
            {SZUKAM_DISTRICTS.map(district => <option key={district}>{district}</option>)}
          </select></label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button className="ui-btn ui-btn-primary">Filtruj</button>
          <Link className="text-sm underline" href="/szukam">Wyczyść filtry</Link>
        </div>
      </form>
      {requestId && <Link href="/szukam" className="text-sm underline">Wszystkie prośby</Link>}
      {requests.length === 0 && <p>Brak aktywnych próśb.</p>}
      {requests.map(request => {
        const offers = request.offers ?? [];
        const listings = owned.flatMap(listing => {
          if (!isSzukamListing(listing) || !matchesSzukamCategory(request.category, listing.category) || offers.some(offer => offer.listingId === listing.id)) return [];
          const cents = szukamRentCents(listing.pricePerDay, listing.minimumRentalDays, request.startDate, request.endDate);
          return cents === null ? [] : [{id: listing.id, title: listing.title, rent: money.format(cents / 100)}];
        });
        return <article id={`szukam-${request.id}`} key={request.id} className="surface-card space-y-3 p-4">
          <h2 className="text-xl font-semibold">{request.title}</h2>
          <p className="text-sm font-medium text-violet-700">{request.category ? categoryLabel(request.category) : "Bez kategorii (starsza prośba)"}</p>
          <p>{PERSONAL_PICKUP} · {request.district}, {SZUKAM_CITY}</p>
          <p>{date.format(request.startDate)} – {date.format(request.endDate)}</p>
          {userId && userId !== request.renterId && (isListingCategory(request.category) ?
            <OfferForm requestId={request.id} listings={listings} initialListingId={requestId===request.id?listingId:undefined} /> :
            <p className="text-sm">{request.category ? "Brak pasujących ogłoszeń do złożenia oferty." : "Ta prośba nie ma kategorii. Nowe oferty wymagają prośby z wybraną kategorią."}</p>)}
          {offers.map(offer => {
            const currentCents = szukamRentCents(offer.listing.pricePerDay, offer.listing.minimumRentalDays, request.startDate, request.endDate);
            return <section key={offer.id} className="space-y-2 rounded-lg border p-3">
              <h3 className="font-semibold">{offer.listing.title}</h3>
              <p>{PERSONAL_PICKUP} · {request.district}, {SZUKAM_CITY} · {offer.pickupFrom}–{offer.pickupTo}</p>
              <p>Za cały okres: <strong>{money.format(offer.rentAmountCents / 100)}</strong></p>
              {offer.booking ? <Link href={`/bookings/${offer.booking.id}`}>Zobacz rezerwację</Link> : userId === request.renterId &&
                (isSzukamListing(offer.listing) && matchesExistingSzukamOfferCategory(request.category, offer.listing.category) && currentCents === offer.rentAmountCents
                  ? <Link className="ui-btn ui-btn-primary" href={`/listing/${offer.listingId}?szukam=${offer.id}`}>Zarezerwuj</Link>
                  : <p>Oferta jest już niedostępna.</p>)}
            </section>;
          })}
        </article>;
      })}
    </div>
  );
}
