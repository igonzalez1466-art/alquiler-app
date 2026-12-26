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
  const [typing,setTyping]=useState(false);
  const [active,setActive]=useState(-1);
  const listId=id+"-places";
  const term=query.trim();
  const partial=/^\d{2}[- ]?\d{0,2}$/.test(term);
  useEffect(()=>{
    if (!typing || selected || term.length < 2) return;
    const controller=new AbortController();
    const current=revision.current;
    const timer=setTimeout(async()=>{
      try {
        const response=await fetch("/api/places/suggest?q="+encodeURIComponent(term),{signal:controller.signal});
        if (!response.ok) return;
        const places=locationResults(await response.json(),term);
        if (!controller.signal.aborted && current===revision.current) setResults(places);
      } catch {
        // Manual search remains available if the index cannot be reached.
      }
    },250);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[term,typing,selected]);
  useEffect(()=>{
    if(active>=0) document.getElementById(listId+"-"+active)?.scrollIntoView({block:"nearest"});
  },[active,listId]);
  function dismiss() {
    revision.current++;
    setTyping(false);
    setResults([]);
    setActive(-1);
    setBusy(false);
  }
  function choose(place:LocationResult) {
    pick(place,place.postalCode || postalQuery(query),nearby);
  }
  const [continueSearch, setContinueSearch] = useState(false);
  useEffect(() => {
    if (!continueSearch || !selected) return;
    setContinueSearch(false);
    input.current?.form?.requestSubmit();
  }, [continueSearch, selected]);

  function pick(place: PolandPlace | null, postalCode = "", submit = false) {
    dismiss();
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
    setTyping(false); setActive(-1);
    const current = ++revision.current;
    setBusy(true); setError(""); setResults([]);
    try {
      const response = await fetch((partial ? "/api/places/suggest?q=" : "/api/places?q=") + encodeURIComponent(term));
      if (!response.ok) throw Error();
      const places = locationResults(await response.json(), term);
      if (current !== revision.current) return;
      if (nearby && places.length === 1 && !partial) {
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
      if (!results.length || (typing && !partial)) void search();
      else input.current?.focus();
    }
    form.addEventListener("submit", resolveLocation);
    return () => form.removeEventListener("submit", resolveLocation);
  });
  function locate() {
    dismiss();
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
  return <div className="grid min-w-0 content-start gap-2">
    <label htmlFor={id} className="text-sm font-semibold">{label}</label>
    <div className="relative flex min-w-0 gap-2">
      <input id={id} ref={input} value={query} required={required} maxLength={120} className="ui-input min-w-0 flex-1" placeholder="np. Wrocław lub 50-001" autoComplete="off" role="combobox" aria-autocomplete="list" aria-expanded={results.length>0} aria-controls={results.length?listId:undefined} aria-activedescendant={active>=0?listId+"-"+active:undefined}
        onBlur={()=>{if(typing||results.length) dismiss();}}
        onChange={event=>{revision.current++;setTyping(true);setActive(-1);setBusy(false);setError("");setContinueSearch(false);setQuery(event.target.value);setSelected(null);setResults([]);input.current?.setCustomValidity(!nearby&&event.target.value?"Wybierz miasto z wyników wyszukiwania.":"");}}
        onKeyDown={event=>{
          if(event.nativeEvent.isComposing)return;
          if(event.key==="Escape"){event.preventDefault();dismiss();return;}
          if(results.length && (event.key==="ArrowDown"||event.key==="ArrowUp")){
            event.preventDefault();
            setActive(event.key==="ArrowDown"?(active+1)%results.length:active<=0?results.length-1:active-1);
          }
          if(event.key==="Enter"&&!selected){
            event.preventDefault();
            if(results[active]) choose(results[active]);
            else if(results.length && partial) setActive(0);
            else void search();
          }
        }}/>
      <button type="button" className="ui-btn px-3 text-xs" disabled={busy||query.trim().length<2} onMouseDown={event=>event.preventDefault()} onClick={search}>{busy?"Szukam…":"Szukaj"}</button>
      {results.length>0&&<div className="absolute inset-x-0 top-full z-[1010] mt-1 overflow-hidden rounded-2xl border border-violet-100 bg-white shadow-xl">
        <ul id={listId} role="listbox" aria-label="Propozycje lokalizacji" className="max-h-[36dvh] divide-y divide-slate-100 overflow-y-auto overscroll-contain">
          {results.map((place,index)=>{
            const [title,...detail]=place.label.split(" · ");
            return <li key={place.id} role="option" aria-selected={index===active} id={listId+"-"+index}
              onMouseDown={event=>event.preventDefault()} onClick={()=>choose(place)}
              className={"flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-violet-50 "+(index===active?"bg-violet-50":"")}>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5 shrink-0 text-violet-600"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
              <span className="min-w-0 flex-1 text-sm font-semibold text-slate-900">{title}
                <span className="block text-xs font-normal text-slate-500">{detail.join(" · ")}</span>
              </span><span aria-hidden="true" className="text-violet-600">↗</span>
            </li>;
          })}
        </ul>
        <div className="border-t bg-slate-50 px-3 py-1 text-right text-[10px] text-slate-500">Dane: GeoNames · CC BY 4.0</div>
      </div>}
    </div>
    {selected&&<p className="text-xs text-emerald-700">Wybrano: {selected.city}{nearby && postalQuery(query) ? " (" + postalQuery(query) + ")" : ""}</p>}
    <div className="flex flex-wrap gap-3 text-xs font-semibold text-violet-700">
      {geolocation&&<button type="button" onClick={locate} disabled={busy}>⌖ Użyj mojej lokalizacji</button>}
      {base&&<button type="button" onClick={()=>pick(base)}>Moje miasto: {base.city}</button>}
      {!required&&selected&&<button type="button" onClick={()=>pick(null)}>Wyczyść</button>}
    </div>
    {error&&<p role="alert" className="text-xs text-rose-700">{error}</p>}
    {nearby && selected && postalQuery(query) && <input type="hidden" name="postal" value={postalQuery(query)}/>}
    <input type="hidden" name="city" value={selected?.city??""}/><input type="hidden" name="lat" value={selected?.lat??""}/><input type="hidden" name="lng" value={selected?.lng??""}/>
  </div>;
}
