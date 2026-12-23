import { prisma } from "@/app/lib/prisma";
import Link from "next/link";
import Image from "next/image";
import { notFound } from "next/navigation";
import { reportHref } from "@/app/lib/marketplaceReports";
import ProfileAvatar from "@/app/components/ProfileAvatar";
import { completedProfileRentals, publicProfileListings, publicProfileVerification } from "@/app/lib/publicProfile";
import { getServerSession } from "next-auth/next";
import { authConfig } from "@/auth.config";

const date = new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeZone: "Europe/Warsaw" });
const amount = new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN", maximumFractionDigits: 2 });

function RatingStars({ rating }: { rating: number }) {
  const value = Math.max(0, Math.min(5, rating));
  return <span aria-label={`${value.toLocaleString("pl-PL",{maximumFractionDigits:1})} na 5`} className="relative inline-block whitespace-nowrap leading-none tracking-[0.08em] text-slate-300">
    <span aria-hidden="true">★★★★★</span>
    <span aria-hidden="true" className="absolute inset-y-0 left-0 overflow-hidden whitespace-nowrap text-amber-500" style={{width: `${value / 5 * 100}%`}}>★★★★★</span>
  </span>;
}

function reviewCountLabel(count: number) {
  if (count === 1) return "1 ocena";
  const ending = count % 10, lastTwo = count % 100;
  return `${count} ${ending >= 2 && ending <= 4 && !(lastTwo >= 12 && lastTwo <= 14) ? "oceny" : "ocen"}`;
}

