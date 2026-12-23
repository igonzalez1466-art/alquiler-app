import { isSzukamEnabled } from "@/app/lib/szukamEnvironment";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { authConfig } from "@/auth.config";
import { prisma } from "@/app/lib/prisma";
import { blockingBookingDates } from "@/app/lib/approvalExpiry";
import { occupiedDeliveryMethod, PERSONAL_PICKUP_NOTICE, PERSONAL_RETURN_NOTICE, shippingRangesOverlap, shiftBookingDay } from "@/app/lib/bookingShippingBuffer";
import { warsawCalendarDate } from "@/app/lib/rentalCalendarDate";
import { categoryLabel, isListingCategory } from "@/app/lib/listingCategories";
import { matchesSzukamCategory, matchesExistingSzukamOfferCategory, szukamRequestFilters, isSzukamListing, PERSONAL_PICKUP, szukamListingSelect, szukamRentCents, szukamDate } from "@/app/lib/szukam";
import { publishSzukamRequest } from "./actions";
import OfferForm from "./OfferForm";
import { PUBLIC_TEXT_CONTACT_REQUIRED } from "@/app/lib/chatSafety";
import RequestFields from "./RequestFields";
import PolandLocationField from "@/app/components/PolandLocationField";
import { profilePlace, readPolandPlace, validDistrict, localityLabel, samePolandCity } from "@/app/lib/polandLocation";
import { readRequestAttributes, matchesRequestAttributes, requestAttributeLabels, type RequestAttributes } from "@/app/lib/szukamAttributes";

const money = new Intl.NumberFormat("pl-PL", {style: "currency", currency: "PLN"});
const date = new Intl.DateTimeFormat("pl-PL", {dateStyle: "medium", timeZone: "UTC"});

