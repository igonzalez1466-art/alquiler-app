// app/chat/[id]/page.tsx
import Link from "next/link";
import ProfileAvatar from "@/app/components/ProfileAvatar";
import Image from "next/image";
import ChatShell from "../ChatShell";
import { chatListingPhoto, chatListingSelect, getChatInbox } from "../inboxData";
import { chatBookingSelect, isChatClosed } from "@/app/lib/chatAccess";
import { prisma } from "@/app/lib/prisma";
import { getServerSession } from "next-auth/next";
import { authConfig } from "@/auth.config";
import ChatReadReceipt from "./ChatReadReceipt";
import SendMessageForm from "./SendMessageForm";
import ChatMessagesPane from "./ChatMessagesPane";
import { chatPrepaymentNotice, chatSafetyNotice, restrictChatBeforePayment } from "@/app/lib/chatSafety";
import { formatRentalDateRange } from "@/app/lib/rentalCalendarDate";
import { formatChatDateTime } from "@/app/lib/chatDateTime";

type PageProps = { params: Promise<{ id: string }> }; // Next 15: params es Promise

function getUserId(session: unknown): string | undefined {
  if (!session || typeof session !== "object") return undefined;
  if (!("user" in session)) return undefined;

  const user = (session as { user?: unknown }).user;
  if (!user || typeof user !== "object") return undefined;

  const id = (user as { id?: unknown }).id;
  return typeof id === "string" ? id : undefined;
}

