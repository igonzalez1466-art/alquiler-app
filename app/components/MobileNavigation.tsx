"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { ChatUnreadBadge } from "./ChatBell";

type Icon = "home" | "search" | "plus" | "bookings" | "chat" | "account";

function NavigationIcon({ name }: { name: Icon }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
    {name === "home" && <path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2h-4v-7H9v7H5a2 2 0 0 1-2-2z"/>}
    {name === "search" && <><circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 4.5 4.5"/></>}
    {name === "plus" && <path d="M12 5v14M5 12h14"/>}
    {name === "bookings" && <><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4M17 3v4M3 10h18M8 15h2m4 0h2"/></>}
    {name === "chat" && <><path d="M20.5 11.5a8.6 8.6 0 0 1-8.8 8.2 9.2 9.2 0 0 1-3.1-.5L4 21l1.2-4.1A8 8 0 0 1 3 11.5C3 7 6.9 3.3 11.8 3.3s8.7 3.7 8.7 8.2Z"/><path d="M8 11.5h.01M12 11.5h.01M16 11.5h.01"/></>}
    {name === "account" && <><circle cx="12" cy="7.5" r="3.5"/><path d="M4.5 21v-2a7.5 7.5 0 0 1 15 0v2"/></>}
  </svg>;
}

export default function MobileNavigation({ isLoggedIn, szukamEnabled, unread, bookingCount }: {
  isLoggedIn: boolean; szukamEnabled: boolean; unread: number; bookingCount: number;
}) {
  const pathname = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { dialog.current?.close(); }, [pathname]);

  const login = (href: string) => isLoggedIn ? href : "/login?callbackUrl=" + encodeURIComponent(href);
  const active = pathname === "/" ? "home" :
    pathname === "/listing/new" ? "add" :
    pathname === "/szukam" || pathname.startsWith("/listing") ? "search" :
    pathname === "/bookings" || pathname.startsWith("/bookings/") ? "bookings" :
    pathname === "/chat" || pathname.startsWith("/chat/") ? "chat" :
    /^\/(account|login|register|admin)(\/|$)/.test(pathname) ? "account" : "";
  const links = [
    { icon: "home", label: "Start", href: "/" },
    { icon: "search", label: "Ogłoszenia", href: "/listing" },
    { icon: "bookings", label: "Rezerwacje", href: login("/bookings") },
    { icon: "chat", label: "Chat", href: login("/chat") },
    { icon: "account", label: "Konto", href: login("/account") },
  ] as const;
  const renderLink = (link: typeof links[number]) => <Link key={link.icon} href={link.href} aria-current={active === link.icon ? "page" : undefined} aria-label={isLoggedIn && link.icon === "bookings" && bookingCount > 0 ? `Rezerwacje, ${bookingCount} oczekujących działań` : isLoggedIn && link.icon === "chat" && unread > 0 ? `Chat, ${unread} nieprzeczytanych wiadomości` : undefined} className="mobile-nav-link">
    <span className="mobile-nav-icon"><NavigationIcon name={link.icon}/>{link.icon === "bookings" && isLoggedIn && bookingCount > 0 && <span aria-hidden="true" className="mobile-booking-badge">{bookingCount > 99 ? "99+" : bookingCount}</span>}{link.icon === "chat" && isLoggedIn && <ChatUnreadBadge total={unread} mobile/>}</span>
    <span>{link.label}</span>
  </Link>;
  return <>
    <nav aria-label="Główna nawigacja mobilna" className="mobile-bottom-nav lg:hidden">
      {links.slice(0,2).map(renderLink)}
      <button ref={addButton} type="button" className="mobile-nav-link mobile-nav-add" aria-current={active === "add" ? "page" : undefined} aria-haspopup="dialog" aria-controls="mobile-add-dialog" onClick={() => dialog.current?.showModal()}>
        <span className="mobile-nav-plus"><NavigationIcon name="plus"/></span><span>Dodaj</span>
      </button>
      {links.slice(2).map(renderLink)}
    </nav>
    <dialog ref={dialog} id="mobile-add-dialog" aria-labelledby="mobile-add-title" className="mobile-add-dialog" onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }} onClose={() => addButton.current?.focus()}>
      <div className="mobile-add-content">
        <h2 id="mobile-add-title" className="text-lg font-bold">Co chcesz dodać?</h2>
        <Link href={login("/listing/new")} onClick={() => dialog.current?.close()} className="ui-btn w-full">+ Dodaj ogłoszenie</Link>
        {szukamEnabled && <Link href={login("/szukam?new=1#szukam-new")} onClick={() => dialog.current?.close()} className="ui-btn w-full">+ Dodaj prośbę w Szukam</Link>}
        <button type="button" className="ui-btn w-full" onClick={() => dialog.current?.close()}>Anuluj</button>
      </div>
    </dialog>
  </>;
}

