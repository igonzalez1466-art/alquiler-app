import type { Prisma } from "@prisma/client";
import type Stripe from "stripe";
import { stripeDisputeIsOpen } from "@/app/lib/stripeDisputeStatus";
import { readRenterCancellation } from "@/app/lib/renterCancellationPolicy";

export const treasuryBookingSelect = {
  id: true, paymentRef: true, paymentStatus: true, paidAt: true, rentAmountCents: true,
  rentRefundedCents: true, rentSettlement: true, settlementCompletedAt: true,
  ownerTransferId: true, ownerTransferCents: true, depositCents: true, depositStatus: true,
  renterCancellation: true, settlementLegacyReview: true, settlementDecision: true,
  stripeDisputes: { select: { id: true, status: true } },
  incidents: { select: { stage: true, status: true, refundCents: true } },
  settlementOperations: { select: { kind: true, status: true, amount: true, params: true, stripeId: true } },
} satisfies Prisma.BookingSelect;

type Booking = Prisma.BookingGetPayload<{ select: typeof treasuryBookingSelect }>;
type ProviderRows = {
  charges: Pick<Stripe.Charge, "id" | "payment_intent" | "metadata" | "currency" | "status" | "captured" | "amount_captured" | "amount_refunded">[];
  refunds: Pick<Stripe.Refund, "id" | "charge" | "status" | "amount" | "currency">[];
  transfers: Pick<Stripe.Transfer, "id" | "source_transaction" | "metadata" | "amount" | "amount_reversed" | "currency">[];
  disputes: Pick<Stripe.Dispute, "id" | "charge" | "amount" | "currency" | "status" | "balance_transactions">[];
  movements: (Pick<Stripe.BalanceTransaction, "id" | "type" | "source" | "currency" | "net" | "status"> &
    Partial<Pick<Stripe.BalanceTransaction, "amount" | "fee">>)[];
};
type Balance = Pick<Stripe.Balance, "available" | "pending" | "livemode">;
const limit = 1000;

export async function readStripeTreasury(stripe: Stripe): Promise<ProviderRows | null> {
  const [charges, refunds, transfers, disputes, movements] = await Promise.all([
    stripe.charges.list({ limit: 100 }).autoPagingToArray({ limit: limit + 1 }),
    stripe.refunds.list({ limit: 100 }).autoPagingToArray({ limit: limit + 1 }),
    stripe.transfers.list({ limit: 100 }).autoPagingToArray({ limit: limit + 1 }),
    stripe.disputes.list({ limit: 100 }).autoPagingToArray({ limit: limit + 1 }),
    stripe.balanceTransactions.list({ limit: 100 }).autoPagingToArray({ limit: limit + 1 }),
  ]);
  if ([charges, refunds, transfers, disputes, movements].some(rows => rows.length > limit ||
      rows.some(row => "livemode" in row && row.livemode === true))) return null;
  return { charges, refunds, transfers, disputes, movements };
}

function objectId(value: string | { id: string } | null) {
  return typeof value === "string" ? value : value?.id;
}

