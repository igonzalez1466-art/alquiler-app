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
  return (
    <details className="space-y-3" open={initialListingId ? true : undefined}>
      <summary className="cursor-pointer font-semibold">Mam to</summary>
      <Link className="ui-btn w-full border-violet-300 text-violet-700" href={szukamNewListingUrl(requestId)}>+ Dodaj ogłoszenie</Link>
      {!listings.length ? <p className="text-sm">Niezbędne jest pasujące ogłoszenie. Dodaj je, aby złożyć ofertę.</p> : <form action={submitSzukamOffer} className="grid gap-3">
        <input type="hidden" name="requestId" value={requestId} />
        <label className="grid gap-1">Wybierz swoje ogłoszenie
          <select className="ui-input" name="listingId" value={selected} onChange={event => setSelected(event.target.value)} required>
            <option value="">Wybierz ogłoszenie</option>
            {listings.map(listing => <option key={listing.id} value={listing.id}>{listing.title}</option>)}
          </select>
        </label>
        <p>Za cały okres: <output>{listings.find(listing => listing.id === selected)?.rent ?? "—"}</output></p>
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1">Odbiór od<input className="ui-input" type="time" name="pickupFrom" required /></label>
          <label className="grid gap-1">Odbiór do<input className="ui-input" type="time" name="pickupTo" required /></label>
        </div>
        <label className="flex items-start gap-2">
          <input type="checkbox" name="personalPickup" value="yes" checked={personalPickup}
            onChange={event => setPersonalPickup(event.target.checked)} required />
          <span>Mogę przekazać przedmiot osobiście w ramach tej oferty.</span>
        </label>
        <button className="ui-btn ui-btn-primary" disabled={!selected || !personalPickup}>Złóż ofertę</button>
      </form>}
    </details>
  );
}
