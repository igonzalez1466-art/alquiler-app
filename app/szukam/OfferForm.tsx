"use client";

import Link from "next/link";
import { szukamNewListingUrl } from "@/app/lib/szukam";
import { useState } from "react";
import { submitSzukamOffer } from "./actions";

export default function OfferForm({ requestId, listings, initialListingId }: {
  requestId: string;
  initialListingId?: string;
  listings: {id: string; title: string; rent: string}[];
}) {
  const [selected, setSelected] = useState(listings.some(l=>l.id===initialListingId)?initialListingId!:"");
  const [personalPickup, setPersonalPickup] = useState(false);
  const [open, setOpen] = useState(!!initialListingId && listings.some(listing => listing.id === initialListingId));
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <h4 className="font-semibold">Masz taki przedmiot?</h4>
      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" disabled={!listings.length} aria-expanded={open} aria-controls={listings.length ? `oferta-${requestId}` : undefined}
          className="ui-btn ui-btn-primary" onClick={() => setOpen(value => !value)}>Mam to — wybierz ogłoszenie</button>
        <Link className={`ui-btn ${listings.length ? 'border-violet-300 text-violet-700' : 'ui-btn-primary'}`} href={szukamNewListingUrl(requestId)}>+ Dodaj ogłoszenie</Link>
      </div>
      {!listings.length && <p className="text-sm text-slate-600">Nie masz pasującego aktywnego ogłoszenia. Dodaj przedmiot, a potem wrócisz do tej prośby.</p>}
      {listings.length > 0 && <form id={`oferta-${requestId}`} action={submitSzukamOffer} hidden={!open} className={open ? "grid gap-3 rounded-lg bg-white p-3" : "hidden"}>
        <input type="hidden" name="requestId" value={requestId} />
        <label className="grid gap-1">Wybierz swoje ogłoszenie
          <select className="ui-input" name="listingId" value={selected} onChange={event => setSelected(event.target.value)} required>
            <option value="">Wybierz ogłoszenie</option>
            {listings.map(listing => <option key={listing.id} value={listing.id}>{listing.title}</option>)}
          </select>
        </label>
        <p>Za cały okres: <output className="font-semibold">{listings.find(listing => listing.id === selected)?.rent ?? "—"}</output></p>
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1">Odbiór od<input className="ui-input" type="time" name="pickupFrom" required /></label>
          <label className="grid gap-1">Odbiór do<input className="ui-input" type="time" name="pickupTo" required /></label>
        </div>
        <label className="flex items-start gap-2">
          <input type="checkbox" name="personalPickup" value="yes" checked={personalPickup}
            onChange={event => setPersonalPickup(event.target.checked)} required />
          <span>Mogę przekazać przedmiot osobiście w ramach tej oferty.</span>
        </label>
        <p className="text-sm text-slate-600">Po złożeniu oferty osoba poszukująca otrzyma e-mail z linkiem i będzie mogła przejść do rezerwacji.</p>
        <button className="ui-btn ui-btn-primary" disabled={!selected || !personalPickup}>Złóż ofertę</button>
      </form>}
    </section>
  );
}
