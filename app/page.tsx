import Image from "next/image";
import Link from "next/link";
import { getSession } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { approximatePoint, distanceKm, profilePlace, readPolandPlace, type PolandPlace } from "@/app/lib/polandLocation";
import { hasPrivateListerDeclaration, privateListerDeclarationSelect } from "@/app/lib/privateListerDeclaration";
import { isSzukamEnabled } from "@/app/lib/szukamEnvironment";
import { SKI_CATALOG_LABEL, SKI_CATALOG_URL } from "./lib/skiCatalog";
import FavoriteButton from "./components/FavoriteButton";
import HomeLocation from "./components/HomeLocation";
import "./market.css";

const categories = [
  {name:"Moda", category:"FASHION", img:"/cat-dress.jpg"},
  {name:"Dom", category:"HOME", img:"/cat-home.jpg"},
  {name:"Sport", category:"SPORT", img:"/ski-season.webp"},
];

async function homeOffers(requested: PolandPlace | null) {
  const session = await getSession();
  const user = !requested && session?.user?.id ? await prisma.user.findUnique({
    where:{id:session.user.id}, select:{homeCity:true,homeLat:true,homeLng:true}
  }) : null;
  const place = requested ?? profilePlace(user);
  const rows = await prisma.listing.findMany({
    where: {
      available:true, isDraft:false, moderationBlockedAt:null, user:{marketplaceSuspendedAt:null},
      privateListerDeclaredAt:{not:null},
      ...(place ? {
        metodoEnvio:{in:["RECOGIDA_LOCAL","BOTH","OTRO"]},
        lat:{gte:place.lat-0.07,lte:place.lat+0.07},
        lng:{gte:place.lng-0.12,lte:place.lng+0.12},
      } : {}),
    },
    select:{id:true,title:true,city:true,pricePerDay:true,userId:true,lat:true,lng:true,
      ...privateListerDeclarationSelect,images:{select:{url:true,alt:true},orderBy:{order:"asc"},take:1}},
    orderBy:[{createdAt:"desc"},{id:"desc"}],
    take:48,
  });
  const offers = rows.filter(hasPrivateListerDeclaration).flatMap(row=>{
    const point = approximatePoint(row.lat,row.lng);
    if(place && !point) return [];
    const distance = place && point ? distanceKm(place,point) : null;
    if(distance!==null && distance>5)return [];
    return [{id:row.id,title:row.title,city:row.city,price:row.pricePerDay,photo:row.images[0],distance}];
  }).sort((a,b)=>(a.distance??0)-(b.distance??0)).slice(0,4);
  return {place,offers};
}

export default async function Home({searchParams}: {searchParams: Promise<Record<string,string|undefined>>}) {
  const params = await searchParams;
  const {place,offers}=await homeOffers(readPolandPlace(params.city,params.lat,params.lng));
  const mapUrl = place ? {pathname:"/nearby",query:{city:place.city,lat:place.lat,lng:place.lng,radius:5}} : "/nearby";
  return <div className="market-home">
    <h1 className="sr-only">Wypożyczaj od sąsiadów. Zarabiaj na tym, co masz.</h1>
    <div className="market-search">
      <form action="/listing" role="search" className="flex min-w-0 flex-1 items-center">
      <button type="submit" aria-label="Szukaj"><svg width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="2"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg></button>
      <input type="search" name="q" aria-label="Czego szukasz?" placeholder="Czego szukasz?"/>
        {place && <input type="hidden" name="city" value={place.city}/>}
      </form>
      <HomeLocation key={place?.city} place={place}/>
    </div>
    <section aria-labelledby="home-categories">
      <div className="market-line"><h2 id="home-categories">Kategorie</h2><Link href="/listing">Wszystkie →</Link></div>
      <div className="market-categories">{categories.map(cat=><Link key={cat.category} href={"/listing?marketplaceCategory="+cat.category}>
        <Image src={cat.img} alt="" fill sizes="(max-width:640px) 30vw, 350px" className="object-cover"/>
        <b>{cat.name}</b></Link>)}</div>
    </section>
    <section aria-labelledby="home-offers">
      <div className="market-line"><h2 id="home-offers">{place?"W pobliżu Ciebie":"Ostatnio dodane"}</h2>
        <Link className="market-map" href={mapUrl}><svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.8"><path d="M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3ZM9 2v17m6-14v17"/></svg>{place?"Mapa · 5 km":"Wybierz miasto"}</Link>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-5 md:grid-cols-4">{offers.map(item=><article key={item.id} className="relative min-w-0">
        <Link href={"/listing/"+item.id}>
          <div className="relative aspect-square overflow-hidden rounded-2xl bg-slate-100">{item.photo ?
            <Image src={item.photo.url} alt={item.photo.alt??item.title} fill sizes="(max-width:768px) 45vw, 270px" className="object-cover"/> :
            <span className="grid h-full place-items-center text-xs">Brak zdjęcia</span>}</div>
          <h3 className="mt-2 line-clamp-2 text-sm font-bold leading-tight">{item.title}</h3>
          <p className="mt-1 text-lg font-bold leading-tight">{item.price.toLocaleString("pl-PL")} zł <span className="text-xs font-normal text-slate-600">/ dzień</span></p>
          <p className="mt-1 text-xs text-slate-600">{item.city}{item.distance!==null && " · ok. "+item.distance.toFixed(1).replace(".",",")+" km"}</p>
        </Link>
        <FavoriteButton id={item.id} title={item.title}/>
      </article>)}</div>
      {!offers.length && <p className="text-sm text-slate-600">{place?"Brak ofert w promieniu 5 km. Zmień lokalizację lub zwiększ promień na mapie.":"Nie ma jeszcze ogłoszeń."}</p>}
      <Link href={place ? {pathname:"/listing",query:{city:place.city}} : "/listing"} className="mx-auto mt-5 block w-fit text-sm font-semibold text-violet-700">Zobacz wszystkie ogłoszenia →</Link>
    </section>
    {isSzukamEnabled() && <section className="market-request">
      <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M5 18 2 21l.9-6A9.5 8.5 0 1 1 5 18ZM8 12h.2M12 12h.2M16 12h.2"/></svg>
      <div><h2><Link href="/szukam">Szukam do wypożyczenia</Link></h2>
      <p>Nie widzisz tego, czego potrzebujesz?</p>
      <Link href="/szukam?new=1#szukam-new" className="font-bold text-violet-700">Dodaj prośbę →</Link></div>
    </section>}
    <section className="market-ski">
      <Image src="/ski-season.webp" alt="" fill sizes="(max-width: 640px) 100vw, 1100px" className="object-cover"/>
      <div><p>{SKI_CATALOG_LABEL}</p><h2>Weekend<br/>na stoku</h2><Link href={SKI_CATALOG_URL}>Zobacz sprzęt →</Link></div>
    </section>
    <div className="flex flex-wrap justify-between gap-3 text-sm font-semibold text-violet-700"><Link href="/jak-to-dziala">Jak to działa?</Link><Link href="/listing/new">Wystaw przedmiot →</Link></div>
  </div>;
}
