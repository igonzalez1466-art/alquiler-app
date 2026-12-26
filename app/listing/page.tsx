import "../market.css";
// app/listing/page.tsx
import { CATEGORIES, isListingCategory, categoryLabel, HOME_TYPES, sportCatalogFilters } from "@/app/lib/listingCategories";
import { prisma } from "@/app/lib/prisma";
import Link from "next/link";
import ListingExplorer from "./ListingExplorer";
import ListingControls from "./ListingControls";
import type { Prisma, Gender, GarmentType, Color } from "@prisma/client";
import { getServerSession } from "next-auth";
import { authConfig } from "@/auth.config";
import { redirect } from "next/navigation";
import ListingFilters from "./ListingFilters";
import { blockingBookingDates } from "@/app/lib/approvalExpiry";
import { earliestRentalStart, shippingOverlapWhere } from "@/app/lib/bookingShippingBuffer";
import { parseRentalDate, warsawCalendarDate } from "@/app/lib/rentalCalendarDate";

import { isSportCode, isAccessoryCode } from "@/app/lib/listingAttributes";

/* ===================== LABELS ===================== */
const enumLabels: Record<string, string> = {
  WOMAN: "Kobieta",
  MAN: "Mężczyzna",
  UNISEX: "Uniseks",
  KIDS: "Dziecięcy",
  ABRIGO: "Płaszcz",
  CHAQUETA: "Kurtka",
  MARYNARKA: "Marynarka",
  ZAPATO: "Buty",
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
  OTRO: "Inne",
};

/* ===================== ALLOWED ENUM VALUES ===================== */
const ALLOWED_COLORS = new Set([
  "CZARNY",
  "BIALY",
  "SZARY",
  "BEZOWY",
  "BRAZOWY",
  "CZERWONY",
  "ROZOWY",
  "POMARANCZOWY",
  "ZOLTY",
  "ZIELONY",
  "NIEBIESKI",
  "GRANATOWY",
  "FIOLETOWY",
  "ZLOTY",
  "SREBRNY",
  "WIELOKOLOROWY",
]);

const ALLOWED_MATERIALS = new Set([
  "BAWELNA",
  "WELNA",
  "JEDWAB",
  "LEN",
  "POLIESTER",
  "AKRYL",
  "WISKOZA",
  "SKORA",
  "EKO_SKORA",
  "ZAMSZ",
  "DZINS",
  "LYCRA",
  "INNE",
]);

type Search = {
  tab?: "all" | "my";
  drafts?: string;
  status?: string;
  sort?: string;
  q?: string;
  category?: string;
  marketplaceCategory?: string;
  itemType?: string;
  model?: string;
  specifications?: string;
  dimensions?: string;
  accessoryType?: string;
  city?: string;
  marca?: string;
  gender?: "WOMAN" | "MAN" | "UNISEX" | "KIDS";
  sport?: string;
  pregnancy?: string;
  garmentType?: keyof typeof enumLabels;
  size?: string;
  color?: string;
  materials?: string;
  min?: string;
  max?: string;
  pickup?: string;
  from?: string;
  to?: string;
};

const parseNum = (v?: string) => {
  if (!v) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};

function toStringArray(v: unknown): string[] | null {
  if (!v) return null;

  if (Array.isArray(v)) {
    return v.filter((x) => typeof x === "string") as string[];
  }

  if (typeof v === "string") {
    // JSON string: '["BAWELNA","WELNA"]'
    try {
      const parsed = JSON.parse(v);
      if (Array.isArray(parsed)) {
        return parsed.filter((x) => typeof x === "string") as string[];
      }
    } catch {
      // normal string: "BAWELNA"
      return [v];
    }
  }

  return null;
}

