import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type Stripe from "stripe";
import { readStripeTreasury, treasuryBookingSelect, treasurySummary } from "@/app/lib/stripeTreasury";

type Provider = NonNullable<Awaited<ReturnType<typeof readStripeTreasury>>>;
type Treasury = ReturnType<typeof treasurySummary>;
type Movement = Provider["movements"][number];
const limit = 1000;
const unavailable = "Brak pełnych danych Stripe TEST lub Neon STAGING.";
const reconciliation = "Nie uzgodniono opłat, ruchów salda lub wcześniejszych wypłat platformy.";
const reserveRequired = "Brak zatwierdzonej dodatkowej rezerwy bezpieczeństwa PLN.";

function id(value: string | { id: string } | null) {
  return typeof value === "string" ? value : value?.id;
}

export function reserveAmount(value: string | undefined) {
  const parsed = Number(value);
  return value && /^\d+$/.test(value) && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function requestedAmount(value: FormDataEntryValue | null) {
  if (typeof value !== "string" || !/^\d{1,7}([.,]\d{1,2})?$/.test(value.trim())) return null;
  const [whole, fraction = ""] = value.trim().split(/[.,]/);
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return amount > 0 ? amount : null;
}

export function verifiedPayouts(provider: Provider, payouts: Stripe.Payout[]) {
  const excluded = new Set<string>();
  let withdrawn = 0;
  const byId = new Map(provider.movements.map(row => [row.id, row]));
  const valid = payouts.every(payout => {
    if (payout.livemode !== false || payout.currency !== "pln" || !Number.isSafeInteger(payout.amount) || payout.amount <= 0 ||
      payout.original_payout || payout.reversed_by || !["paid", "failed", "canceled"].includes(payout.status)) return false;
    const debit = byId.get(id(payout.balance_transaction) ?? "");
    const returned = byId.get(id(payout.failure_balance_transaction) ?? "");
    if (payout.status === "canceled" && !payout.balance_transaction && !payout.failure_balance_transaction) return true;
    if (!debit || debit.type !== "payout" || debit.currency !== "pln" || id(debit.source) !== payout.id ||
      debit.status !== "available" || debit.amount !== -payout.amount || excluded.has(debit.id)) return false;
    if (payout.status === "paid") {
      if (payout.failure_balance_transaction) return false;
      excluded.add(debit.id);
      withdrawn += payout.amount;
      return true;
    }
    if (!returned || !["payout_failure", "payout_cancel"].includes(returned.type) || returned.currency !== "pln" ||
      returned.status !== "available" || id(returned.source) !== payout.id || returned.amount !== payout.amount ||
      excluded.has(returned.id)) return false;
    excluded.add(debit.id);
    excluded.add(returned.id);
    return true;
  });
  return valid ? { excluded, withdrawn } : null;
}

export function ledgerFees(provider: Provider) {
  const rows = provider.movements;
  if (new Set(rows.map(row => row.id)).size !== rows.length ||
    rows.some(row => row.currency !== "pln" || typeof row.amount !== "number" || typeof row.fee !== "number" ||
      ![row.amount, row.fee, row.net].every(Number.isSafeInteger) || row.net !== row.amount - row.fee)) return null;
  const bySource = new Map<string, Movement[]>();
  for (const row of rows) {
    const source = id(row.source);
    if (source) bySource.set(source, [...(bySource.get(source) ?? []), row]);
  }
  const matches = (source: string, types: string[], amount: number) => {
    const candidates = bySource.get(source)?.filter(row => types.includes(row.type)) ?? [];
    return candidates.length === 1 && candidates[0].amount === amount;
  };
  if (provider.charges.some(row => row.captured && row.amount_captured > 0 && !matches(row.id, ["charge", "payment"], row.amount_captured)) ||
    provider.refunds.some(row => row.status === "succeeded" && !matches(row.id, ["refund", "payment_refund"], -row.amount)) ||
    provider.transfers.some(row => !matches(row.id, ["transfer"], -row.amount))) return null;
  // Charge all confirmed platform processing costs against earned commission. Do not credit fee rebates.
  return rows.reduce((total, row) => total + (row.type === "adjustment" ? 0 :
    row.type === "stripe_fee" ? Math.max(0, -row.net) : Math.max(0, row.fee ?? 0)), 0);
}

export function commissionAdjustments(provider: Provider, manifest: string | undefined) {
  try {
    const approved: unknown = manifest ? JSON.parse(manifest) : {};
    if (!approved || typeof approved !== "object" || Array.isArray(approved)) return null;
    const ledger = new Map(provider.movements.filter(row => row.type === "adjustment").map(row => [row.id, row]));
    const entries = Object.entries(approved).sort(([a], [b]) => a.localeCompare(b));
    if (entries.length !== ledger.size) return null;
    const rows: { id: string; net: number; evidence: string }[] = [];
    for (const [id, value] of entries) {
      const row = ledger.get(id);
      if (!row || row.status !== "available" || row.currency !== "pln" || !/^txn_[A-Za-z0-9]+$/.test(id) ||
        !value || !Number.isSafeInteger(value.net) || value.net !== row.net ||
        typeof value.evidence !== "string" || !/^[\w./-]{3,100}$/.test(value.evidence)) return null;
      rows.push({ id, net: row.net, evidence: value.evidence });
    }
    return { rows, net: rows.reduce((total, row) => total + row.net, 0) };
  } catch {
    return null;
  }
}

export function commissionCeiling(treasury: Treasury, fees: number | null, withdrawn: number | null, safety: number | null, adjustments = 0) {
  const issues = [...treasury.issues];
  if (fees === null || withdrawn === null) issues.push(reconciliation);
  if (safety === null) issues.push(reserveRequired);
  const excess = treasury.surplus === null || safety === null ? null : Math.max(0, treasury.surplus - safety);
  const net = treasury.surplus === null || fees === null || withdrawn === null || !treasury.details
    ? null : Math.max(0, treasury.details.earnedFees + adjustments - fees - withdrawn);
  const maximum = issues.length || excess === null || net === null ? null : Math.min(excess, net);
  if (maximum === 0) issues.push("Brak wystarczających środków lub prowizji do wypłaty.");
  return { excess, net, maximum, issues };
}

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value, (_, item: unknown) =>
    item !== null && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item)).digest("hex");
}

