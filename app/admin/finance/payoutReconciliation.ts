import type Stripe from "stripe";

export const payoutStatuses = ["pending", "in_transit", "paid", "failed", "canceled"] as const;
export const payoutPageSize = 25;
const payoutLimit = 500;
const movementLimit = 250;

export function stripeId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id;
}

export async function listAdminBankPayouts(stripe: Stripe, account: string | null, days: number | null, status: string) {
  try {
    const payouts = await stripe.payouts.list({
      limit: 100,
      expand: ["data.destination"],
      ...(days === null ? {} : { created: { gte: Math.floor(Date.now() / 1000) - days * 86400 } }),
    }, account ? { stripeAccount: account } : undefined).autoPagingToArray({ limit: payoutLimit + 1 });
    if (payouts.some(row => row.livemode !== false)) return null;
    return {
      complete: payouts.length <= payoutLimit,
      rows: payouts.slice(0, payoutLimit).filter(row => row.type === "bank_account" && (!status || row.status === status)),
    };
  } catch {
    return null;
  }
}

export function payoutTotals(payouts: Pick<Stripe.Payout, "status" | "currency" | "amount" | "original_payout">[]) {
  const groups = new Map<string, { status: string; currency: string; amount: number; count: number }>();
  for (const payout of payouts) {
    if (payout.original_payout) continue;
    const key = `${payout.status}:${payout.currency}`;
    const group = groups.get(key) ?? { status: payout.status, currency: payout.currency, amount: 0, count: 0 };
    group.amount += payout.amount;
    group.count++;
    groups.set(key, group);
  }
  return [...groups.values()];
}

export async function readAdminPendingBalance(stripe: Stripe, account: string | null) {
  const options = account ? { stripeAccount: account } : undefined;
  const balance = await stripe.balance.retrieve({}, options).catch(() => null);
  if (balance?.livemode !== false) return null;
  const negative = balance.pending.filter(row => row.amount < 0);
  if (!negative.length) return { amounts: balance.pending, breakdown: [] };
  const ledger = await stripe.balanceTransactions.list({ limit: 100 }, options)
    .autoPagingToArray({ limit: payoutLimit + 1 }).catch(() => null);
  return {
    amounts: balance.pending,
    breakdown: negative.map(amount => {
      const entries = ledger?.filter(row => row.status === "pending" && row.currency === amount.currency);
      const reconciled = ledger && ledger.length <= payoutLimit && entries?.reduce((sum, row) => sum + row.net, 0) === amount.amount;
      return { currency: amount.currency, entries: reconciled ? entries : null };
    }),
  };
}

export function maskedPayoutBank(destination: Stripe.Payout["destination"]) {
  if (!destination || typeof destination === "string" || !("last4" in destination) || destination.object !== "bank_account" ||
    !/^\d{4}$/.test(destination.last4)) return null;
  return `•••• ${destination.last4} · ${destination.currency.toUpperCase()}`;
}

