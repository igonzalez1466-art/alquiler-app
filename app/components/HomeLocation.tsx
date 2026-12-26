"use client";
import { useRef } from "react";
import PolandLocationField from "./PolandLocationField";
import type { PolandPlace } from "@/app/lib/polandLocation";

export default function HomeLocation({place}:{place:PolandPlace|null}) {
  const panel = useRef<HTMLDialogElement>(null);
  return <>
    <button className="market-place" type="button" onClick={()=>panel.current?.showModal()} aria-haspopup="dialog">
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
      <span>{place?.city || "W pobliżu"}</span>
    </button>
    <dialog ref={panel} aria-labelledby="market-location" className="m-auto w-[min(94vw,420px)] rounded-3xl p-4 backdrop:bg-slate-950/40">
      <div className="flex items-center justify-between">
        <h2 id="market-location">Wybierz lokalizację</h2>
        <button type="button" aria-label="Zamknij" onClick={()=>panel.current?.close()} className="h-11 w-11 text-xl">×</button>
      </div>
      <form method="get" action="/" className="mt-3 min-h-[min(54dvh,410px)] space-y-5">
        <PolandLocationField initial={place} required label="Miasto lub kod pocztowy"/>
        <button className="ui-btn ui-btn-primary w-full">Pokaż oferty w promieniu 5 km</button>
      </form>
    </dialog>
  </>;
}