function cents(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function field(value: unknown, key: string): number | undefined {
  return value && typeof value === "object" && key in value
    ? cents((value as Record<string, unknown>)[key])
    : undefined;
}

const unknownStripe = "Brak pełnych danych Stripe TEST do uzgodnienia operacji.";
const unknownBooking = "Nie udało się uzgodnić wszystkich rezerwacji z operacjami Stripe.";
const unknownMovement = "Pozostały operacje finansowe o niepotwierdzonym wyniku lub kwocie.";
const operationMismatch = "Dziennik operacji nie jest zgodny z danymi Stripe.";
const unknownLegacy = "Nie udało się uzgodnić historycznych kaucji lub rozliczeń.";
const unknownCurrency = "Występują środki lub operacje w innej walucie niż PLN.";
const unmatchedMovement = "W Stripe są nieuzgodnione ruchy środków.";
const incompleteDispute = "Brak pełnych danych o kwocie, opłatach lub dostępności środków związanych ze sporem.";

export function treasurySummary(balance: Balance | null, bookings: Booking[] | null, provider: ProviderRows | null) {
  const testBalance = balance?.livemode === false ? balance : null;
  const available = testBalance ? testBalance.available.find(row => row.currency === "pln")?.amount ?? 0 : null;
  const pending = testBalance ? testBalance.pending.find(row => row.currency === "pln")?.amount ?? 0 : null;
  if (!bookings || !provider || !Array.isArray(provider.movements)) return {
    available, pending, details: null, surplus: null,
    issues: [unknownStripe, ...(!bookings ? ["Brak pełnych danych rezerwacji."] : [])],
  };

  const issues = new Set<string>();
  if (!testBalance) issues.add(unknownStripe);
  if (testBalance && [...testBalance.available, ...testBalance.pending].some(row => row.currency !== "pln" && row.amount !== 0)) issues.add(unknownCurrency);
  const details = {
    held: 0, pendingRefunds: 0, pendingTransfers: 0, disputeExposure: 0,
    wonDisputePrincipal: 0, lostDisputePrincipal: 0,
    disputedPrincipal: 0, disputeFees: 0, disputePendingNet: 0, disputeAvailableNet: 0,
    unresolved: 0, unresolvedAmount: 0, earnedFees: 0, reserve: 0,
  };
  const byIntent = new Map(bookings.filter(b => b.paymentRef).map(b => [b.paymentRef, b.id]));
  const bookingsById = new Map(bookings.map(b => [b.id, b]));
  const chargeBookings = new Map<string, string>();
  for (const charge of provider.charges) {
    const refBooking = byIntent.get(objectId(charge.payment_intent) ?? null);
    const metadataBooking = charge.metadata.bookingId;
    if (refBooking && metadataBooking && refBooking !== metadataBooking) issues.add(unknownBooking);
    const bookingId = refBooking ?? metadataBooking;
    if (charge.captured && charge.amount_captured > 0) {
      if (bookingId && bookingsById.has(bookingId) && charge.status === "succeeded") chargeBookings.set(charge.id, bookingId);
      else issues.add(unknownBooking);
    }
  }

  const pendingRefund = (refund: ProviderRows["refunds"][number]) => refund.status === "pending" || refund.status === "requires_action";
  const activeDispute = (dispute: ProviderRows["disputes"][number]) => stripeDisputeIsOpen(dispute.status);
  const reconciledSources = new Set(chargeBookings.keys());
  const disputeMovementIds = new Set<string>();
  for (const refund of provider.refunds) {
    if (chargeBookings.has(objectId(refund.charge) ?? "")) reconciledSources.add(refund.id);
    else if (refund.amount > 0 && refund.status !== "canceled" && refund.status !== "failed") issues.add(unmatchedMovement);
  }
  for (const dispute of provider.disputes) {
    if (chargeBookings.has(objectId(dispute.charge) ?? "")) {
      for (const row of dispute.balance_transactions ?? []) disputeMovementIds.add(row.id);
    } else if (dispute.amount > 0) issues.add(unmatchedMovement);
  }
  for (const transfer of provider.transfers) {
    const linkedBooking = chargeBookings.get(objectId(transfer.source_transaction) ?? "");
    if (!linkedBooking || (transfer.metadata.bookingId && linkedBooking !== transfer.metadata.bookingId)) issues.add(unmatchedMovement);
    else reconciledSources.add(transfer.id);
  }
  const sourceMovementTypes = new Set(["charge", "payment", "refund", "payment_refund", "transfer"]);
  const movementById = new Map(provider.movements.map(row => [row.id, row]));
  for (const row of provider.movements) {
    if (!Number.isSafeInteger(row.net) || !["available", "pending"].includes(row.status)) {
      issues.add(unmatchedMovement);
    } else if (row.net !== 0 && row.currency !== "pln") {
      issues.add(unknownCurrency);
    } else if (row.net !== 0 && !disputeMovementIds.has(row.id)) {
      const booked = sourceMovementTypes.has(row.type) && reconciledSources.has(objectId(row.source) ?? "");
      const postedFee = row.type === "stripe_fee" && row.status === "available";
      if ((!booked && !postedFee) || (booked && row.status === "pending" && row.net < 0)) issues.add(unmatchedMovement);
    }
  }

  for (const booking of bookings) {
    const charges = provider.charges.filter(c => chargeBookings.get(c.id) === booking.id && c.status === "succeeded" && c.captured && c.amount_captured > 0);
    const chargeIds = new Set(charges.map(c => c.id));
    const refunds = provider.refunds.filter(r => chargeIds.has(objectId(r.charge) ?? ""));
    const transfers = provider.transfers.filter(t => chargeIds.has(objectId(t.source_transaction) ?? "") || t.id === booking.ownerTransferId);
    const disputes = provider.disputes.filter(d => chargeIds.has(objectId(d.charge) ?? ""));
    if ([...charges, ...refunds, ...transfers, ...disputes].some(row => row.currency !== "pln")) {
      issues.add(unknownCurrency);
      continue;
    }

    const captured = charges.reduce((sum, row) => sum + row.amount_captured, 0);
    const refunded = refunds.filter(r => r.status === "succeeded").reduce((sum, row) => sum + row.amount, 0);
    const transferred = transfers.reduce((sum, row) => sum + row.amount - row.amount_reversed, 0);
    const hasMoney = captured > 0 || booking.paidAt || ["PAID", "REFUNDED"].includes(booking.paymentStatus);
    const bookingMismatch = (hasMoney && (!booking.paymentRef || charges.length !== 1 || captured !== booking.rentAmountCents ||
      charges.some(charge => objectId(charge.payment_intent) !== booking.paymentRef))) ||
      refunded !== booking.rentRefundedCents || transferred !== (booking.ownerTransferCents ?? 0) ||
      (captured > 0 && !["PAID", "REFUNDED"].includes(booking.paymentStatus)) ||
      (transferred > 0 && (!booking.ownerTransferId || transfers.length !== 1 || transfers[0].id !== booking.ownerTransferId)) ||
      (booking.ownerTransferId && !transfers.some(t => t.id === booking.ownerTransferId)) ||
      transfers.some(t => !chargeIds.has(objectId(t.source_transaction) ?? "") || t.amount_reversed > 0) ||
      charges.some(c => c.amount_refunded !== refunded);
    if (bookingMismatch) issues.add(unknownBooking);
    const legacy = (hasMoney && ((booking.depositCents ?? 0) > 0 || booking.depositStatus !== "NONE")) ||
      booking.settlementLegacyReview || booking.settlementDecision;
    if (legacy) issues.add(unknownLegacy);
    for (const dispute of disputes) {
      if (dispute.status === "won") details.wonDisputePrincipal += dispute.amount;
      if (dispute.status === "lost") {
        details.lostDisputePrincipal += dispute.amount;
        issues.add(unknownMovement);
      }
    }
    for (const saved of booking.stripeDisputes ?? []) {
      if (!disputes.some(dispute => dispute.id === saved.id && dispute.status === saved.status)) issues.add(incompleteDispute);
    }

    const remaining = Math.max(0, captured - refunded - transferred);
    if (captured < refunded + transferred) issues.add(operationMismatch);
    const held = booking.settlementCompletedAt ? 0 : remaining;
    const fee = field(booking.rentSettlement, "fee");
    if (booking.settlementCompletedAt && remaining > 0) {
      if (fee !== remaining || field(booking.rentSettlement, "refund") !== refunded || field(booking.rentSettlement, "payout") !== transferred) {
        issues.add(operationMismatch);
      } else if (!bookingMismatch && !legacy) {
        details.earnedFees += fee;
      }
    }

    const cancellation = readRenterCancellation(booking.renterCancellation);
    const cancellationRefund = cancellation && ["PENDING", "FAILED"].includes(cancellation.status) ? cancellation.amountCents : 0;
    const acceptedRefund = booking.incidents.find(i => i.stage === "DELIVERY" && i.status === "AGREEMENT_REACHED");
    if (acceptedRefund && cents(acceptedRefund.refundCents) === undefined) issues.add(unknownMovement);
    if (cancellation?.status === "FAILED") issues.add(unknownMovement);
    let refundDue = Math.max(0, cancellationRefund, (acceptedRefund?.refundCents ?? 0) - refunded,
      (field(booking.rentSettlement, "refund") ?? 0) - refunded,
      refunds.filter(pendingRefund).reduce((sum, row) => sum + row.amount, 0));
    let transferDue = Math.max(0, (field(booking.rentSettlement, "payout") ?? 0) - transferred);
    for (const operation of booking.settlementOperations) {
      const refund = operation.kind === "refund";
      const amount = cents(operation.amount) ?? field(operation.params, "amount");
      const registeredRefund = refunds.find(r => r.id === operation.stripeId);
      const registeredTransfer = transfers.find(t => t.id === operation.stripeId);
      const registered = refund ? registeredRefund : registeredTransfer;
      if (!["refund", "rent"].includes(operation.kind) || amount === undefined) {
        issues.add(unknownMovement);
        details.unresolved++;
        details.unresolvedAmount += amount ?? 0;
        continue;
      }
      if (operation.status === "SUCCEEDED" && registered?.amount === amount &&
        (!refund || registeredRefund?.status === "succeeded")) continue;
      if (!["READY", "RETRYABLE"].includes(operation.status) &&
        !(registeredRefund && pendingRefund(registeredRefund) && registeredRefund.amount === amount)) {
        details.unresolved++;
        details.unresolvedAmount += amount;
        issues.add(unknownMovement);
      }
      if (refund) refundDue = Math.max(refundDue, amount);
      else transferDue = Math.max(transferDue, amount);
    }

    const openDisputes = disputes.filter(activeDispute);
    const disputeExposure = openDisputes.reduce((sum, d) => sum + d.amount, 0);
    let disputeNotDebited = 0;
    let pendingDisputeFees = 0;
    for (const dispute of openDisputes) {
      details.disputedPrincipal += dispute.amount;
      let postedPrincipal = 0;
      let pendingPrincipal = 0;
      if (!dispute.balance_transactions?.length) issues.add(incompleteDispute);
      for (const row of dispute.balance_transactions ?? []) {
        const ledgerRow = movementById.get(row.id);
        if (row.currency !== "pln" || ![row.amount, row.fee, row.net].every(Number.isSafeInteger) ||
          row.net !== row.amount - row.fee || !["available", "pending"].includes(row.status) ||
          ledgerRow?.currency !== row.currency || ledgerRow.net !== row.net || ledgerRow.status !== row.status) {
          issues.add(incompleteDispute);
          continue;
        }
        details.disputeFees += row.fee;
        if (row.status === "available") {
          postedPrincipal -= row.amount;
          details.disputeAvailableNet += row.net;
        } else {
          details.disputePendingNet += row.net;
          pendingPrincipal += Math.max(0, -row.amount);
          pendingDisputeFees += Math.max(0, row.fee);
        }
      }
      const outstanding = Math.max(0, dispute.amount - Math.max(0, postedPrincipal));
      disputeNotDebited += Math.max(outstanding, pendingPrincipal);
    }
    details.held += held;
    details.pendingRefunds += refundDue;
    details.pendingTransfers += transferDue;
    const openCase = booking.incidents.some(i => i.status !== "RESOLVED");
    details.disputeExposure += Math.max(disputeExposure, openCase ? remaining : 0);
    if (openCase && captured > 0) issues.add(unknownMovement);
    if (disputeNotDebited > 0 && refundDue + transferDue > 0 && held < disputeNotDebited + refundDue + transferDue) {
      issues.add(unknownMovement);
    }
    // The full unallocated rental covers its refund/transfer commitments and overlapping dispute exposure.
    // A verified, already debited dispute must not be reserved again against the available balance.
    details.reserve += Math.max(held, refundDue + transferDue, disputeNotDebited) + pendingDisputeFees;
  }
  return {
    available, pending, details, issues: [...issues],
    surplus: available === null || issues.size ? null : Math.max(0, available - details.reserve),
  };
}
