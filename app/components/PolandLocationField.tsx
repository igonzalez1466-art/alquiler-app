"use client";
import { useEffect, useId, useRef, useState } from "react";
import { approximatePoint, readPolandPlace, locationResults, postalQuery, type LocationResult, type PolandPlace } from "@/app/lib/polandLocation";

export default function PolandLocationField({ nearby = false, initialPostal = "", initial, required = false, geolocation = true, label = "Miasto w Polsce", base }: {nearby?: boolean; initialPostal?: string; initial?: PolandPlace | null; required?: boolean; geolocation?: boolean; label?: string; base?: PolandPlace | null}) {
  const id=useId();
  const input=useRef<HTMLInputElement>(null);
  const [selected,setSelected]=useState(initial ?? null);
  const [query,setQuery]=useState(initial ? initialPostal || initial.city : "");
  const [results,setResults]=useState<LocationResult[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const revision = useRef(0);
  const [continueSearch, setContinueSearch] = useState(false);
  useEffect(() => {
    if (!continueSearch || !selected) return;
    setContinueSearch(false);
    input.current?.form?.requestSubmit();
  }, [continueSearch, selected]);

  function pick(place: PolandPlace | null, postalCode = "", submit = false) {
    revision.current++;
    setBusy(false);
    setSelected(place);
    setQuery(place ? postalCode || place.city : "");
    setResults([]);
    setError("");
    setContinueSearch(submit);
    input.current?.setCustomValidity("");
  }

  async function search() {
    if (busy) return;
    const term = postalQuery(query) || query.trim();
    if (term.length < 2) {
      setError("Wpisz miasto lub kod pocztowy, np. 50-001.");
      return;
    }
    const current = ++revision.current;
    setBusy(true); setError(""); setResults([]);
    try {
      const response = await fetch("/api/places?q=" + encodeURIComponent(term));
      if (!response.ok) throw Error();
      const places = locationResults(await response.json(), term);
      if (current !== revision.current) return;
      if (nearby && places.length === 1) {
        pick(places[0], postalQuery(term), true);
        return;
      }
      setResults(places);
      if (!places.length) setError("Nie znaleziono lokalizacji. Sprawdź miasto lub kod pocztowy.");
    } catch {
      if (current === revision.current) setError("Wyszukiwanie lokalizacji chwilowo niedostępne. Spróbuj ponownie.");
    } finally {
      if (current === revision.current) setBusy(false);
    }
  }

  useEffect(() => {
    const form = input.current?.form;
    if (!nearby || !form || selected) return;
    function resolveLocation(event: Event) {
      event.preventDefault();
      if (!results.length) void search();
      else input.current?.focus();
    }
    form.addEventListener("submit", resolveLocation);
    return () => form.removeEventListener("submit", resolveLocation);
  });
  function locate() {
    if(!navigator.geolocation){setError("Lokalizacja nie jest dostępna.");return;}
    setBusy(true);setError("");
    const current = ++revision.current;
    navigator.geolocation.getCurrentPosition(async position=>{
      try {
        const point=approximatePoint(position.coords.latitude,position.coords.longitude);
        if(!point)throw Error();
        const response=await fetch("/api/places?lat="+point.lat+"&lng="+point.lng);
        const row=await response.json();
        const place=readPolandPlace(row.city,point.lat,point.lng);
        if(!response.ok||!place)throw Error();
        if (current === revision.current) pick(place);
      }catch{if(current===revision.current)setError("Nie udało się ustalić miasta w Polsce.");}finally{if(current===revision.current)setBusy(false);}
    },()=>{if(current!==revision.current)return;setBusy(false);setError("Nie udało się ustalić lokalizacji. Wpisz miasto.");},{timeout:10000});
  }
  return <div className="grid gap-2">
    <label htmlFor={id} className="text-sm font-semibold">{label}</label>
    <div className="flex min-w-0 gap-2">
      <input id={id} ref={input} value={query} required={required} maxLength={120} className="ui-input min-w-0 flex-1" placeholder="np. Wrocław lub 50-001" autoComplete="off"
        onChange={event=>{revision.current++;setBusy(false);setError("");setContinueSearch(false);setQuery(event.target.value);setSelected(null);setResults([]);input.current?.setCustomValidity(!nearby&&event.target.value?"Wybierz miasto z wyników wyszukiwania.":"");}}
        onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing&&!selected&&!nearby){event.preventDefault();void search();}}}/>
      <button type="button" className="ui-btn px-3 text-xs" disabled={busy||query.trim().length<2} onClick={search}>{busy?"Szukam…":"Szukaj"}</button>
    </div>
    {selected&&<p className="text-xs text-emerald-700">Wybrano: {selected.city}{nearby && postalQuery(query) ? " (" + postalQuery(query) + ")" : ""}</p>}
    <div className="flex flex-wrap gap-3 text-xs font-semibold text-violet-700">
      {geolocation&&<button type="button" onClick={locate} disabled={busy}>⌖ Użyj mojej lokalizacji</button>}
      {base&&<button type="button" onClick={()=>pick(base)}>Moje miasto: {base.city}</button>}
      {!required&&selected&&<button type="button" onClick={()=>pick(null)}>Wyczyść</button>}
    </div>
    {error&&<p role="alert" className="text-xs text-rose-700">{error}</p>}
    {results.length>0&&<p role="status" className="text-xs text-violet-700">Wybierz lokalizację z listy:</p>}
    {results.length>0&&<ul className="rounded-xl border bg-white">{results.map((place,index)=><li key={place.id??index}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-violet-50" onClick={()=>pick(place,postalQuery(query),nearby)}>{place.label??place.city}</button></li>)}</ul>}
    {nearby && selected && postalQuery(query) && <input type="hidden" name="postal" value={postalQuery(query)}/>}
    <input type="hidden" name="city" value={selected?.city??""}/><input type="hidden" name="lat" value={selected?.lat??""}/><input type="hidden" name="lng" value={selected?.lng??""}/>
  </div>;
}
