import { publicIdentityVerified } from "@/app/lib/identityVerification";
import { verifiedPhone } from "@/app/lib/phoneVerification";
import type { Prisma } from "@prisma/client";

export function publicProfileVerification(user: Parameters<typeof publicIdentityVerified>[0] & {
  emailVerified: Date | null; phone?: string | null; phoneVerifiedAt?: Date | null;
}) {
  const identity = publicIdentityVerified(user);
  const phone = !!verifiedPhone(user);
  const email = !!user.emailVerified;
  return { identity, phone, email, verified: identity && phone && email };
}

export const publicProfileListings = (id: string): Prisma.ListingWhereInput => ({
  userId: id, available: true, isDraft: false, moderationBlockedAt: null,
  user: { marketplaceSuspendedAt: null },
});

export const completedProfileRentals = (now: Date): Prisma.BookingWhereInput => ({
  status: "CONFIRMED", paymentStatus: "PAID", paidAt: { not: null },
  endDate: { lt: now }, returnConfirmationStatus: { in: ["CONFIRMED", "AUTO_CONFIRMED"] },
  settlementCompletedAt: { not: null },
});
