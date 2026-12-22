"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import type { ChatInboxItem } from "./inboxData";

export default function ChatInbox({ items, activeId }: { items: ChatInboxItem[]; activeId?: string }) {
  const [query, setQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const unreadTotal = items.reduce((total, item) => total + item.unread, 0);
  const search = query.trim().toLocaleLowerCase("pl");
  const visible = items.filter(item => (!unreadOnly || item.unread > 0) &&
    [item.name, item.title, item.context, item.preview].some(value => value.toLocaleLowerCase("pl").includes(search)));

  return <aside className="chat-inbox flex min-h-0 min-w-0 flex-col bg-white" aria-label="Twoje rozmowy">
    <div className="shrink-0 p-4 pb-2">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-xl font-bold lg:text-lg">Twoje rozmowy</h2>
        {unreadTotal > 0 && <span aria-live="polite" className="rounded-full bg-violet-100 px-2.5 py-1 text-[11px] font-semibold text-violet-800">{unreadTotal} {unreadTotal === 1 ? "nieprzeczytana" : "nieprzeczytanych"}</span>}
      </div>
      <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-5 w-5 shrink-0 text-slate-500"><circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 4.5 4.5"/></svg>
        <input aria-label="Szukaj rozmowy" value={query} onChange={event => setQuery(event.target.value)} placeholder="Szukaj rozmowy" className="min-w-0 flex-1 border-0 bg-transparent text-sm outline-none" />
      </label>
      <div className="mt-3 flex gap-2">
        <button type="button" aria-pressed={!unreadOnly} onClick={() => setUnreadOnly(false)} className={`rounded-full border px-3 py-2 text-xs font-semibold ${!unreadOnly ? "border-violet-100 bg-violet-100 text-violet-800" : "border-slate-200 text-slate-600"}`}>Wszystkie</button>
        <button type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(true)} className={`rounded-full border px-3 py-2 text-xs font-semibold ${unreadOnly ? "border-violet-100 bg-violet-100 text-violet-800" : "border-slate-200 text-slate-600"}`}>Nieprzeczytane</button>
      </div>
    </div>
    <ul className="chat-thread-list min-h-0 flex-1 space-y-1 overflow-y-auto p-2" aria-label="Rozmowy">
      {visible.map(item => <li key={item.id}>
        <Link href={`/chat/${item.id}`} aria-current={item.id === activeId ? "page" : undefined} className={`flex min-w-0 items-start gap-3 rounded-xl border px-3 py-3 transition hover:bg-violet-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600 ${item.id === activeId ? "border-violet-200 bg-violet-50" : "border-transparent"}`}>
          <span className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-violet-100 font-bold text-violet-700">
            {item.photo ? <Image src={item.photo} alt="" fill sizes="56px" className="rounded-xl object-cover" /> : item.name[0]?.toUpperCase()}
            {item.photo && <span aria-hidden="true" className="absolute -bottom-1 -right-1 grid h-6 w-6 place-items-center rounded-full border-2 border-white bg-violet-100 text-xs font-bold">{item.name[0]?.toUpperCase()}</span>}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-start justify-between gap-1">
              <span className={`truncate text-sm ${item.unread ? "font-bold" : "font-semibold"}`}>{item.name}</span>
              <span className="shrink-0 whitespace-nowrap text-[10px] text-slate-500">{item.timestamp}</span>
            </span>
            <span className="mt-1 block truncate text-xs font-medium text-violet-700">{item.title}</span>
            <span className="block truncate text-[11px] text-slate-500">{item.context}</span>
            <span className="mt-1 flex min-w-0 items-center gap-2">
              <span className={`min-w-0 flex-1 truncate text-xs ${item.unread ? "font-semibold text-slate-800" : "text-slate-500"}`}>{item.preview}</span>
              {item.unread > 0 && <span className="shrink-0 rounded-full bg-violet-700 px-1.5 py-0.5 text-[10px] font-bold text-white" aria-label={`${item.unread} nieprzeczytanych wiadomości`}>{item.unread}</span>}
              {item.closed && <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600">Zamknięty</span>}
            </span>
          </span>
        </Link>
      </li>)}
      {!visible.length && <li className="p-5 text-center text-sm text-slate-500">{items.length ? "Brak pasujących rozmów." : <><p>Nie masz jeszcze żadnych rozmów.</p><Link href="/listing" className="mt-3 inline-block font-semibold text-violet-700">Przeglądaj ogłoszenia →</Link></>}</li>}
    </ul>
  </aside>;
}
