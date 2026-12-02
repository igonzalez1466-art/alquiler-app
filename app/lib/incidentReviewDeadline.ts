import type { Prisma } from "@prisma/client";

export const REVIEW_DAY = 24 * 60 * 60 * 1000;
export async function beginIncidentReview(tx: Prisma.TransactionClient, incidentId: string, now: Date) {
  // First escalation is immutable even if a new proposal changes the user turn.
  await tx.incident.updateMany({ where: { id: incidentId, reviewStartedAt: null, acceptedAt: null, status: { in: ["OPEN", "AWAITING_OWNER", "AWAITING_RENTER", "ESCALATED"] } }, data: { reviewStartedAt: now, reviewDueAt: new Date(now.getTime() + 7 * REVIEW_DAY) } });
}
