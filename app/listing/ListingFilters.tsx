"use client";

import { CATEGORIES, HOME_TYPES, sportItemTypes, isEquipmentSportCompatible } from "@/app/lib/listingCategories";
import GarmentTypeFields from "@/app/components/GarmentTypeFields";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { SPORT_OPTIONS } from "@/app/lib/listingAttributes";

type Props = {
  marketplaceCategory:string; itemType:string; model:string; specifications:string; dimensions:string;
  pickup: string; from: string; to: string;
  tab: string;
  status: string;
  sort: string;
  min: string;
  max: string;
  q: string;
  city: string;
  marca: string;
  gender?: string;
  sport: string;
  pregnancy: boolean;
  garmentType?: string;
  accessoryType?: string;
  size: string;
  color: string;
  materials: string;
};

/* ===== LISTAS FIJAS ===== */

const COLORS = [
  { value: "CZARNY", label: "czarny" },
  { value: "BIALY", label: "biały" },
  { value: "SZARY", label: "szary" },
  { value: "BEZOWY", label: "beżowy" },
  { value: "BRAZOWY", label: "brązowy" },
  { value: "CZERWONY", label: "czerwony" },
  { value: "ROZOWY", label: "różowy" },
  { value: "ZIELONY", label: "zielony" },
  { value: "NIEBIESKI", label: "niebieski" },
  { value: "GRANATOWY", label: "granatowy" },
  { value: "WIELOKOLOROWY", label: "wielokolorowy" },
];

const SIZES = [
  "XS",
  "S",
  "M",
  "L",
  "XL",
  "XXL",
  "15",
  "16",
  "17",
  "18",
  "19",
  "20",
  "21",
  "22",
  "23",
  "24",
  "25",
  "26",
  "27",
  "28",
  "29",
  "30",
  "31",
  "32",
  "33",
  "34",
  "36",
  "38",
  "40",
  "42",
  "44",
  "46",
  "48",
  "50",
];

const MATERIALS = [
  { value: "BAWELNA", label: "bawełna" },
  { value: "WELNA", label: "wełna" },
  { value: "JEDWAB", label: "jedwab" },
  { value: "LEN", label: "len" },
  { value: "POLIESTER", label: "poliester" },
  { value: "AKRYL", label: "akryl" },
  { value: "WISKOZA", label: "wiskoza" },
  { value: "SKORA", label: "skóra" },
  { value: "INNE", label: "inne" },
];

