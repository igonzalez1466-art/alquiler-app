import { chatBookingSelect, isChatClosed } from "@/app/lib/chatAccess";
import { countChatUnread } from "@/app/lib/chatUnread";
import { prisma } from "@/app/lib/prisma";
import { formatRentalDateRange } from "@/app/lib/rentalCalendarDate";
import { formatChatDateTime } from "@/app/lib/chatDateTime";

export const chatListingSelect = {
  id: true,
  title: true,
  available: true,
  isDraft: true,
  moderationBlockedAt: true,
  user: { select: { marketplaceSuspendedAt: true } },
  images: { select: { url: true }, orderBy: { order: "asc" as const }, take: 1 },
};

export function chatListingPhoto(listing: {
  isDraft: boolean;
  moderationBlockedAt: Date | null;
  user: { marketplaceSuspendedAt: Date | null };
  images: { url: string }[];
}) {
  if (listing.isDraft || listing.moderationBlockedAt || listing.user.marketplaceSuspendedAt) return null;
  return listing.images[0]?.url ?? null;
}

export type ChatInboxItem = {
  id: string;
  name: string;
  title: string;
  photo: string | null;
  context: string;
  preview: string;
  timestamp: string;
  unread: number;
  closed: boolean;
};

export async function getChatInbox(userId: string, activeId?: string): Promise<ChatInboxItem[]> {
  const conversations = await prisma.conversation.findMany({
    where: {
      AND: [
        { OR: [{ buyerId: userId }, { sellerId: userId }] },
        { OR: [{ messages: { some: {} } }, { bookingId: { not: null } }, ...(activeId ? [{ id: activeId }] : [])] },
      ],
    },
    include: {
      listing: { select: chatListingSelect },
      booking: { select: { ...chatBookingSelect, startDate: true, endDate: true } },
      buyer: { select: { id: true, name: true } },
      seller: { select: { id: true, name: true } },
      messages: {
        take: 1,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        include: { sender: { select: { id: true, name: true } } },
      },
    },
  });
  const sorted = conversations.filter(c => c.buyerId === userId || c.sellerId === userId).sort((a, b) =>
    (b.messages[0]?.createdAt ?? b.createdAt).getTime() - (a.messages[0]?.createdAt ?? a.createdAt).getTime()
  );
  return Promise.all(sorted.map(async (c) => {
    const other = userId === c.buyerId ? c.seller : c.buyer;
    const last = c.messages[0];
    return {
      id: c.id,
      name: other?.name?.trim() || "Użytkownik",
      title: c.listing.title,
      photo: chatListingPhoto(c.listing),
      context: c.booking ? `Rezerwacja #${c.booking.bookingNumber} · ${formatRentalDateRange(c.booking.startDate, c.booking.endDate)}` : "Pytanie o przedmiot",
      preview: last ? `${last.senderId === userId ? "Ty" : other?.name ?? "Użytkownik"}: ${last.text}` : "Brak wiadomości",
      timestamp: last ? formatChatDateTime(last.createdAt) : "",
      unread: await countChatUnread(userId, c),
      closed: isChatClosed(c),
    };
  }));
}
