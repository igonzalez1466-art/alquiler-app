"use client";
import { useState, useSyncExternalStore } from "react";

const storageKey = "mojaszafa:local-favorites";
const changed = "mojaszafa:favorites-changed";
function subscribe(refresh: () => void) {
  window.addEventListener(changed, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    window.removeEventListener(changed, refresh);
    window.removeEventListener("storage", refresh);
  };
}
function snapshot() {
  try { return localStorage.getItem(storageKey) || "[]"; }
  catch { return "[]"; }
}

export function useFavorites() {
  const raw = useSyncExternalStore(subscribe, snapshot, () => "[]");
  try {
    const ids: unknown = JSON.parse(raw);
    if (Array.isArray(ids)) return new Set(ids.filter((id): id is string => typeof id === "string"));
  } catch { /* Ignore damaged browser data. */ }
  return new Set<string>();
}

export default function FavoriteButton({id,title}:{id:string;title:string}) {
  const favorites = useFavorites();
  const saved = favorites.has(id);
  const [failed,setFailed] = useState(false);
  function toggle() {
    if (saved) favorites.delete(id);
    else favorites.add(id);
    try {
      localStorage.setItem(storageKey, JSON.stringify([...favorites]));
      window.dispatchEvent(new Event(changed));
      setFailed(false);
    } catch { setFailed(true); }
  }
  return <>
    <button type="button" onClick={toggle} aria-pressed={saved} aria-label={"Ulubione na tym urządzeniu: "+title}
      className="absolute right-0 top-0 grid h-11 w-11 place-items-center rounded-full">
      <span className="grid h-8 w-8 place-items-center rounded-full bg-white/95 shadow-sm">
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" stroke={saved?"#e64e42":"#352e4a"} fill={saved?"#e64e42":"none"} strokeWidth="1.8" strokeLinejoin="round">
          <path d="M12 21 3.6 12.4C-1 6.7 6.6 0 12 6.8 17.4 0 25 6.7 20.4 12.4Z"/>
        </svg>
      </span>
    </button>
    {failed && <span role="alert" className="absolute inset-x-1 bottom-1 rounded bg-white p-2 text-xs">Nie udało się zapisać zmiany.</span>}
  </>;
}
