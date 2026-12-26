"use client";

import Link from "next/link";
import { useState } from "react";
import { usePathname } from "next/navigation";
import PendingTasksBell from "./PendingTasksBell";
import { ChatBellLink, useUnreadChatTotal } from "@/app/components/ChatBell";
import MobileNavigation from "./MobileNavigation";
import GuidedHelp from "./GuidedHelp";

/* Links base (para todos) */
const navLinks = [
  { href: "/", label: "Start" },
  { href: "/listing", label: "Ogłoszenia" },
  { href: "/jak-to-dziala", label: "Jak to działa?" },
  { href: "/bookings", label: "Rezerwacje" },
];

export default function NavbarResponsive({
  isLoggedIn,
  userId,
  userRole, // ✅ nuevo
  auth,
  szukamEnabled,
}: {
  isLoggedIn: boolean;
  userId?: string | null;
  userRole?: string; // "USER" | "ADMIN"
  auth: React.ReactNode;
  szukamEnabled: boolean;
}) {
  const pathname = usePathname();
  const [bookingCount, setBookingCount] = useState(0);
  const unread = useUnreadChatTotal(isLoggedIn ? userId : null);

  const isActive = (href: string) =>
    pathname === href || (href !== "/" && pathname.startsWith(href));

  const isAdmin = isLoggedIn && userRole === "ADMIN";

  return (
    <>
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
      <nav className="mx-auto flex max-w-6xl items-center justify-between px-4 py-2 md:px-6 lg:py-3">
        {/* Logo */}
        <Link href="/" className="flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#ec5944] text-sm font-bold text-white">
            <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M2 17h20l-10-7V8a3 3 0 1 0-3-3M1 9a11 11 0 0 1 19-4m-1-4 1 4-4 1M23 15a11 11 0 0 1-19 4m1 4-1-4 4-1"/></svg>
          </span>
          <span className="text-xl font-extrabold tracking-tight">
            MojaSzafa
          </span>
        </Link>

        <div className="ml-auto flex items-center gap-1 lg:mr-3">
          <GuidedHelp />
          {isLoggedIn && userId && <PendingTasksBell key={userId} userId={userId} onBookingCountChange={setBookingCount} />}
        </div>

        {/* Menú escritorio */}
        <div className="hidden items-center gap-2 lg:flex">
          {navLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={`text-sm px-3 py-1.5 rounded-full transition ${
                isActive(link.href)
                  ? "bg-violet-50 text-violet-800"
                  : "text-gray-700 hover:bg-gray-100"
              }`}
            >
              {link.label}
            </Link>
          ))}

          {/* ✅ Link Admin SOLO si es ADMIN */}
          {isAdmin && (
            <Link
              href="/admin"
              className={`text-sm px-3 py-1.5 rounded-full transition ${
                isActive("/admin")
                  ? "bg-red-600 text-white"
                  : "text-red-600 hover:bg-red-50"
              }`}
            >
              Admin
            </Link>
          )}

          {/* Chat */}
          {isLoggedIn && userId && <ChatBellLink total={unread} active={isActive("/chat")} />}

          {/* Login / Logout */}
          <div>{auth}</div>
        </div>
      </nav>

    </header>
    <MobileNavigation isLoggedIn={isLoggedIn} szukamEnabled={szukamEnabled} unread={unread} bookingCount={bookingCount}/>
    </>
  );
}
