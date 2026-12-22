"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { sportLabel, accessoryLabel } from "@/app/lib/listingAttributes";

const labels: Record<string, string> = {pickup:"Odbiór osobisty",from:"Dzień odbioru",to:"Dzień zwrotu",marketplaceCategory:"Kategoria",itemType:"Rodzaj przedmiotu",model:"Model",specifications:"Parametry techniczne",dimensions:"Wymiary",q:"Szukaj",city:"Miasto",marca:"Marka",gender:"Dla kogo",garmentType:"Artykuł",accessoryType:"Akcesoria",size:"Rozmiar",color:"Kolor",materials:"Materiał",sport:"Sport",pregnancy:"Odzież ciążowa",min:"Cena od",max:"Cena do"};
const values: Record<string, string> = {FASHION:"Moda i dodatki",HOME:"Dom i ogród",SPORT:"Sport i rekreacja",WOMAN:"Kobieta",MAN:"Mężczyzna",UNISEX:"Uniseks",KIDS:"Dziecięce",ABRIGO:"Płaszcz",CHAQUETA:"Kurtka",MARYNARKA:"Marynarka",CAMISA:"Koszula",BLUSA:"Bluzka",VESTIDO:"Sukienka",PANTALON:"Spodnie",FALDA:"Spódnica",TRAJE:"Garnitur",SUDADERA:"Bluza",JERSEY:"Sweter",MONO:"Kombinezon",ACCESORIO:"Akcesoria",ZAPATO:"Buty",OTRO:"Inne",ANY:"Wszystkie sporty"};
export default function ListingControls({ filters, sort, section = "all" }: {filters: Record<string,string>;sort:string;section?:"all"|"chips"|"sort"}) {
  const router = useRouter();
  const url = (change:Record<string,string>) => {
    const next = {...filters,...change};
    if (change.garmentType === "") next.accessoryType = "";
    if (change.gender === "") next.pregnancy = "";
    if (change.from === "" || change.to === "") { next.from = ""; next.to = ""; }
    const query = new URLSearchParams(Object.entries(next).filter(([,v])=>v));
    return `/listing?${query.toString()}`;
  };
  return <div className="flex flex-wrap items-center justify-between gap-2 lg:gap-4">
    {section !== "sort" && <div className="flex flex-wrap gap-2 empty:hidden" aria-label="Wybrane filtry">
      {Object.entries(filters).filter(([key,value]) => labels[key] && value).map(([key,value]) => <Link key={key} href={url({[key]:""})} aria-label={`Usuń filtr: ${labels[key]}`} className="rounded-full border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs text-violet-800">{labels[key]}{key === "pregnancy" || key === "pickup" ? "" : `: ${values[value] || (key === "sport" ? sportLabel(value) : key === "accessoryType" ? accessoryLabel(value) : null) || (key === "q" || key === "city" || key === "marca" || key === "size" ? value : value.toLowerCase().replaceAll("_"," "))}${key === "min" || key === "max" ? " zł" : ""}`} <span aria-hidden="true">×</span></Link>)}
    </div>}
    {section !== "chips" && <label className="flex items-center gap-2 text-sm text-slate-600"><span className="sr-only lg:not-sr-only">Sortuj</span>
      <select value={sort} onChange={event=>router.push(url({sort:event.target.value}))} className="max-w-[155px] rounded-xl border border-slate-200 bg-white px-2 py-2 text-sm text-slate-900 lg:max-w-none">
        <option value="newest">Najnowsze</option><option value="price_asc">Cena: rosnąco</option><option value="price_desc">Cena: malejąco</option>
      </select>
    </label>}
  </div>;
}