export default async function UserProfile({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getServerSession(authConfig);
  const isMe = session?.user?.id === id;
  const user = await prisma.user.findUnique({
    where: { id },
    select: { id: true, name: true, image: true, emailVerified: true, phone: true, phoneVerifiedAt: true, identityStatus: true, identityVerifiedAt: true, identityLivemode: true, marketplaceSuspendedAt: true },
  });
  if (!user) notFound();
  const verification = publicProfileVerification(user);
  const completed = completedProfileRentals(new Date());
  const [owner, renter, ownerRentals, renterRentals, listings, latest] = await Promise.all([
    prisma.review.aggregate({ where: { revieweeId: id, role: "OWNER" }, _avg: { rating: true }, _count: { rating: true } }),
    prisma.review.aggregate({ where: { revieweeId: id, role: "RENTER" }, _avg: { rating: true }, _count: { rating: true } }),
    prisma.booking.count({ where: { ...completed, ownerId: id } }),
    prisma.booking.count({ where: { ...completed, renterId: id } }),
    prisma.listing.findMany({ where: publicProfileListings(id), select: { id: true, title: true, city: true, pricePerDay: true, images: { orderBy: { order: "asc" }, take: 1, select: { url: true } } }, orderBy: { createdAt: "desc" } }),
    prisma.review.findMany({ where: { revieweeId: id }, select: { id: true, role: true, rating: true, comment: true, createdAt: true, reviewer: { select: { id: true, name: true, image: true, marketplaceSuspendedAt: true } } }, orderBy: { createdAt: "desc" }, take: 10 }),
  ]);
  const sections = [{ label: "Jako właściciel", aggregate: owner, rentals: ownerRentals }, { label: "Jako najemca", aggregate: renter, rentals: renterRentals }];
  const checks = [["Tożsamość", verification.identity], ["Numer telefonu", verification.phone], ["E-mail", verification.email]] as const;
  const name = user.name?.trim() || "Użytkownik";
  const cities = [...new Set(listings.map(listing => listing.city?.trim()).filter(Boolean))];
  return <div className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:py-10">
    <Link href={isMe ? "/account" : "/listing"} className="text-sm font-semibold text-violet-700 hover:underline">← {isMe ? "Moje konto" : "Ogłoszenia"}</Link>
    <section className="surface-card grid items-start gap-6 p-5 sm:p-8 lg:grid-cols-[1.2fr_1fr]">
      <div className="flex items-center gap-4">
        <ProfileAvatar name={name} image={user.marketplaceSuspendedAt ? null : user.image} className="h-20 w-20 text-2xl sm:h-32 sm:w-32 sm:text-4xl" />
        <div className="min-w-0 space-y-2">
          <h1 className="break-words text-2xl font-bold tracking-tight sm:text-4xl">{name}</h1>
          {user.marketplaceSuspendedAt ? <span className="text-sm font-semibold text-amber-800">Konto z ograniczeniami</span> : verification.verified ? <span className="inline-flex rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">✓ Profil zweryfikowany</span> : <span className="text-sm text-slate-500">Profil użytkownika</span>}
          {cities.length > 0 && <p className="text-sm text-slate-500">Ogłoszenia: {cities.join(", ")}</p>}
          {isMe && <Link href="/account#zdjecie-profilowe" className="block text-sm font-medium text-violet-700 underline">Zarządzaj zdjęciem profilowym</Link>}
        </div>
      </div>
      <section className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
        <h2 className="mb-3 text-lg font-bold">Weryfikacje</h2>
        <ul className="space-y-2">{checks.map(([label,verified])=><li key={label} className="flex items-center gap-2 text-sm"><span aria-hidden="true" className={verified ? "text-emerald-700" : "text-slate-500"}>{verified ? "✓" : "○"}</span><span>{label}: {verified ? "zweryfikowano" : "brak weryfikacji"}</span></li>)}</ul>
      </section>
    </section>
    <section aria-label="Reputacja" className="grid grid-cols-2 gap-3">
      {sections.map(({label,aggregate,rentals})=><article key={label} className="surface-card p-4 sm:p-6">
        <h2 className="text-sm font-semibold sm:text-lg">{label}</h2>
        <p className="mt-2 text-xl font-bold sm:text-3xl">{aggregate._count.rating ? <>{aggregate._avg.rating?.toLocaleString("pl-PL",{minimumFractionDigits:1,maximumFractionDigits:1})}/5</> : "Brak ocen"}</p>
        {aggregate._avg.rating !== null && <div className="mt-2 text-lg"><RatingStars rating={aggregate._avg.rating} /></div>}
        <p className="mt-1 text-xs text-slate-500">{reviewCountLabel(aggregate._count.rating)}</p>
        <p className="mt-2 text-sm font-medium text-slate-700">Zakończone wynajmy: {rentals}</p>
      </article>)}
    </section>
    <section className="space-y-3">
      <h2 className="text-xl font-bold">Aktywne ogłoszenia</h2>
      {listings.length === 0 ? <p className="surface-card p-4 text-sm text-slate-500">Brak aktywnych ogłoszeń.</p> : <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {listings.map(listing=><Link className="surface-card overflow-hidden hover:border-violet-300" key={listing.id} href={`/listing/${listing.id}`}>
          <div className="relative aspect-[4/3] bg-slate-100">{listing.images[0] && <Image src={listing.images[0].url} alt="" fill sizes="(max-width: 640px) 50vw, 33vw" className="object-cover"/>}</div>
          <div className="space-y-1 p-3"><h3 className="break-words font-semibold leading-snug">{listing.title}</h3>{listing.city && <p className="text-xs text-slate-500">{listing.city}</p>}<p className="text-sm font-bold text-violet-700">{amount.format(listing.pricePerDay)} / dzień</p></div>
        </Link>)}
      </div>}
    </section>
    <section className="space-y-3">
      <h2 className="text-xl font-bold">Opinie użytkowników</h2>
      {latest.length === 0 ? <p className="surface-card p-4 text-sm text-slate-500">Brak opinii.</p> : latest.map(review=><article key={review.id} className="surface-card flex items-start gap-3 p-4">
        <ProfileAvatar name={review.reviewer.name} image={review.reviewer.marketplaceSuspendedAt ? null : review.reviewer.image} className="h-10 w-10 text-sm" />
        <div className="min-w-0 flex-1"><Link href={`/users/${review.reviewer.id}`} className="font-semibold text-violet-700 hover:underline">{review.reviewer.name || "Użytkownik"}</Link><p className="mt-1 text-xs text-slate-500">{review.role === "OWNER" ? "Jako właściciel" : "Jako najemca"} · {date.format(review.createdAt)}</p><RatingStars rating={review.rating} />{review.comment && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-700">{review.comment}</p>}</div>
      </article>)}
    </section>
    {!isMe && <div className="text-center"><Link href={reportHref("USER", user.id)} className="text-sm font-medium text-slate-600 underline">Zgłoś użytkownika</Link></div>}
  </div>;
}
