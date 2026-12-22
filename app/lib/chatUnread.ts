import { prisma } from "@/app/lib/prisma";

type ChatParticipant = {
  id: string;
  buyerId: string;
  sellerId: string;
  buyerLastReadAt: Date | null;
  sellerLastReadAt: Date | null;
};

export async function countChatUnread(userId: string, conversation: ChatParticipant): Promise<number> {
  const isBuyer = conversation.buyerId === userId;
  if (!isBuyer && conversation.sellerId !== userId) return 0;
  const lastRead = isBuyer ? conversation.buyerLastReadAt : conversation.sellerLastReadAt;
  return prisma.message.count({
    where: {
      conversationId: conversation.id,
      senderId: isBuyer ? conversation.sellerId : conversation.buyerId,
      ...(lastRead ? { createdAt: { gt: lastRead } } : {}),
    },
  });
}