export async function platformCommissionReview(
  db: Pick<Prisma.TransactionClient, "booking">,
  stripe: Stripe,
  balanceRead = stripe.balance.retrieve(),
) {
  try {
    const [balance, bookings, provider, payouts] = await Promise.all([
      balanceRead,
      db.booking.findMany({ select: treasuryBookingSelect, orderBy: { id: "asc" } }),
      readStripeTreasury(stripe),
      stripe.payouts.list({ limit: 100 }).autoPagingToArray({ limit: limit + 1 }),
    ]);
    if (!provider || balance.livemode !== false || payouts.length > limit || payouts.some(row => row.livemode !== false)) throw Error(unavailable);
    const safety = reserveAmount(process.env.STAGING_PAYOUT_SAFETY_RESERVE_CENTS);
    const verified = verifiedPayouts(provider, payouts);
    const adjustments = commissionAdjustments(provider, process.env.STAGING_PAYOUT_COMMISSION_ADJUSTMENTS);
    const classified = new Set(adjustments?.rows.map(row => row.id));
    const treasury = treasurySummary(balance, bookings, {
      ...provider, movements: provider.movements.filter(row => !verified?.excluded.has(row.id) && !classified.has(row.id)),
    });
    const fees = ledgerFees(provider);
    const review = commissionCeiling(treasury, adjustments ? fees : null, verified?.withdrawn ?? null, safety, adjustments?.net);
    if (!adjustments) review.issues.push("Brak uzgodnienia korekt prowizji.");
    const evidence = {
      available: treasury.available, pending: treasury.pending, obligations: treasury.details?.reserve ?? null,
      earned: treasury.details?.earnedFees ?? null, fees, withdrawn: verified?.withdrawn ?? null, safety,
      adjustments: adjustments?.rows ?? null,
      excess: review.excess, net: review.net, maximum: review.maximum,
      fingerprint: digest({
        balance, bookings,
        movements: provider.movements.map(row => [row.id, row.type, id(row.source), row.currency, row.amount, row.fee, row.net, row.status]).sort(),
        charges: provider.charges.map(row => [row.id, id(row.payment_intent), row.amount_captured, row.amount_refunded, row.status]).sort(),
        refunds: provider.refunds.map(row => [row.id, id(row.charge), row.amount, row.status]).sort(),
        transfers: provider.transfers.map(row => [row.id, row.amount, row.amount_reversed, id(row.source_transaction)]).sort(),
        disputes: provider.disputes.map(row => [id(row.charge), row.status, row.amount, row.balance_transactions.map(tx => [tx.id, tx.status]).sort()]).sort(),
        payouts: payouts.map(row => [row.id, row.amount, row.status, id(row.balance_transaction), id(row.failure_balance_transaction)]).sort(),
        safety, adjustments: adjustments?.rows ?? null, destination: process.env.STAGING_PAYOUT_DESTINATION_ID ?? null,
      }),
    };
    return { ...review, treasury, evidence, payouts: payouts.slice(0, 25).map(row => ({
      id: row.id, status: row.status, currency: row.currency, amount: row.amount, created: row.created,
    })) };
  } catch {
    return { excess: null, net: null, maximum: null, issues: [unavailable], treasury: null, evidence: null, payouts: null };
  }
}