export async function readPayoutMovements(stripe: Stripe, account: string | null, payout: Stripe.Payout) {
  const options = account ? { stripeAccount: account } : undefined;
  const debitId = stripeId(payout.balance_transaction);
  const returnId = stripeId(payout.failure_balance_transaction);
  const hasReversal = Boolean(payout.original_payout || payout.reversed_by);
  const eligible = payout.automatic && payout.reconciliation_status === "completed" &&
    payout.status !== "failed" && payout.status !== "canceled" && !hasReversal;
  const [funding, returned] = await Promise.allSettled([
    eligible ? stripe.balanceTransactions.list({
      payout: payout.id, limit: 100, expand: ["data.source"],
    }, options).autoPagingToArray({ limit: movementLimit + 1 }) : null,
    returnId ? stripe.balanceTransactions.retrieve(returnId, {}, options) : null,
  ]);
  const rows = funding.status === "fulfilled" ? funding.value : null;
  const returnRow = returned.status === "fulfilled" ? returned.value : null;
  const returnConfirmed = returnRow && returnRow.id === returnId && returnRow.currency === payout.currency &&
    Number.isSafeInteger(returnRow.net) && returnRow.net > 0 && returnRow.net === returnRow.amount - returnRow.fee &&
    ["payout_cancel", "payout_failure"].includes(returnRow.type) &&
    stripeId(returnRow.source) === payout.id && ["pending", "available"].includes(returnRow.status);
  const debit = rows?.find(row => row.id === debitId) ??
    (debitId ? await stripe.balanceTransactions.retrieve(debitId, {}, options).catch(() => null) : null);
  const verifiedDebit = debit && debit.id === debitId && debit.currency === payout.currency &&
    debit.type === "payout" && stripeId(debit.source) === payout.id && debit.net === -payout.amount ? debit : null;
  const sources = rows?.filter(row => row.id !== debitId) ?? [];
  const net = sources.reduce((sum, row) => sum + row.net, 0);
  const comparable = rows && rows.length <= movementLimit && new Set(rows.map(row => row.id)).size === rows.length &&
    rows.every(row => row.currency === payout.currency && Number.isSafeInteger(row.net) && Number.isSafeInteger(row.fee) && row.net === row.amount - row.fee) &&
    sources.every(row => !["payout", "payout_failure", "payout_cancel"].includes(row.type));
  const gap = comparable ? payout.amount - net : null;
  const matches = comparable && gap === 0 && verifiedDebit;
  return {
    returned: returnConfirmed ? returnRow : null,
    returnUnverified: Boolean(returnId && !returnConfirmed),
    debit: verifiedDebit,
    rows: sources.slice(0, movementLimit),
    gap,
    state: matches ? "matched" as const : !eligible ? "not_supported" as const :
      funding.status === "rejected" || !rows || rows.length > movementLimit ? "unavailable" as const : "mismatch" as const,
  };
}

export const payoutBookingSelect = {
  bookingNumber: true, ownerTransferId: true, depositTransferId: true,
  paymentRef: true, depositPaymentIntentId: true, depositChargeId: true, depositRefundId: true,
} satisfies import("@prisma/client").Prisma.BookingSelect;
export type PayoutBooking = import("@prisma/client").Prisma.BookingGetPayload<{ select: typeof payoutBookingSelect }>;

export function payoutBookingReferences(row: Stripe.BalanceTransaction, owner: boolean) {
  const source = row.source;
  const transferId = source && typeof source === "object" && source.object === "charge"
    ? stripeId(source.source_transfer) : undefined;
  if (owner) return transferId && ["payment", "charge"].includes(row.type) ? [transferId] : [];
  const id = stripeId(source);
  const intent = source && typeof source === "object" && source.object === "charge" ? stripeId(source.payment_intent) : undefined;
  return ["charge", "payment", "refund", "payment_refund", "transfer"].includes(row.type)
    ? [id, intent].filter((ref): ref is string => Boolean(ref)) : [];
}

export function payoutRowBooking(row: Stripe.BalanceTransaction, bookings: PayoutBooking[], owner: boolean) {
  const refs = payoutBookingReferences(row, owner);
  const matches = bookings.filter(booking => [
    booking.ownerTransferId, booking.depositTransferId, ...(!owner ? [
      booking.paymentRef, booking.depositPaymentIntentId, booking.depositChargeId, booking.depositRefundId,
    ] : []),
  ].some(ref => ref && refs.includes(ref)));
  return matches.length === 1 ? matches[0].bookingNumber : null;
}

export function isBookingMovement(type: string) {
  return ["payment", "charge", "refund", "payment_refund", "transfer", "transfer_refund", "payment_reversal"].includes(type);
}

export function movementLabel(row: Stripe.BalanceTransaction) {
  if (row.reporting_category.includes("reversal") || /reversal|transfer_refund|transfer_cancel/.test(row.type)) return "Cofnięcie operacji";
  if (row.type === "stripe_fee" || row.type === "stripe_fx_fee") return "Opłata Stripe";
  if (row.type === "adjustment") return "Korekta";
  if (isBookingMovement(row.type)) return "Ruch środków";
  return "Inny ruch salda";
}