export default function ListingFilters({
  marketplaceCategory,itemType,model,specifications,dimensions,tab, status, sort, min, max,
  pickup, from, to,
  q,
  city,
  marca,
  gender,
  sport,
  pregnancy,
  garmentType,
  accessoryType,
  size,
  color,
  materials,
}: Props) {
  const [town,setTown] = useState(city);
  function cityField(visibility: string) {
    return (
      <label className={visibility+" text-sm"}>
        <span className="mb-1 block text-xs text-gray-600">Miasto / kod pocztowy</span>
        <input
          value={town}
          onChange={event => setTown(event.target.value)}
          placeholder="np. Wrocław"
          className="w-full rounded-lg border px-3 py-2 text-sm"
        />
      </label>
    );
  }
  const [mobileFilters, setMobileFilters] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!mobileFilters) return;
    const media = window.matchMedia("(min-width: 1024px)");
    const previous = document.body.style.overflow;
    if (!media.matches) {
      document.body.style.overflow = "hidden";
      closeButton.current?.focus();
    }
    const closeOnResize = () => { if (media.matches) setMobileFilters(false); };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setMobileFilters(false); filterButton.current?.focus(); }
    };
    media.addEventListener("change", closeOnResize);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previous;
      media.removeEventListener("change", closeOnResize);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [mobileFilters]);
  const [category,setCategory]=useState(marketplaceCategory);
  const [selectedType,setSelectedType]=useState(itemType);
  const [selectedSport,setSelectedSport]=useState(sport);
  const [open, setOpen] = useState(Boolean(marca || gender || sport || pregnancy || color || materials));
  const [selectedGender, setSelectedGender] = useState(gender ?? "");
  const [pregnancyOnly, setPregnancyOnly] = useState(pregnancy && gender === "WOMAN");

  return (
    <div className="catalog-filter-wrapper">
      <form action="/listing" method="GET" className="catalog-filter-form space-y-3">
        <input type="hidden" name="tab" value={tab} />
        <input type="hidden" name="status" value={status} />
        <input type="hidden" name="sort" value={sort} />
        <input type="hidden" name="city" value={town} />
        <div className="catalog-search-row grid grid-cols-2 gap-2 lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)_auto] lg:items-end lg:gap-3 lg:rounded-2xl lg:border lg:border-slate-200 lg:bg-white lg:p-3">
          <label className="min-w-0 text-sm lg:col-span-1">
            <span className="sr-only lg:not-sr-only lg:block lg:text-xs lg:text-gray-600 lg:mb-1">Szukaj</span>
            <input
              name="q"
              defaultValue={q}
              placeholder="Czego szukasz?"
              className="w-full border rounded-lg px-3 py-2 text-sm"
            />
          </label>

          {cityField("hidden lg:block")}
          <button type="submit" className="catalog-submit ui-btn ui-btn-primary" aria-label="Szukaj">
            <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" strokeWidth="2" fill="none"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
            <span className="hidden lg:inline">Szukaj</span>
          </button>
          <button ref={filterButton} type="button" aria-expanded={mobileFilters} aria-controls="catalog-filter-panel" onClick={()=>setMobileFilters(!mobileFilters)} className="catalog-trigger ui-btn lg:hidden"><svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M2 7h6m4 0h10M2 17h11m4 0h5"/><circle cx="10" cy="7" r="2"/><circle cx="15" cy="17" r="2"/></svg>{mobileFilters ? "Ukryj filtry" : "Filtry"}</button>
        </div>

        {mobileFilters && <button type="button" aria-label="Zamknij filtry" tabIndex={-1} onClick={()=>{setMobileFilters(false);filterButton.current?.focus();}} className="fixed inset-0 z-[60] bg-slate-900/40 lg:hidden" />}
        <div id="catalog-filter-panel" className={`catalog-filter-panel space-y-3 rounded-2xl border border-slate-200 bg-white p-3 lg:block lg:p-4 ${mobileFilters ? "block" : "hidden"}`}>
        <div className="flex items-center justify-between lg:hidden"><h2 className="text-xl font-bold">Filtry</h2><button ref={closeButton} type="button" onClick={()=>{setMobileFilters(false);filterButton.current?.focus();}} className="ui-btn px-3" aria-label="Zamknij panel filtrów">×</button></div>
        <div className="hidden items-center justify-between lg:flex"><h2 className="text-lg font-bold">Filtry</h2><Link href={tab === "my" ? `/listing?tab=my&status=${status}` : "/listing"} className="text-xs font-semibold text-violet-700">Wyczyść</Link></div>
        {cityField("block lg:hidden")}
        <label className="block text-sm">Kategoria<select name="marketplaceCategory" value={category} onChange={e=>{setCategory(e.target.value);setSelectedType('');setSelectedSport('');if (e.target.value === 'HOME' || e.target.value === 'SPORT') setPregnancyOnly(false);}} className="w-full border rounded-lg px-3 py-2"><option value="">Wszystkie</option>{CATEGORIES.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
        {(category === "HOME" || category === "SPORT") && <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">
          {category === "SPORT" && <label className="min-w-0">Dyscyplina sportu
            <select name="sport" value={selectedSport} onChange={event => {
              const next = event.target.value;
              setSelectedSport(next);
              if (!isEquipmentSportCompatible(selectedType, next)) setSelectedType('');
            }} className="w-full border rounded-lg px-3 py-2">
              <option value="">Wszystkie dyscypliny</option>
              {SPORT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>}
          <label className="min-w-0">Rodzaj przedmiotu
            <select key={category} name="itemType" value={selectedType} disabled={category === "SPORT" && !selectedSport}
              onChange={event => setSelectedType(event.target.value)} className="w-full border rounded-lg px-3 py-2 disabled:bg-slate-100">
              <option value="">{category === "SPORT" && !selectedSport ? "Najpierw wybierz dyscyplinę" : "Wszystkie"}</option>
              {(category === "HOME" ? HOME_TYPES : selectedSport ? sportItemTypes(selectedSport) : selectedType ? [selectedType] : []).map(type => <option key={type}>{type}</option>)}
            </select>
            {category === "SPORT" && !selectedSport && selectedType && <input type="hidden" name="itemType" value={selectedType} />}
          </label>
          {category === "HOME" ? <>
            <label>Model<input name="model" defaultValue={model} className="w-full border rounded-lg px-3 py-2" /></label>
            <label>Parametry techniczne<input name="specifications" defaultValue={specifications} className="w-full border rounded-lg px-3 py-2" /></label>
          </> : <label className="min-w-0">Rozmiar / wymiary<input name="dimensions" defaultValue={dimensions} className="w-full border rounded-lg px-3 py-2" /></label>}
          {category === "SPORT" && <>
            <label>Płeć<select name="gender" defaultValue={gender} className="w-full border rounded-lg px-3 py-2"><option value="">Wszyscy</option><option value="WOMAN">Kobieta</option><option value="MAN">Mężczyzna</option><option value="UNISEX">Unisex</option><option value="KIDS">Dziecko</option></select></label>
            <label>Rozmiar odzieży / obuwia<select name="size" defaultValue={size} className="w-full border rounded-lg px-3 py-2"><option value="">Wszystkie</option>{SIZES.map(value=><option key={value}>{value}</option>)}</select></label>
          </>}
          <label>Marka<input name="marca" defaultValue={marca} className="w-full border rounded-lg px-3 py-2" /></label>
        </div>}
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
          <label className="min-w-0 text-sm">Dzień odbioru<input type="date" name="from" defaultValue={from} className="block w-full border px-2 py-2" /></label>
          <label className="min-w-0 text-sm">Dzień zwrotu<input type="date" name="to" defaultValue={to} className="block w-full border px-2 py-2" /></label>
        </div>
        <label className="flex items-center gap-2 rounded-xl bg-violet-50 p-3 text-sm"><input type="checkbox" name="pickup" value="1" defaultChecked={pickup === "1"} className="h-4 w-4" /> Tylko odbiór osobisty</label>
        {/* Filtros principales */}
        <div className="grid grid-cols-1 gap-3">
          {/* Garment */}
          {(category===""||category==="FASHION")&&<><GarmentTypeFields key={`${garmentType ?? ""}:${accessoryType ?? ""}`} garmentType={garmentType} accessoryType={accessoryType} className="lg:col-span-1" />

          {/* Size */}
          <label className="text-sm">
            <span className="block text-xs text-gray-600 mb-1">Rozmiar</span>
            <select
              name="size"
              defaultValue={size}
              className="w-full border rounded-lg px-3 py-2 text-sm"
            >
              <option value="">Wszystkie</option>
              {SIZES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>

          </>}<fieldset className="text-sm"><legend className="mb-1 text-xs text-slate-600">Cena za dzień (zł)</legend><div className="flex gap-2"><input aria-label="Cena minimalna" name="min" type="number" min="0" step="any" defaultValue={min} placeholder="Od" className="min-w-0 w-full rounded-lg border px-3 py-2" /><input aria-label="Cena maksymalna" name="max" type="number" min="0" step="any" defaultValue={max} placeholder="Do" className="min-w-0 w-full rounded-lg border px-3 py-2" /></div></fieldset>
        </div>
        {(category===""||category==="FASHION")&&<><button type="button" aria-expanded={open} aria-controls="listing-extra-filters" onClick={()=>setOpen(!open)} className="text-sm font-semibold text-violet-700">{open ? "− Mniej filtrów" : "+ Więcej filtrów"}</button>
        <div id="listing-extra-filters" hidden={!open} className="space-y-4 border-t border-slate-100 pt-4">
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-1">          <label className="text-sm">
            <span className="block text-xs text-gray-600 mb-1">Marka</span>
            <input
              name="marca"
              defaultValue={marca}
              placeholder="np. Zara, H&M..."
              className="w-full border rounded-lg px-3 py-2 text-sm"
            />
          </label>          {/* Gender */}
          <label className="text-sm">
            <span className="block text-xs text-gray-600 mb-1">Dla kogo</span>
            <select
              name="gender"
              value={selectedGender}
              onChange={(event) => {
                setSelectedGender(event.target.value);
                if (event.target.value !== "WOMAN") setPregnancyOnly(false);
              }}
              className="w-full border rounded-lg px-3 py-2 text-sm"
            >
              <option value="">Wszyscy</option>
              <option value="WOMAN">Kobieta</option>
              <option value="MAN">Mężczyzna</option>
              <option value="UNISEX">Uniseks</option>
              <option value="KIDS">Dziecięce</option>
            </select>
          </label>

          {/* Color */}
          <label className="text-sm">
            <span className="block text-xs text-gray-600 mb-1">Kolor</span>
            <select
              name="color"
              defaultValue={color}
              className="w-full border rounded-lg px-3 py-2 text-sm"
            >
              <option value="">Wszystkie</option>
              {COLORS.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
</div>
        {/* Material */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-1">
          <label className="text-sm">
            <span className="block text-xs text-gray-600 mb-1">Materiał</span>
            <select
              name="materials"
              defaultValue={materials}
              className="w-full border rounded-lg px-3 py-2 text-sm"
            >
              <option value="">Wszystkie</option>
              {MATERIALS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {selectedGender === "WOMAN" && <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" name="pregnancy" value="1" checked={pregnancyOnly} onChange={event => setPregnancyOnly(event.target.checked)} className="h-4 w-4" />
          Odzież ciążowa
        </label>}

        </div>
        </>}{/* Botones */}
        <div className="w-full flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="submit"
            className="ui-btn ui-btn-primary lg:w-full"
          >
            Zastosuj filtry
          </button>

          <Link
            href={tab === "my" ? `/listing?tab=my&status=${status}` : "/listing"}
            className="px-4 py-2 rounded-lg border text-sm font-medium whitespace-nowrap lg:hidden"
          >
            Wyczyść filtry
          </Link>
        </div>
        </div>
      </form>
    </div>
  );
}
