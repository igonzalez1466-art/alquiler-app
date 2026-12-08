import { Prisma } from "@prisma/client";
import { prisma } from "@/app/lib/prisma";

export const MODERATED_LISTING = "Ogłoszenie zostało zablokowane przez moderację.";
export const MARKETPLACE_SUSPENDED = "Konto ma ograniczony dostęp do publikowania i nowych rezerwacji.";

export class MarketplaceSuspendedError extends Error {
  constructor() { super(MARKETPLACE_SUSPENDED); }
}

export function moderationReason(formData: FormData) {
  const reason = formData.get("reason");
  if (typeof reason !== "string" || !reason.trim() || reason.trim().length > 1000) {
    throw new Error("Podaj powód moderacji (maksymalnie 1000 znaków).");
  }
  return reason.trim();
}

// Use only for NEW activity. Booking participants keep access to their existing reservations.
export async function assertMarketplaceAccountsActive(tx: Prisma.TransactionClient, ...userIds: string[]) {
  const ids = [...new Set(userIds)];
  const accounts = await tx.$queryRaw<{ marketplaceSuspendedAt: Date | null }[]>`
    SELECT "marketplaceSuspendedAt" FROM "User" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR SHARE
  `;
  if (accounts.length !== ids.length || accounts.some(account => account.marketplaceSuspendedAt)) {
    throw new MarketplaceSuspendedError();
  }
}

export async function createMarketplaceListing(data: Prisma.ListingUncheckedCreateInput, isDraft: boolean) {
  const listing = { ...data, available: !isDraft, isDraft };
  if (isDraft) return prisma.listing.create({ data: listing });
  return prisma.$transaction(async tx => {
    await assertMarketplaceAccountsActive(tx, data.userId);
    return tx.listing.create({ data: listing });
  });
}