export default async function ChatDetailPage({ params }: PageProps) {
  const { id } = await params; // conversationId

  const session = await getServerSession(authConfig);

  const userId = getUserId(session);
  if (!userId) {
    return <p className="p-6">Musisz się zalogować, aby zobaczyć ten czat.</p>;
  }

  const convo = await prisma.conversation.findUnique({
    where: { id },
    include: {
      listing: { select: chatListingSelect },
      booking: { select: { ...chatBookingSelect, startDate: true, endDate: true } },
      buyer: { select: { id: true, name: true, image: true, marketplaceSuspendedAt: true } },
      seller: { select: { id: true, name: true, image: true, marketplaceSuspendedAt: true } },
      messages: {
        include: { sender: { select: { id: true, name: true, image: true } } },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!convo) return <p className="p-6">Nie znaleziono rozmowy.</p>;
  if (userId !== convo.buyerId && userId !== convo.sellerId) {
    return <p className="p-6">Brak uprawnień do tego czatu.</p>;
  }



  const other = userId === convo.buyerId ? convo.seller : convo.buyer;

  const isClosed = isChatClosed(convo);
  const photo = chatListingPhoto(convo.listing);
  const inbox = await getChatInbox(userId, id);

  return (
    <ChatShell items={inbox} activeId={id}>
    <div className="mobile-chat-layout chat-conversation">
      <ChatReadReceipt conversationId={id} readThrough={convo.messages.at(-1)?.createdAt.toISOString() ?? null} />

      <header className="chat-conversation-head flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 bg-white p-3 lg:gap-3 lg:px-5 lg:py-4">
        <Link href="/chat" aria-label="Wróć do czatów" className="inline-flex h-10 w-7 shrink-0 items-center justify-center text-slate-600 lg:hidden"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M20 12H5m7-7-7 7 7 7"/></svg></Link>
        <Link href={`/users/${other.id}`} aria-label="Zobacz profil użytkownika"><ProfileAvatar name={other.name} image={other.marketplaceSuspendedAt ? null : other.image} className="h-10 w-10 text-lg lg:h-12 lg:w-12" /></Link>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-bold text-slate-900"><Link href={`/users/${other.id}`} className="hover:text-violet-700 hover:underline">{other?.name ?? "Użytkownik"}</Link></h2>
          {convo.booking ? <Link href={`/bookings/${convo.booking.id}`} className="block text-xs font-medium text-violet-700 hover:underline">Rezerwacja #{convo.booking.bookingNumber} · {formatRentalDateRange(convo.booking.startDate, convo.booking.endDate)}</Link> : <p className="text-xs text-slate-500">Pytanie o przedmiot</p>}
        </div>
        {isClosed && <span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600">Zamknięty</span>}
        <Link href={`/listing/${convo.listing.id}`} className="flex w-full min-w-0 items-center gap-2 rounded-xl border border-slate-200 bg-white p-1.5 text-xs font-semibold text-violet-700 hover:border-violet-300 lg:w-auto lg:max-w-[42%]">
          {photo && <span className="relative h-8 w-8 shrink-0 overflow-hidden rounded-lg lg:h-10 lg:w-10"><Image src={photo} alt="" fill sizes="40px" className="object-cover"/></span>}
          <span className="flex-1 truncate">{convo.listing.title}</span><span aria-hidden="true" className="px-1">↗</span>
        </Link>
      </header>

      {isClosed && (
        <div className="mx-3 mt-2 shrink-0 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 lg:mx-5">
          Ten czat jest zamknięty. Nie możesz wysyłać wiadomości.
        </div>
      )}

      {!isClosed && <aside className="mx-3 mt-2 shrink-0 rounded-xl border border-violet-100 bg-violet-50 px-3 py-2 text-xs leading-relaxed text-violet-950 lg:mx-5">
        <p className="font-semibold text-violet-800">Bezpieczny wynajem</p><p>{chatSafetyNotice} {restrictChatBeforePayment(convo.booking) && <strong>{chatPrepaymentNotice}</strong>}</p>
      </aside>}
      <ChatMessagesPane key={id} lastMessageId={convo.messages.at(-1)?.id}>
        {convo.messages.length === 0 && !isClosed && (
          <div className="py-14 text-center">
            <p className="font-semibold text-gray-900">Rozpocznij rozmowę</p>
            <p className="mt-1 text-sm text-gray-600">{convo.booking ? "Napisz wiadomość dotyczącą tej rezerwacji." : "Napisz wiadomość dotyczącą tego przedmiotu."}</p>
          </div>
        )}

        {convo.messages.map((m, index) => {
          const mine = m.senderId === userId;
          const messageDay = m.createdAt.toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" });
          const previousDay = index > 0 ? convo.messages[index - 1].createdAt.toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" }) : null;
          const stamp = formatChatDateTime(m.createdAt);

          return (
            <div key={m.id} className="space-y-2">
              {messageDay !== previousDay && <div className="flex items-center gap-3 py-1 text-xs text-gray-500">
                <span className="h-px flex-1 bg-gray-200" />
                <span>{m.createdAt.toLocaleDateString("pl-PL", { timeZone: "Europe/Warsaw", day: "numeric", month: "long", year: "numeric" })}</span>
                <span className="h-px flex-1 bg-gray-200" />
              </div>}
              <div className={`flex items-end gap-2 ${mine ? "justify-end" : "justify-start"}`}>
                {!mine && <span aria-hidden="true" className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-violet-100 text-xs font-bold text-violet-700">{m.sender.name?.trim().charAt(0).toUpperCase() || "?"}</span>}
                <div className={`max-w-[85%] break-words rounded-2xl px-3 py-2 shadow-sm lg:px-4 lg:py-3 sm:max-w-[75%] ${mine ? "rounded-br-sm bg-violet-700 text-white" : "rounded-bl-sm border border-gray-200 bg-white text-gray-900"}`}>
                  <p className="sr-only">
                    {mine ? "Ty" : m.sender.name ?? "Użytkownik"}
                  </p>
                  <p className="whitespace-pre-wrap text-sm leading-relaxed">{m.text}</p>
                  <p className={`mt-1 text-right text-[10px] ${mine ? "text-violet-100" : "text-gray-500"}`}>{stamp}</p>
                </div>
              </div>
            </div>
          );
        })}
      </ChatMessagesPane>

      <SendMessageForm conversationId={id} isClosed={isClosed} restrictBeforePayment={restrictChatBeforePayment(convo.booking)} />
    </div>
    </ChatShell>
  );
}
