"use client";

import { useState } from "react";
import Link from "next/link";

const statuses = [
  ["all", "Wszystkie"], ["PENDING", "Oczekujące"], ["AWAITING_PAYMENT", "Oczekuje na płatność"],
  ["CONFIRMED", "Potwierdzone"], ["PAID", "Opłacone"], ["CANCELLED", "Anulowane"],
];
const sorts = [
  ["start_asc", "Najbliższy termin"], ["start_desc", "Początek ↓"], ["created_desc", "Najnowsze"],
  ["created_asc", "Data utworzenia ↑"], ["num_desc", "Numer rezerwacji ↓"], ["num_asc", "Numer rezerwacji ↑"],
];

export default function BookingListFilters({ section, group, status, from, to, sort, other, clearHref }: {
  section: "owner" | "renter"; group: string; status: string; from: string; to: string; sort: string;
  other: Record<string, string>; clearHref: string;
}) {
  const [open, setOpen] = useState(status !== "all" || !!from || !!to);
  const prefix = section === "owner" ? "o" : "m";
  return <form method="GET" action="/bookings" className="space-y-3">
    <input type="hidden" name="section" value={section} />
    <input type="hidden" name="view" value={group} />
    {Object.entries(other).map(([name,value]) => <input key={name} type="hidden" name={name} value={value} />)}
    <div className="flex items-center justify-between gap-2 lg:justify-end">
      <button aria-expanded={open} aria-controls="booking-filter-panel" type="button" onClick={()=>setOpen(!open)} className="ui-btn px-3 text-xs">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-4 w-4"><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2" fill="white"/><circle cx="15" cy="12" r="2" fill="white"/><circle cx="10" cy="18" r="2" fill="white"/></svg>
        Filtry
      </button>
      <label className="flex items-center gap-2 text-sm"><span className="sr-only">Sortowanie</span><select name={prefix+"Sort"} defaultValue={sort} onChange={(event)=>event.currentTarget.form?.requestSubmit()} className="max-w-[200px] rounded-xl border bg-white px-3 py-2 text-xs lg:text-sm">{sorts.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
    </div>
    <div id="booking-filter-panel" hidden={!open} className="rounded-2xl border border-slate-200 bg-white p-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:items-end">
        <label className="col-span-2 text-xs lg:col-span-1">Status<select name={prefix+"Status"} defaultValue={status} className="mt-1 block w-full rounded-lg border px-2 py-2 text-sm">{statuses.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
        <label className="min-w-0 text-xs">Od<input type="date" name={prefix+"From"} defaultValue={from} className="mt-1 block w-full rounded-lg border px-2 py-2 text-sm" /></label>
        <label className="min-w-0 text-xs">Do<input type="date" name={prefix+"To"} defaultValue={to} className="mt-1 block w-full rounded-lg border px-2 py-2 text-sm" /></label>
        <div className="col-span-2 flex gap-2 lg:col-span-1"><button type="submit" className="ui-btn ui-btn-primary flex-1 text-xs">Zastosuj</button><Link href={clearHref} className="ui-btn flex-1 px-2 text-xs">Wyczyść</Link></div>
      </div>
    </div>
  </form>;
}
