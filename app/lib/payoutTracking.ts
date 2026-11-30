import type { Prisma, PrismaClient, StripePayoutSnapshot } from "@prisma/client";

type TrackingScope = { stripeAccountId: string; connected: true } | { connected: false };
export type TrackedPayout = Pick<StripePayoutSnapshot, "payoutId" | "amount" | "currency" | "status" | "failureCode" | "createdAt" | "arrivalAt" | "observedAt">;

export async function readTrackedPayouts(
  prisma: PrismaClient, scope: TrackingScope, payoutIds?: string[],
): Promise<TrackedPayout[] | null> {
  if (payoutIds?.length === 0) return [];
  try {
    const where: Prisma.StripePayoutSnapshotWhereInput = { ...scope, type: "bank_account" };
    const select = {
      payoutId: true, amount: true, currency: true, status: true, failureCode: true, createdAt: true, arrivalAt: true, observedAt: true,
    } as const;
    return await prisma.stripePayoutSnapshot.findMany({
      where: payoutIds ? { ...where, payoutId: { in: payoutIds } } : where, select,
      orderBy: [{ createdAt: "desc" }, { payoutId: "desc" }], take: payoutIds ? payoutIds.length : 25,
    });
  } catch {
    return null;
  }
}

export function payoutTrackingDifferences(local: TrackedPayout, current: {
  status: string; amount: number; currency: string; created: number; arrival: number; failureCode: string | null;
}) {
  return [
    local.status !== current.status ? "status" : null,
    local.amount !== current.amount || local.currency !== current.currency ? "kwota lub waluta" : null,
    local.createdAt.getTime() !== current.created * 1000 ? "data zlecenia" : null,
    (local.arrivalAt?.getTime() ?? 0) !== Math.max(current.arrival, 0) * 1000 ? "data wpływu" : null,
    local.failureCode !== current.failureCode ? "powód niepowodzenia" : null,
  ].filter(Boolean);
}