export default async function ListingPage({
  searchParams,
}: {
  searchParams?: Promise<Search>;
}) {
  const session = await getServerSession(authConfig);

  const p = (await searchParams) ?? {};
  const tab = p.tab === "my" ? "my" : "all";
  const status = tab === "my" ? (p.drafts === "1" || p.status === "drafts" ? "drafts" : p.status === "published" ? "published" : "all") : "all";
  const sort = p.sort === "price_asc" || p.sort === "price_desc" ? p.sort : "newest";
  const userId: string | undefined = session?.user?.id;


  // Si el usuario pide "my", debe estar logueado
  if (tab === "my" && !userId) {
    redirect("/login?callbackUrl=/listing?tab=my");
  }

  /* ======================= FILTROS ======================= */
  const q = (p.q ?? "").trim();
  const city = (p.city ?? "").trim();
  const marca = (p.marca ?? "").trim();
  const gender = p.gender && ["WOMAN","MAN","UNISEX","KIDS"].includes(p.gender) ? p.gender : undefined;
  const sportRaw = (p.sport ?? "").trim();
  let sport = sportRaw === "ANY" || isSportCode(sportRaw) ? sportRaw : "";
  const size = (p.size ?? "").trim();

  const colorRaw = String(p.color ?? "").trim();
  const materialRaw = String(p.materials ?? "").trim();

  const color = ALLOWED_COLORS.has(colorRaw) ? colorRaw : undefined;
  const material = ALLOWED_MATERIALS.has(materialRaw) ? materialRaw : undefined;

  const category = (p.category ?? "").trim().toLowerCase();
  const categoryToGarmentType: Record<string, keyof typeof enumLabels> = {
    sukienki: "VESTIDO",
    garnitur: "TRAJE",
    akcesoria: "ACCESORIO",
  };

  const garmentRaw = p.garmentType ?? (category ? categoryToGarmentType[category] : undefined);
  const garmentType = garmentRaw && Object.keys(enumLabels).filter(key => !["WOMAN","MAN","UNISEX","KIDS"].includes(key)).includes(garmentRaw) ? garmentRaw as GarmentType : undefined;

  const accessoryType = garmentType === "ACCESORIO" && isAccessoryCode(p.accessoryType ?? "") ? p.accessoryType : undefined;
  const from = parseRentalDate(p.from ?? "");
  const to = parseRentalDate(p.to ?? "");
  const pickup = p.pickup === "1";
  const dateRangeValid = !!from && !!to && from <= to;
  const min = parseNum(p.min);
  const max = parseNum(p.max);

  /* ======================= WHERE ======================= */
  const where: Prisma.ListingWhereInput = {};
  const AND: Prisma.ListingWhereInput[] = [];
  const marketplaceCategory = isListingCategory(p.marketplaceCategory) ? p.marketplaceCategory : sport ? "SPORT" : "";
  const pregnancy = p.pregnancy === "1" && gender === "WOMAN" && (marketplaceCategory === "" || marketplaceCategory === "FASHION");
  const requestedType=(p.itemType??"").trim();
  const sportsFilters = sportCatalogFilters(requestedType, sport);
  const itemType = marketplaceCategory === 'SPORT' ? sportsFilters.itemType :
    marketplaceCategory === 'HOME' && HOME_TYPES.includes(requestedType) ? requestedType : '';
  const model=marketplaceCategory==='HOME'?(p.model??'').trim():'';
  const specifications=marketplaceCategory==='HOME'?(p.specifications??'').trim():'';
  const dimensions=marketplaceCategory==='SPORT'?(p.dimensions??'').trim():'';
  if (marketplaceCategory === 'SPORT') sport = sportsFilters.sport;
  else sport = '';
  if(marketplaceCategory) AND.push({category:marketplaceCategory});
  if(itemType) AND.push({itemType});
  if(model) AND.push({model:{contains:model,mode:"insensitive"}});
  if(specifications) AND.push({specifications:{contains:specifications,mode:"insensitive"}});
  if(dimensions) AND.push({dimensions:{contains:dimensions,mode:"insensitive"}});

  if (tab === "all") {
    where.available = true;
    where.isDraft = false;
    where.moderationBlockedAt = null;
    where.user = { marketplaceSuspendedAt: null };
  }

  if (tab === "my") {
    where.userId = userId;
    if (status === "drafts") where.isDraft = true;
    if (status === "published") where.isDraft = false;
    // where.available = true; // opcional
  }

  if (q) {
    AND.push({
      OR: [
        { title: { contains: q } },
        { description: { contains: q } },
        { marca: { contains: q } },
        { city: { contains: q } },
        { postalCode: { contains: q } },
        { otherGarmentType: { contains: q } },
        { otherAccessoryType: { contains: q } },
        { otherSport: { contains: q } },
      ],
    });
  }

  if (city) {
    AND.push({
      OR: [{ city: { contains: city } }, { postalCode: { contains: city } }],
    });
  }

  if (marca) AND.push({ marca: { contains: marca } });
  if (gender) AND.push({ gender: gender as Gender });
  if (sport === "ANY") AND.push({ sport: { not: null } });
  else if (sport) AND.push({ sport });
  if (pregnancy) AND.push({ pregnancy: true });
  if (garmentType) AND.push({ garmentType });
  if (accessoryType) AND.push({ accessoryType });
  if (size) AND.push({ size });
  if (color) AND.push({ color: color as Color });

  if (min !== undefined || max !== undefined) {
    AND.push({
      pricePerDay: { gte: min ?? 0, lte: max ?? 1_000_000 },
    });
  }

  if (material) {
    AND.push({
      materials: {
        string_contains: `"${material}"`,
      },
    });
  }

  if (pickup) AND.push({ metodoEnvio: { in: ["RECOGIDA_LOCAL", "BOTH", "OTRO"] } });
  if (dateRangeValid && from && to) {
    const today = warsawCalendarDate(new Date());
    const date = from.toISOString().slice(0, 10);
    const choices: Prisma.ListingWhereInput[] = [];
    if (date >= earliestRentalStart(today, "PERSONAL")) choices.push({
      metodoEnvio: { in: ["RECOGIDA_LOCAL", "BOTH", "OTRO"] },
      bookings: { none: { ...blockingBookingDates(), ...shippingOverlapWhere(from, to, "PERSONAL") } },
    });
    if (!pickup && date >= earliestRentalStart(today, "INPOST")) choices.push({
      metodoEnvio: { in: ["ENVIO_CORREOS", "MENSAJERIA", "BOTH", "OTRO"] },
      bookings: { none: { ...blockingBookingDates(), ...shippingOverlapWhere(from, to, "INPOST") } },
    });
    AND.push({ OR: choices });
    AND.push({ minimumRentalDays: { lte: (to.getTime() - from.getTime()) / 86400000 + 1 } });
  }
  if (AND.length) where.AND = AND;

  /* ======================= QUERY ======================= */
  const listingsRaw = await prisma.listing.findMany({
    where,
    orderBy: sort === "newest" ? [{ createdAt: "desc" }, { id: "desc" }] : [{ pricePerDay: sort === "price_asc" ? "asc" : "desc" }, { createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      category:true,itemType:true,dimensions:true,
      title: true,
      available: true,
      isDraft: true,
      moderationBlockedAt: true,
      pricePerDay: true,
      metodoEnvio: true,
      city: true,
      postalCode: true,
      lat: true,
      lng: true,
      marca: true,
      gender: true,
      sport: true,
      otherGarmentType: true,
      otherAccessoryType: true,
      otherSport: true,
      pregnancy: true,
      size: true,
      color: true,
      garmentType: true,
      accessoryType: true,
      materials: true,
      images: {
        select: { id: true, url: true, alt: true, order: true },
        orderBy: { order: "asc" },
      },
    },
  });

  // ✅ Normaliza materials a string[] | null para ListingResults
  const listings = listingsRaw.map((l) => ({
    ...l,
    materials: toStringArray(l.materials),
  }));

  const markers = listings
    .filter((l) => l.lat !== null && l.lng !== null)
    .map((l) => ({
      id: l.id,
      title: l.title,
      lat: l.lat as number,
      lng: l.lng as number,
      pricePerDay: l.pricePerDay,
      city: l.city ?? undefined,
      imageUrl: l.images[0]?.url ?? null,
      imageAlt: l.images[0]?.alt ?? l.title,
    }));

  const filterValues = {pickup: pickup ? "1" : "", from: dateRangeValid ? p.from! : "", to: dateRangeValid ? p.to! : "", marketplaceCategory,itemType,model,specifications,dimensions,tab, status: tab === "my" ? status : "", sort, q, city, marca, gender: gender ?? "", sport, pregnancy: pregnancy ? "1" : "", garmentType: garmentType ?? "", accessoryType: accessoryType ?? "", size, color: color ?? "", materials: material ?? "", min: min === undefined ? "" : String(min), max: max === undefined ? "" : String(max)};
  return <div className="catalog-page relative mx-auto space-y-3 pb-8 lg:space-y-5">
    <header className="catalog-heading flex flex-wrap items-center justify-between gap-2 lg:gap-4">
      <div><p className="hidden text-xs font-semibold uppercase tracking-widest text-violet-700">{tab === "my" ? "Twoja szafa" : "Odkryj coś dla siebie"}</p><h1 className="text-2xl font-bold tracking-tight lg:text-3xl">{tab === "my" ? "Moje ogłoszenia" : marketplaceCategory ? categoryLabel(marketplaceCategory) : "Ogłoszenia"}</h1><p className="mt-2 hidden text-sm text-slate-500 lg:block">{tab === "my" ? "Zarządzaj publikacjami i przygotuj nowe ogłoszenia." : "Wypożycz na wyjątkową okazję. Znajdź coś w swojej okolicy."}</p></div>
      <div className="hidden flex-wrap items-center gap-2 lg:flex"><Link href="/nearby" className="ui-btn bg-violet-50 text-violet-700">⌖ W pobliżu</Link><Link href="/listing?tab=my" aria-current={tab==='my'?'page':undefined} className="ui-btn bg-white px-2 text-xs lg:px-4 lg:text-sm">Moje ogłoszenia</Link><Link href="/listing/new" className="ui-btn ui-btn-primary hidden lg:inline-flex">+ Dodaj ogłoszenie</Link></div>
    </header>
    <nav className="catalog-tabs grid grid-cols-4 gap-1.5 lg:gap-3" aria-label="Kategorie ogłoszeń">
      {[{value:'',label:'Wszystkie'},...CATEGORIES].map(c => {
        const active=tab==='all' && marketplaceCategory===c.value;
        return <Link key={c.value} href={c.value?`/listing?marketplaceCategory=${c.value}`:'/listing'} aria-current={active?'page':undefined} className={'ui-btn min-w-0 px-1 text-[11px] lg:justify-start lg:gap-3 lg:px-4 lg:py-3 lg:text-sm '+(active?'ui-btn-primary':'bg-white')}><span className="lg:hidden">{({FASHION:"Moda",HOME:"Dom",SPORT:"Sport"} as Record<string,string>)[c.value] ?? c.label}</span><span aria-hidden="true" className={`hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg lg:flex ${active ? "bg-white/20" : "bg-violet-50 text-violet-700"}`}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
            {c.value === "" && <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>}
            {c.value === "FASHION" && <path d="M10 6a2 2 0 1 1 4 0c0 1-2 2-2 4l9 6v3H3v-3l9-6"/>}
            {c.value === "HOME" && <path d="m3 10 9-7 9 7v11H3zM9 21V13h6v8"/>}
            {c.value === "SPORT" && <><circle cx="12" cy="12" r="9"/><path d="M12 3v18M3 12h18M5.5 5.5l13 13M18.5 5.5l-13 13"/></>}
          </svg>
        </span><span className="hidden lg:inline">{c.label}</span></Link>;
      })}
    </nav>
    {tab === "my" && <nav className="flex gap-2 border-b border-slate-200" aria-label="Status ogłoszeń">{[["all","Wszystkie"],["published","Opublikowane"],["drafts","Szkice"]].map(([value,label])=><Link key={value} href={"/listing?tab=my&status="+value} aria-current={status === value ? "page" : undefined} className={"border-b-2 px-4 py-3 text-sm font-semibold " + (status === value ? "border-violet-600 text-violet-700" : "border-transparent text-slate-500")}>{label}</Link>)}</nav>}
    <div className="catalog-workspace space-y-3 lg:space-y-0">
    <ListingFilters key={JSON.stringify(filterValues)} {...filterValues} pregnancy={pregnancy} />
    <div className="catalog-results-area min-w-0 space-y-3">
    {(p.from || p.to) && !dateRangeValid && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">Wybierz prawidłowy dzień odbioru i zwrotu.</p>}
    {min !== undefined && max !== undefined && min > max && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">Cena minimalna nie może być wyższa od maksymalnej. Popraw zakres cen.</p>}
    <ListingControls filters={filterValues} sort={sort} section="chips" />
    <ListingExplorer listings={listings} markers={markers} showStatus={tab === "my"} sortControl={<ListingControls filters={filterValues} sort={sort} section="sort" />} />
    </div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm font-semibold text-violet-700 lg:hidden"><Link href="/nearby">⌖ W pobliżu</Link><Link href="/listing?tab=my">Moje ogłoszenia →</Link></div>
  </div>;
}

