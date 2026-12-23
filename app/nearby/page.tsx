import Link from "next/link";
import { getSession } from "@/app/lib/auth";
import { profilePlace } from "@/app/lib/polandLocation";
import { prisma } from "@/app/lib/prisma";
import { warsawCalendarDate } from "@/app/lib/rentalCalendarDate";
import { blockingBookingDates } from "@/app/lib/approvalExpiry";
import { shippingOverlapWhere, PERSONAL_PICKUP_NOTICE } from "@/app/lib/bookingShippingBuffer";
import { hasPrivateListerDeclaration, privateListerDeclarationSelect } from "@/app/lib/privateListerDeclaration";
import { approximatePoint, distanceKm, nearbyFilters, nearbySzukamUrl } from "@/app/lib/nearby";
import { isSzukamEnabled } from "@/app/lib/szukamEnvironment";
import { categoryLabel } from "@/app/lib/listingCategories";
import NearbyFilters from "./NearbyFilters";
import MapClient from "@/app/listing/MapClient";

export default async function NearbyPage({ searchParams }: {searchParams: Promise<Record<string, string | undefined>>}) {
  const today = warsawCalendarDate(new Date());
  const session=await getSession();
  const user=session?.user?.id ? await prisma.user.findUnique({where:{id:session.user.id},select:{homeCity:true,homeLat:true,homeLng:true}}) : null;
  const base=profilePlace(user);
  const filters = nearbyFilters(await searchParams, today, base);
  const { center, radius, start, end, category, q } = filters;
  // Bounding rectangle reduces the database result set; the final calculation uses only rounded locations.
  const latitudeMargin = (radius + 2) / 110;
  const longitudeMargin = (radius + 2) / (110 * Math.cos(center.lat * Math.PI / 180));
  const rows = filters.invalidDates || !filters.place ? [] : await prisma.listing.findMany({
    where: {
      available: true, isDraft: false, moderationBlockedAt: null, user: { marketplaceSuspendedAt: null },
      metodoEnvio: { in: ["RECOGIDA_LOCAL", "BOTH", "OTRO"] },
      lat: { gte: center.lat - latitudeMargin, lte: center.lat + latitudeMargin },
      lng: { gte: center.lng - longitudeMargin, lte: center.lng + longitudeMargin },
      ...(category ? { category } : {}),
      ...(q ? { OR: [{ title: { contains: q, mode: "insensitive" } }, { description: { contains: q, mode: "insensitive" } }, { marca: { contains: q, mode: "insensitive" } }] } : {}),
      ...(start && end ? { minimumRentalDays: { lte: (end.getTime() - start.getTime()) / 86400000 + 1 },
        bookings: { none: { ...blockingBookingDates(), ...shippingOverlapWhere(start, end, "PERSONAL") } } } : {}),
    },
    select: { id: true, userId: true, title: true, pricePerDay: true, category: true, city: true, lat: true, lng: true, minimumRentalDays: true,
      ...privateListerDeclarationSelect, images: { select: { url: true, alt: true }, orderBy: { order: "asc" }, take: 1 } },
  });
  const results = rows.flatMap(row => {
    const point = approximatePoint(row.lat, row.lng);
    if (!point || !hasPrivateListerDeclaration(row)) return [];
    const distance = distanceKm(center, point);
    if (distance > radius) return [];
    return [{ id: row.id, title: row.title, category: row.category, city: row.city, pricePerDay: row.pricePerDay,
      minimumRentalDays: row.minimumRentalDays, ...point, distance, imageUrl: row.images[0]?.url ?? null, imageAlt: row.images[0]?.alt ?? row.title }];
  }).sort((a,b) => filters.sort === "price" ? a.pricePerDay - b.pricePerDay || a.distance - b.distance : a.distance - b.distance);
  return <div className="space-y-4 pb-8">
    <header><p className="text-xs font-semibold uppercase tracking-widest text-violet-700">Od sąsiadów, blisko domu</p><h1 className="mt-1 text-3xl font-bold tracking-tight">Wypożycz w pobliżu</h1><p className="mt-2 text-sm text-slate-600">Znajdź potrzebne rzeczy w swojej okolicy. Odbiór i zwrot osobisty.</p></header>
    <NearbyFilters filters={filters} today={today} base={base}/>
    {filters.invalidDates && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">Wybierz prawidłowy dzień odbioru i zwrotu.</p>}
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <section className="surface-card overflow-hidden p-3">
        <div className="mb-3 flex items-center justify-between"><h2 className="font-bold">W Twojej okolicy</h2><span className="text-xs text-slate-600">Promień {radius} km</span></div>
        {filters.place ? <MapClient markers={results} region={{ center, radius }}/> : <p className="p-6 text-sm text-slate-600">Wybierz miasto lub użyj swojej lokalizacji, aby wyświetlić mapę.</p>}
        <p className="mt-2 text-xs text-slate-500">Lokalizacje i odległości są przybliżone. Uzgodnij miejsce odbioru z właścicielem.</p>
      </section>
      <section className="space-y-3">
        <div className="flex items-center justify-between"><h2 className="text-lg font-bold">Oferty w pobliżu ({results.length})</h2><span className="text-xs text-emerald-700">Odbiór osobisty</span></div>
        {start && end && <p className="text-sm text-slate-600">Termin: {filters.from} – {filters.to}. {PERSONAL_PICKUP_NOTICE}</p>}
        <div className="grid grid-cols-2 gap-3">{results.map(item => <Link key={item.id} href={"/listing/" + item.id} className="surface-card overflow-hidden">
          {item.imageUrl && <div className="aspect-[4/3] bg-slate-100">{/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={item.imageUrl} alt={item.imageAlt} className="h-full w-full object-cover"/></div>}
          <div className="space-y-1 p-3"><span className="text-xs font-semibold text-violet-700">{categoryLabel(item.category)}</span><h3 className="font-semibold">{item.title}</h3><p className="text-xs text-slate-600">⌖ ok. {item.distance.toFixed(1).replace(".", ",")} km · {item.city}</p><p className="text-xs text-slate-600">Min. {item.minimumRentalDays} dni</p><p className="font-bold">{item.pricePerDay.toLocaleString("pl-PL")} zł <span className="text-xs font-normal">/ dzień</span></p></div>
        </Link>)}</div>
        {!results.length && <div className="surface-card p-5 text-sm text-slate-600">{filters.place ? "Brak pasujących ofert. Zwiększ promień lub zmień filtry." : "Wybierz miasto, aby znaleźć oferty."}</div>}
        {isSzukamEnabled() && <div className="rounded-2xl border border-violet-200 bg-violet-50 p-4"><h2 className="font-bold">Nie widzisz tego, czego potrzebujesz?</h2><p className="mt-1 text-sm text-slate-600">Dodaj prośbę w Szukam. Sąsiad może mieć właśnie to! Szukam działa w całej Polsce.</p><Link className="ui-btn ui-btn-primary mt-3 w-full" href={nearbySzukamUrl(filters)}>+ Dodaj prośbę w Szukam</Link></div>}
      </section>
    </div>
  </div>;
}
