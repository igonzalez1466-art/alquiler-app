import type Stripe from "stripe";
import { prisma } from "@/app/lib/prisma";
import { sendMail } from "@/app/lib/mailer";
import { stripeEventMatchesScope, stripeEventMode } from "@/app/lib/stripeEventScope";
import { stripeDisputeIsOpen } from "@/app/lib/stripeDisputeStatus";

function objectId(value: string | { id: string } | null) {
  return typeof value === "string" ? value : value?.id;
}

export async function recordStripeDispute(stripe: Stripe, event: Stripe.Event) {
  const mode = stripeEventMode();
  if (!mode || !stripeEventMatchesScope(event, mode.live) || !event.type.startsWith("charge.dispute.")) return;
  const supplied = event.data.object as Stripe.Dispute;
  if (supplied.object !== "dispute" || supplied.livemode !== mode.live) throw new Error("Unverified dispute event");
  const chargeId = objectId(supplied.charge);
  if (!chargeId) return;
  const charge = await stripe.charges.retrieve(chargeId);
  const paymentIntentId = objectId(charge.payment_intent);
  if (charge.id !== chargeId || charge.livemode !== mode.live) throw new Error("Unverified dispute charge");
  if (!paymentIntentId || charge.currency !== "pln") return;

  const booking = await prisma.$transaction(async tx => {
    const matches = await tx.booking.findMany({ where: { paymentRef: paymentIntentId }, take: 2, select: { id: true } });
    if (matches.length !== 1) return null;
    const bookingId = matches[0].id;
    if (charge.metadata.bookingId && charge.metadata.bookingId !== bookingId) return null;
    await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`;
    const current = await tx.booking.findUnique({ where: { id: bookingId }, select: {
      id: true, bookingNumber: true, paymentRef: true, depositPaymentIntentId: true, depositChargeId: true, rentAmountCents: true,
    } });
    if (!current || current.paymentRef !== paymentIntentId || current.depositPaymentIntentId === paymentIntentId ||
      current.depositChargeId === chargeId || current.rentAmountCents !== charge.amount_captured) return null;

    // Stripe can deliver events out of order. Read the current object under the booking lock.
    const dispute = await stripe.disputes.retrieve(supplied.id);
    if (dispute.id !== supplied.id || dispute.livemode !== mode.live || objectId(dispute.charge) !== chargeId ||
      dispute.currency !== charge.currency || dispute.amount <= 0 || dispute.amount > charge.amount_captured) {
      throw new Error("Stripe dispute does not match the rental charge");
    }
    const existing = await tx.stripeDispute.findUnique({ where: { id: dispute.id } });
    if (existing && (existing.bookingId !== current.id || existing.chargeId !== chargeId ||
      existing.paymentIntentId !== paymentIntentId)) throw new Error("Stripe dispute booking mismatch");
    const openedAt = new Date(dispute.created * 1000);
    const eventAt = new Date(event.created * 1000);
    const latestEventAt = existing && existing.latestEventAt > eventAt ? existing.latestEventAt : eventAt;
    const closedAt = stripeDisputeIsOpen(dispute.status) ? null
      : event.type === "charge.dispute.closed" ? eventAt : existing?.closedAt ?? null;
    const evidenceDue = dispute.evidence_details?.due_by;
    const snapshot = {
      amountCents: dispute.amount, currency: dispute.currency, reason: dispute.reason, status: dispute.status,
      openedAt, latestEventAt, closedAt, responseDueAt: evidenceDue ? new Date(evidenceDue * 1000) : null,
    };
    await tx.stripeDispute.upsert({
      where: { id: dispute.id },
      create: { id: dispute.id, bookingId: current.id, chargeId, paymentIntentId, ...snapshot },
      update: snapshot,
    });
    if (!existing && !mode.live) {
      const admins = await tx.user.findMany({ where: { role: "ADMIN", email: { not: null } }, select: { email: true } });
      const recipients = [...new Set(admins.flatMap(admin => admin.email ? [admin.email.trim().toLowerCase()] : []).filter(Boolean))];
      if (recipients.length) await tx.stripeDisputeNotice.createMany({
        data: recipients.map(recipient => ({ disputeId: dispute.id, recipient })), skipDuplicates: true,
      });
    }
    return current;
  }, { timeout: 15000 });
  if (!booking || mode.live) return;

  const notices = await prisma.stripeDisputeNotice.findMany({ where: { disputeId: supplied.id, attemptedAt: null } });
  for (const notice of notices) {
    const claimed = await prisma.stripeDisputeNotice.updateMany({
      where: { id: notice.id, attemptedAt: null }, data: { attemptedAt: new Date() },
    });
    if (!claimed.count) continue;
    const url = "https://stagingmojaszafa.eu/admin/incidents#stripe-disputes";
    const subject = `Spór Stripe TEST · rezerwacja #${booking.bookingNumber}`;
    try {
      await sendMail({ to: notice.recipient, subject, text: `${subject}. Szczegóły: ${url}`, html: `<p>${subject}</p><p><a href="${url}">Otwórz panel administracyjny</a></p>` });
    } catch (error) {
      await prisma.stripeDisputeNotice.update({ where: { id: notice.id }, data: { failedAt: new Date() } });
      console.error("[STRIPE DISPUTE] Admin email failed", supplied.id, error instanceof Error ? error.name : "unknown");
      continue;
    }
    await prisma.stripeDisputeNotice.update({ where: { id: notice.id }, data: { sentAt: new Date() } });
  }
}
