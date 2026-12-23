"use client";
import { useId, useRef, useState } from "react";
import { approximatePoint, readPolandPlace, type PolandPlace } from "@/app/lib/polandLocation";

export default function PolandLocationField({ initial, required = false, geolocation = true, label = "Miasto w Polsce", base }: {initial?: PolandPlace | null; required?: boolean; geolocation?: boolean; label?: string; base?: PolandPlace | null}) {
  const id=useId();
  const input=useRef<HTMLInputElement>(null);
  const [selected,setSelected]=useState(initial ?? null);
  const [query,setQuery]=useState(initial?.city ?? "");
  const [results,setResults]=useState<(PolandPlace & {label?:string; id?:string})[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  function pick(place: PolandPlace | null) {
    setSelected(place); setQuery(place?.city ?? ""); setResults([]); setError("");
    input.current?.setCustomValidity("");
  }
  async function search() {
    if(query.trim().length<2) return;
    setBusy(true);setError("");setResults([]);
    try {
      const response=await fetch("/api/places?q="+encodeURIComponent(query.trim()));
      if(!response.ok) throw Error();
      const raw=await response.json();
      const places=(Array.isArray(raw)?raw:[]).flatMap(row=>{
        const place=readPolandPlace(row.city,row.lat,row.lng);
        return place?[{...place,label:row.label,id:row.id}]:[];
      });
      setResults(places);if(!places.length)setError("Nie znaleziono miasta. Spróbuj ponownie.");
    } catch {setError("Nie udało się wyszukać miasta.");} finally {setBusy(false);}
  }
  function locate() {
    if(!navigator.geolocation){setError("Lokalizacja nie jest dostępna.");return;}
    setBusy(true);setError("");
    navigator.geolocation.getCurrentPosition(async position=>{
      try {
        const point=approximatePoint(position.coords.latitude,position.coords.longitude);
        if(!point)throw Error();
        const response=await fetch("/api/places?lat="+point.lat+"&lng="+point.lng);
        const row=await response.json();
        const place=readPolandPlace(row.city,point.lat,point.lng);
        if(!response.ok||!place)throw Error();
        pick(place);
      }catch{setError("Nie udało się ustalić miasta w Polsce.");}finally{setBusy(false);}
    },()=>{setBusy(false);setError("Nie udało się ustalić lokalizacji. Wpisz miasto.");},{timeout:10000});
  }
  return <div className="grid gap-2">
    <label htmlFor={id} className="text-sm font-semibold">{label}</label>
    <div className="flex min-w-0 gap-2">
      <input id={id} ref={input} value={query} required={required} maxLength={120} className="ui-input min-w-0 flex-1" placeholder="np. Kraków lub kod pocztowy" autoComplete="off"
        onChange={event=>{setQuery(event.target.value);setSelected(null);setResults([]);input.current?.setCustomValidity(event.target.value?"Wybierz miasto z wyników wyszukiwania.":"");}}
        onKeyDown={event=>{if(event.key==="Enter"&&!selected){event.preventDefault();void search();}}}/>
      <button type="button" className="ui-btn px-3 text-xs" disabled={busy||query.trim().length<2} onClick={search}>Szukaj</button>
    </div>
    {selected&&<p className="text-xs text-emerald-700">Wybrano: {selected.city}</p>}
    <div className="flex flex-wrap gap-3 text-xs font-semibold text-violet-700">
      {geolocation&&<button type="button" onClick={locate} disabled={busy}>⌖ Użyj mojej lokalizacji</button>}
      {base&&<button type="button" onClick={()=>pick(base)}>Moje miasto: {base.city}</button>}
      {!required&&selected&&<button type="button" onClick={()=>pick(null)}>Wyczyść</button>}
    </div>
    {error&&<p role="alert" className="text-xs text-rose-700">{error}</p>}
    {results.length>0&&<ul className="rounded-xl border bg-white">{results.map((place,index)=><li key={place.id??index}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-violet-50" onClick={()=>pick(place)}>{place.label??place.city}</button></li>)}</ul>}
    <input type="hidden" name="city" value={selected?.city??""}/><input type="hidden" name="lat" value={selected?.lat??""}/><input type="hidden" name="lng" value={selected?.lng??""}/>
  </div>;
}
