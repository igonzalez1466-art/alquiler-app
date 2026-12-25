"use client";
import { useState } from "react";
import { CATEGORIES } from "@/app/lib/listingCategories";
import { RADII, type nearbyFilters } from "@/app/lib/nearby";
import PolandLocationField from "@/app/components/PolandLocationField";
import type { PolandPlace } from "@/app/lib/polandLocation";

export default function NearbyFilters({ filters, today, base }: { filters: ReturnType<typeof nearbyFilters>; today: string; base?: PolandPlace | null }) {
  const [when, setWhen] = useState(filters.preset || (filters.from || filters.to ? "custom" : ""));
  return <form method="get" className="surface-card grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 sm:p-4">
    <div className="col-span-2 sm:col-span-1"><PolandLocationField nearby initialPostal={filters.postal} initial={filters.place} base={base} required label="Gdzie szukasz?"/></div>
    <label className="col-span-2 grid content-start gap-1 text-sm font-semibold sm:col-span-1">Czego szukasz?<input name="q" maxLength={120} className="ui-input" placeholder="np. wiertarka, narty" defaultValue={filters.q}/></label>
    <label className="grid content-start gap-1 text-sm font-semibold">Promień wyszukiwania<select name="radius" className="ui-input" defaultValue={filters.radius}>{RADII.map(radius => <option key={radius} value={radius}>{radius} km</option>)}</select></label>
    <label className="grid gap-1 text-sm font-semibold">Kategoria<select className="ui-input" name="category" defaultValue={filters.category}><option value="">Wszystkie</option>{CATEGORIES.map(category => <option key={category.value} value={category.value}>{category.label}</option>)}</select></label>
    <label className="grid gap-1 text-sm font-semibold">Termin<select className="ui-input" name="when" value={when} onChange={event=>setWhen(event.target.value)}><option value="">Dowolny termin</option><option value="custom">Wybierz daty</option><option value="today">Od dziś (3 dni)</option><option value="tomorrow">Od jutra (3 dni)</option><option value="weekend">Od soboty (3 dni)</option></select></label>
    <label className="grid gap-1 text-sm font-semibold">Sortuj<select className="ui-input" name="sort" defaultValue={filters.sort}><option value="near">Najbliżej</option><option value="price">Najniższa cena</option></select></label>
    {when === "custom" && <div className="col-span-2 grid grid-cols-2 gap-2"><label className="grid min-w-0 gap-1 text-sm font-semibold">Dzień odbioru<input type="date" name="from" min={today} defaultValue={filters.from} className="ui-input min-w-0"/></label><label className="grid min-w-0 gap-1 text-sm font-semibold">Dzień zwrotu<input type="date" name="to" min={today} defaultValue={filters.to} className="ui-input min-w-0"/></label></div>}
    <button className="ui-btn ui-btn-primary col-span-2 self-end sm:col-span-1">Szukaj w pobliżu</button>
  </form>;
}