export default async function SzukamPage({searchParams}: {searchParams: Promise<{error?: string; category?: string; district?: string; request?: string; listing?: string; view?: string} & Record<string, string | undefined>>}) {
  if (!isSzukamEnabled()) notFound();
  const session = await getServerSession(authConfig);
  const userId = session?.user?.id;
  const params = await searchParams;
  const {error, category, district, request: requestId, listing: listingId, view} = params;
  const profile = userId ? await prisma.user.findUnique({where:{id:userId},select:{homeCity:true,homeLat:true,homeLng:true}}) : null;
  const base=profilePlace(profile);
  const selected=params.city!==undefined ? readPolandPlace(params.city,params.lat,params.lng) : base;
  const filters = szukamRequestFilters(category,district,selected?.city);
  const draftPlace=readPolandPlace(params.draftCity,params.draftLat,params.draftLng) ?? selected;
  const attributes: RequestAttributes = filters.category ? readRequestAttributes(filters.category,{get:key=>params[key]},false) ?? {} : {};
  const attributeFilters = Object.fromEntries(Object.entries(attributes).map(([key,value])=>[key,typeof value === "string" ? {equals:value,mode:"insensitive"} : value]));
  const today = warsawCalendarDate(new Date());
  const draftCategory = isListingCategory(params.draftCategory) ? params.draftCategory : undefined;
  const draftDistrict=validDistrict(params.draftDistrict) || undefined;
  const draftDay = (value: string | undefined) => {
    const parsed = value && szukamDate(value);
    return parsed && value! >= today ? value : undefined;
  };
  const draftFrom = draftDay(params.draftFrom);
  const draftTo = draftDay(params.draftTo);
  const loginCallback = "/szukam?" + new URLSearchParams(Object.entries(params).filter(([key, value]) => (key === "new" || key.startsWith("draft") || ["city","lat","lng"].includes(key)) && typeof value === "string") as [string, string][]).toString();
  const focused = typeof requestId === 'string' && !!requestId;
  const requestedMine = !!userId && view === 'mine';
  const viewFilter = userId ? { renterId: requestedMine ? userId : {not: userId} } : {};
    const locationQuery = new URLSearchParams(selected ? {city:selected.city,lat:String(selected.lat),lng:String(selected.lng)} : {city:""});
  const listUrl = "/szukam?" + locationQuery.toString() + (requestedMine ? "&view=mine" : "");
  const occupied = {
    where: { ...blockingBookingDates(), endDate: { gte: new Date(shiftBookingDay(today, -1)) } },
    select: { startDate: true, endDate: true, agreedDeliveryMethod: true, szukamOfferId: true },
  } as const;
  const [requestRows, owned] = await Promise.all([
    prisma.szukamRequest.findMany({
      where: {startDate: {gte: new Date(today)}, ...(focused ? {id:requestId} : {...filters,...viewFilter,...attributeFilters})},
      orderBy: {createdAt: "desc"},
      take: 50,
      include: {renter: {select: {id:true,name:true}}, offers: {
        where: {OR: userId ? [{request: {renterId: userId}}, {listing: {userId}}] : []},
        include: {listing: {select: {title: true, user: {select:{id:true,name:true}}, bookings: occupied, ...szukamListingSelect}}, booking: {select: {id: true}}},
      }},
    }),
    userId ? prisma.listing.findMany({
      where: {userId, available: true, isDraft: false},
      select: {id: true, title: true, bookings: occupied, ...szukamListingSelect},
      orderBy: {title: "asc"},
    }) : [],
  ]);
  const requests=selected&&!focused ? requestRows.filter(request=>samePolandCity(request,selected)) : requestRows;
  const mine = focused ? !!userId && requests[0]?.renterId === userId : requestedMine;
  return (
    <div className="mx-auto max-w-2xl space-y-5 px-4 py-8">
      <header className="space-y-2">
        <h1 className="text-3xl font-bold">Szukam do wypożyczenia</h1>
        <p className="text-slate-600">{focused ? localityLabel(requests[0]?.city ?? selected?.city ?? "Polska") : selected?.city ?? "Cała Polska"} · {PERSONAL_PICKUP}</p>
        <p className="text-sm text-slate-600">Sprawdź, czego potrzebują inni, lub opublikuj własną prośbę.</p>
      </header>
      {userId && <nav aria-label="Widoki Szukam" className="grid grid-cols-2 gap-2">
        <Link href={"/szukam?"+locationQuery.toString()} aria-current={!mine ? 'page' : undefined} className={`ui-btn ${!mine ? 'ui-btn-primary' : 'bg-white'}`}>Szukają inni</Link>
        <Link href={"/szukam?"+locationQuery.toString()+"&view=mine"} aria-current={mine ? 'page' : undefined} className={`ui-btn ${mine ? 'ui-btn-primary' : 'bg-white'}`}>Moje prośby</Link>
      </nav>}
      {error && <p role="alert" className="text-red-700">
        {error === "request" ? "Sprawdź tytuł, kategorię, cechy przedmiotu, miasto i daty." :
          error === "contact" ? PUBLIC_TEXT_CONTACT_REQUIRED :
          error === "pickup" ? "Potwierdź, że możesz przekazać przedmiot osobiście." :
          "Sprawdź dostępność ogłoszenia, okres najmu i godziny odbioru."}
      </p>}
      {userId ? <details id="szukam-new" open={params.new === "1" || undefined} className="surface-card scroll-mt-24 space-y-3 p-4">
        <summary className="cursor-pointer font-semibold text-violet-700">+ Dodaj własną prośbę</summary>
        <form action={publishSzukamRequest} className="grid gap-3">
          <label className="grid gap-1">Czego szukasz?<input className="ui-input" name="title" defaultValue={typeof params.draftTitle === "string" ? params.draftTitle.slice(0,120) : undefined} placeholder="Np. wiertarka, kurtka narciarska" required maxLength={120} /></label>
          <RequestFields required initialCategory={draftCategory} />
          <PolandLocationField initial={draftPlace} base={base} required label="Miasto odbioru"/>
          <label className="grid gap-1">Dzielnica (opcjonalnie)<input className="ui-input" name="district" maxLength={80} defaultValue={draftDistrict} placeholder="np. Mokotów"/></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1">Dzień odbioru<input className="ui-input" type="date" name="startDate" min={today} defaultValue={draftFrom} required /></label>
            <label className="grid gap-1">Dzień zwrotu<input className="ui-input" type="date" name="endDate" min={today} defaultValue={draftTo} required /></label>
          </div>
          <p className="text-sm text-slate-600">Możliwy odbiór od dziś. {PERSONAL_RETURN_NOTICE}</p>
          <p className="text-sm text-slate-600">{PERSONAL_PICKUP_NOTICE}</p>
          <button className="ui-btn ui-btn-primary">Opublikuj prośbę</button>
        </form>
      </details> : <Link className="ui-btn ui-btn-primary" href={"/login?callbackUrl=" + encodeURIComponent(loginCallback)}>Zaloguj się, aby dodać prośbę lub ofertę</Link>}
      {!focused && <details className="surface-card p-4" open={filters.category || filters.district || filters.city ? true : undefined}>
        <summary className="cursor-pointer font-semibold text-slate-700">Filtruj prośby{(filters.category || filters.district || filters.city) && <span className="ml-2 text-sm text-violet-700">(aktywne)</span>}</summary>
        <form method="get" className="mt-3 grid gap-3" aria-label="Filtruj prośby">
        {mine && <input type="hidden" name="view" value="mine" />}
        <div className="grid gap-3 sm:grid-cols-2">
          <RequestFields initialCategory={filters.category} initial={attributes} />
          <PolandLocationField initial={selected} base={base} label="Miasto"/>
          <label className="grid gap-1">Dzielnica (opcjonalnie)<input className="ui-input" name="district" maxLength={80} defaultValue={validDistrict(district)??""} placeholder="Dowolna dzielnica"/></label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button className="ui-btn ui-btn-primary">Filtruj</button>
          <Link className="text-sm underline" href={listUrl}>Wyczyść filtry</Link>
        </div>
        </form>
      </details>}
      {focused && <Link href={mine ? '/szukam?view=mine' : '/szukam'} className="text-sm underline">Wróć do listy próśb</Link>}
      <h2 className="text-xl font-bold">{mine ? 'Moje prośby i otrzymane oferty' : 'Czego szukają inni?'}</h2>
      {requests.length === 0 && <p>{mine ? 'Nie masz jeszcze aktywnych próśb.' : 'Brak pasujących aktywnych próśb.'}</p>}
      {requests.map(request => {
        const offers = request.offers ?? [];
        const requestedRange = { start: request.startDate.toISOString().slice(0, 10), end: request.endDate.toISOString().slice(0, 10), method: "PERSONAL" as const };
        const conflicts = (bookings: typeof owned[number]["bookings"]) => bookings.some(booking => shippingRangesOverlap(requestedRange, {
          start: booking.startDate.toISOString().slice(0, 10), end: booking.endDate.toISOString().slice(0, 10), method: occupiedDeliveryMethod(booking),
        }));
        const listings = owned.flatMap(listing => {
          if (!isSzukamListing(listing,request) || !matchesSzukamCategory(request.category, listing.category) || !matchesRequestAttributes(request,listing) || conflicts(listing.bookings) || offers.some(offer => offer.listingId === listing.id)) return [];
          const cents = szukamRentCents(listing.pricePerDay, listing.minimumRentalDays, request.startDate, request.endDate);
          return cents === null ? [] : [{id: listing.id, title: listing.title, rent: money.format(cents / 100)}];
        });
        return <article id={`szukam-${request.id}`} key={request.id} className="surface-card space-y-3 p-4">
          <h3 className="text-xl font-semibold">{request.title}</h3>
          <p className="text-sm text-slate-500">Szukający: <Link href={`/users/${request.renter.id}`} className="font-medium text-violet-700 hover:underline">{request.renter.name || "Użytkownik"}</Link></p>
          <p className="text-sm font-medium text-violet-700">{request.category ? categoryLabel(request.category) : "Bez kategorii (starsza prośba)"}</p>
          <div className="flex flex-wrap gap-2">{requestAttributeLabels(request).map((label,index)=><span key={index} className="rounded-full border bg-slate-50 px-3 py-1 text-xs">{label}</span>)}</div>
          <p>{PERSONAL_PICKUP} · {localityLabel(request.city,request.district)}</p>
          <p>{date.format(request.startDate)} – {date.format(request.endDate)}</p>
          {userId && userId !== request.renterId && (isListingCategory(request.category) ?
            <OfferForm requestId={request.id} listings={listings} initialListingId={requestId===request.id?listingId:undefined} /> :
            <p className="text-sm">{request.category ? "Brak pasujących ogłoszeń do złożenia oferty." : "Ta prośba nie ma kategorii. Nowe oferty wymagają prośby z wybraną kategorią."}</p>)}
          {userId === request.renterId && offers.length === 0 && <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">Nie masz jeszcze ofert dla tej prośby.</p>}
          {offers.length > 0 && <h4 className="text-sm font-semibold text-violet-700">{userId === request.renterId ? 'Otrzymane oferty' : 'Twoje wysłane oferty'}</h4>}
          {offers.map(offer => {
            const currentCents = szukamRentCents(offer.listing.pricePerDay, offer.listing.minimumRentalDays, request.startDate, request.endDate);
            return <section key={offer.id} className="space-y-2 rounded-xl border border-violet-200 bg-violet-50/40 p-3">
              <h5 className="font-semibold">{offer.listing.title}</h5>
              <p className="text-sm text-slate-500">Właściciel: <Link href={`/users/${offer.listing.user.id}`} className="font-medium text-violet-700 hover:underline">{offer.listing.user.name || "Użytkownik"}</Link></p>
              <div className="flex flex-wrap gap-2">{requestAttributeLabels(request).map((label,index)=><span key={index} className="rounded-full border bg-slate-50 px-3 py-1 text-xs">{label}</span>)}</div>
          <p>{PERSONAL_PICKUP} · {localityLabel(request.city,request.district)} · {offer.pickupFrom}–{offer.pickupTo}</p>
              <p>Za cały okres: <strong>{money.format(offer.rentAmountCents / 100)}</strong></p>
              {offer.booking ? <Link href={`/bookings/${offer.booking.id}`}>Zobacz rezerwację</Link> : userId === request.renterId &&
                (isSzukamListing(offer.listing,request) && matchesExistingSzukamOfferCategory(request.category, offer.listing.category, offer.listing.garmentType) && matchesRequestAttributes(request,offer.listing) && currentCents === offer.rentAmountCents && !conflicts(offer.listing.bookings)
                  ? <Link className="ui-btn ui-btn-primary w-full sm:w-auto" href={`/listing/${offer.listingId}?szukam=${offer.id}`}>Zobacz ofertę i zarezerwuj</Link>
                  : <p>Oferta jest już niedostępna.</p>)}
            </section>;
          })}
        </article>;
      })}
    </div>
  );
}
