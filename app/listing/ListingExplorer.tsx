"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useFavorites } from "@/app/components/FavoriteButton";
import MapClient from "./MapClient";
import ListingResults, { type Listing } from "./ListingResults";

export default function ListingExplorer({ listings, markers, showStatus, sortControl }: { listings: Listing[]; markers: unknown[]; showStatus: boolean; sortControl?: ReactNode }) {
  const [desktop, setDesktop] = useState(false);
  const [desktopMap, setDesktopMap] = useState(false);
  const [mobileMap, setMobileMap] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const update = () => setDesktop(media.matches);
    update(); media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const favorites = useFavorites();
  const [savedOnly,setSavedOnly] = useState(false);
  const visible = savedOnly ? listings.filter(item=>favorites.has(item.id)) : listings;
  const pins = savedOnly ? markers.filter(marker=>marker && typeof marker==="object" && "id" in marker && typeof marker.id==="string" && favorites.has(marker.id)) : markers;
  const mapVisible = desktop ? desktopMap : mobileMap;
  return <div className="space-y-3">
    <div className="catalog-toolbar flex flex-wrap items-center justify-between gap-2">
      <p className="order-last w-full text-sm text-slate-600 lg:order-first lg:w-auto"><strong className="text-slate-900">{visible.length}</strong> {visible.length === 1 ? "ogłoszenie" : visible.length % 10 >= 2 && visible.length % 10 <= 4 && (visible.length % 100 < 12 || visible.length % 100 > 14) ? "ogłoszenia" : "ogłoszeń"}</p>
      {!showStatus && <button type="button" aria-pressed={savedOnly} onClick={()=>setSavedOnly(!savedOnly)} className="catalog-saved inline-flex min-h-10 items-center gap-1 rounded-full px-2 text-xs font-semibold text-slate-700 aria-pressed:bg-rose-50 aria-pressed:text-rose-700" title="Ulubione na tym urządzeniu">
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill={savedOnly?"currentColor":"none"} stroke="currentColor" strokeWidth="1.8"><path d="M12 21 3.6 12.4C-1 6.7 6.6 0 12 6.8 17.4 0 25 6.7 20.4 12.4Z"/></svg>Ulubione
      </button>}
      {sortControl}
      <div className="catalog-views inline-flex rounded-xl border border-slate-200 bg-white p-1" aria-label="Widok ogłoszeń">
        <button type="button" aria-pressed={!mapVisible} onClick={() => desktop ? setDesktopMap(false) : setMobileMap(false)} className={`rounded-lg px-4 py-2 text-sm font-semibold ${!mapVisible ? "bg-violet-100 text-violet-800" : "text-slate-600"}`}>Lista</button>
        <button type="button" aria-pressed={mapVisible} onClick={() => desktop ? setDesktopMap(true) : setMobileMap(true)} className={`rounded-lg px-4 py-2 text-sm font-semibold ${mapVisible ? "bg-violet-100 text-violet-800" : "text-slate-600"}`}><svg aria-hidden="true" className="lg:hidden" width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.8"><path d="M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3ZM9 2v17m6-14v17"/></svg>{desktop ? "Lista i mapa" : "Mapa"}</button>
      </div>
    </div>
    <div className={desktop && mapVisible ? "catalog-map-layout grid items-start gap-4" : ""}>
      {savedOnly && !visible.length && <p role="status" className="text-sm">Brak ulubionych w tych wynikach. <button className="text-violet-700 underline" onClick={()=>setSavedOnly(false)}>Pokaż wszystkie</button></p>}
      {(desktop || !mapVisible) && (!savedOnly || visible.length>0) && <ListingResults listings={visible} showStatus={showStatus} compact={desktop && mapVisible} />}
      {mapVisible && <aside className="overflow-hidden rounded-3xl border border-slate-200 bg-white xl:sticky xl:top-24" aria-label="Mapa ogłoszeń">
        <p className="border-b border-slate-100 px-5 py-3 text-sm text-slate-600">Na mapie: {pins.length} z {visible.length} ogłoszeń</p>
        {pins.length ? <MapClient markers={pins} /> : <div className="flex min-h-80 items-center justify-center p-8 text-center text-sm text-slate-500">Brak ogłoszeń z lokalizacją na mapie. Sprawdź widok listy.</div>}
      </aside>}
    </div>
  </div>;
}
