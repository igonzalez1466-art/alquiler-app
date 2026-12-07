import type Stripe from "stripe";
import type { Prisma } from "@prisma/client";
import { stripeEventMode } from "@/app/lib/stripeEventScope";
import { settlementAllowedDisputeStatuses } from "@/app/lib/stripeDisputeStatus";

export async function assertRentalDisputeAllowsSettlement(
  db: Pick<Prisma.TransactionClient, "stripeDispute">,
  bookingId: string,
) {
  if (!stripeEventMode()) return;
  const blocked = await db.stripeDispute.findFirst({
    where: { bookingId, status: { notIn: settlementAllowedDisputeStatuses } },
    select: { id: true },
  });
  if (blocked) throw new Error("Spór Stripe wstrzymuje rozliczenie najmu.");
}

export async function stripeChargeBlocksRentalSettlement(stripe: Stripe, charge: Stripe.Charge) {
  if (!charge.disputed) return false;
  const mode = stripeEventMode();
  // Passive LIVE ingestion does not authorize releasing disputed funds.
  if (!mode || mode.live || charge.livemode !== mode.live) return true;
  const disputes = await stripe.disputes.list({ charge: charge.id, limit: 100 });
  return disputes.has_more || !disputes.data.length || disputes.data.some(
    dispute => dispute.livemode !== mode.live || !settlementAllowedDisputeStatuses.includes(dispute.status),
  );
}
