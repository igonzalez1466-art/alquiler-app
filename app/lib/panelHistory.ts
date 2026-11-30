import { readRenterCancellation } from "@/app/lib/renterCancellationPolicy";
import { Prisma, type Booking } from "@prisma/client";
export type HistoryParams = { page?: string; booking?: string; state?: string; role?: string; kind?: string };
export function pageNumber(value?: string) { const n = Number(value); return Number.isSafeInteger(n) && n > 0 ? Math.min(n, 1000000) : 1; }
export function bookingFilter(value?: string): Prisma.BookingWhereInput {
  if (!value?.trim()) return {};
  const text = value.trim().replace(/^#/, "");
  const n = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(n) && n <= 2147483647 ? { bookingNumber: n } : { id: "__invalid_search__" };
}
const depositIssue: Prisma.BookingWhereInput = { OR: [{ depositClaim: { not: Prisma.AnyNull } }, { damageClaimStatus: { not: "NONE" } }] };
const deliveryIssue: Prisma.BookingWhereInput = { OR: [{ deliveryIssue: { not: Prisma.AnyNull } }, { deliveryConfirmationStatus: "DISPUTED" }] };
const returnIssue: Prisma.BookingWhereInput = { OR: [{ returnIssue: { not: Prisma.AnyNull } }, { returnConfirmationStatus: "DISPUTED" }] };
const openIssue: Prisma.BookingWhereInput = { OR: [
  { deliveryConfirmationStatus: "DISPUTED" }, { returnConfirmationStatus: "DISPUTED" },
  { damageClaimStatus: { in: ["OPEN", "CLAIMED"] } },
  { depositClaim: { path: ["status"], equals: "PENDING" } }, { depositClaim: { path: ["status"], equals: "DISPUTED" } },
  { depositClaim: { path: ["status"], equals: "APPROVED" }, settlementCompletedAt: null },
] };
export function disputeWhere(p: HistoryParams): Prisma.BookingWhereInput {
  const stageOpen: Prisma.BookingWhereInput = p.kind === "delivery" ? { deliveryConfirmationStatus: "DISPUTED" } : p.kind === "return" ? { returnConfirmationStatus: "DISPUTED" } : openIssue;
  return { AND: [p.kind === "delivery" ? deliveryIssue : p.kind === "return" ? returnIssue : p.kind === "deposit" ? depositIssue : { OR: [deliveryIssue, returnIssue, depositIssue] }, bookingFilter(p.booking), ...(p.state === "open" ? [stageOpen] : p.state === "closed" ? [{ NOT: stageOpen }] : [])] };
}
export function transactionWhere(userId: string, p: HistoryParams): Prisma.BookingWhereInput {
  return { AND: [p.role === "owner" ? { ownerId: userId } : p.role === "renter" ? { renterId: userId } : { OR: [{ ownerId: userId }, { renterId: userId }] }, bookingFilter(p.booking),
    ...(p.state === "settled" ? [{ settlementCompletedAt: { not: null } }] : p.state === "pending" ? [{ settlementCompletedAt: null }] : [])] };
}
export const money = (n: number | null) => n === null ? "Brak danych" : new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN" }).format(n / 100);
export const date = (d: Date | null) => d ? d.toLocaleString("pl-PL", { timeZone: "Europe/Warsaw", dateStyle: "short", timeStyle: "short" }) : "—";
export const paymentLabels: Record<string, string> = { PENDING: "Oczekuje na płatność", AUTHORIZED: "Autoryzowana", PAID: "Opłacona", REFUNDED: "Zwrócona", FAILED: "Nieudana", CANCELLED: "Anulowana" };
export const depositLabels: Record<string, string> = { NONE: "Brak kaucji", PENDING: "Oczekuje na wpłatę", PAID: "Wpłacona", REFUND_PENDING: "Zwrot oczekuje na potwierdzenie", REFUNDED: "Zwrócona", PARTIALLY_REFUNDED: "Częściowo zwrócona", RETAINED: "Zatrzymana", FAILED: "Błąd rozliczenia kaucji" };
type RentRefundBooking = Pick<Booking, "rentAmountCents" | "rentRefundedCents" | "rentSettlement" | "settlementCompletedAt" | "ownerTransferId" | "ownerTransferCents"> & { renterCancellation?: unknown };

export function rentRefundSummary(b: RentRefundBooking) {
  const cancellation = readRenterCancellation(b.renterCancellation);
  const refund = b.rentRefundedCents > 0 ? b.rentRefundedCents : cancellation?.status === "SUCCEEDED" ? cancellation.amountCents : 0;
  if (refund <= 0) return null;

  const remaining = b.rentAmountCents != null && refund <= b.rentAmountCents
    ? b.rentAmountCents - refund
    : null;
  const settlement = b.rentSettlement;
  const saved = settlement && typeof settlement === "object" && !Array.isArray(settlement) ? settlement : null;
  const transfer = b.ownerTransferId ? b.ownerTransferCents : null;
  const recordedPayout = b.settlementCompletedAt && saved?.refund === refund &&
    typeof saved.payout === "number" && Number.isSafeInteger(saved.payout) && saved.payout >= 0 &&
    typeof saved.fee === "number" && Number.isSafeInteger(saved.fee) && saved.fee >= 0 &&
    saved.payout + saved.fee === remaining && (transfer === null || transfer === saved.payout)
    ? saved.payout : null;
  const payout = remaining === 0 ? 0 : recordedPayout ??
    (remaining !== null && transfer !== null && transfer >= 0 && transfer <= remaining ? transfer : null);
  return { refund, remaining, payout, fee: remaining === null || payout === null ? null : remaining - payout };
}

type PaymentBooking = RentRefundBooking & Pick<Booking, "status" | "cancelledAt" | "paymentStatus" | "paidAt" |
  "depositPaidAt" | "depositStatus" | "depositRefundId" | "depositTransferId">;

export function bookingPaymentPresentation(b: PaymentBooking) {
  const refund = rentRefundSummary(b);
  const cancellation = readRenterCancellation(b.renterCancellation);
  const paid = b.paymentStatus === "PAID";
  const cancelledWithoutCharge = (b.status === "CANCELLED" || !!b.cancelledAt) &&
    !paid && b.paymentStatus !== "REFUNDED" && !b.paidAt && !b.depositPaidAt &&
    !b.ownerTransferId && !b.depositRefundId && !b.depositTransferId &&
    !["PAID", "REFUND_PENDING", "REFUNDED", "PARTIALLY_REFUNDED", "RETAINED"].includes(b.depositStatus) &&
    !refund && !(cancellation && cancellation.amountCents > 0);
  let label = paymentLabels[b.paymentStatus] ?? b.paymentStatus;
  if (cancelledWithoutCharge) label = "Nie pobrano płatności";
  else if (paid && refund) label = "Częściowo zwrócona";
  else if (b.status === "PENDING" && b.paymentStatus === "PENDING") label = "Oczekuje na akceptację";
  return {
    refund,
    cancelledWithoutCharge,
    label,
    renterTotalLabel: paid ? "Zapłacono" : "Razem do zapłaty w MojaSzafa",
  };
}

export function ownerRentalQuoteLabel(b: Pick<Booking, "ownerTransferId">) {
  return b.ownerTransferId ? "Najem netto — należny" : "Przewidywane wynagrodzenie właściciela";
}

export function hasOpenTransactionCase(b: Pick<Booking, "deliveryConfirmationStatus" | "returnConfirmationStatus" | "deliveryIssue" | "returnIssue"> & {
  incidents: Pick<import("@prisma/client").Incident, "stage" | "status">[];
}) {
  if (b.incidents.some(incident => incident.status !== "RESOLVED")) return true;
  return (["DELIVERY", "RETURN"] as const).some(stage => {
    if (b.incidents.some(incident => incident.stage === stage)) return false;
    const status = stage === "DELIVERY" ? b.deliveryConfirmationStatus : b.returnConfirmationStatus;
    const issue = stage === "DELIVERY" ? b.deliveryIssue : b.returnIssue;
    const resolved = issue && typeof issue === "object" && !Array.isArray(issue) &&
      typeof issue.resolvedAt === "string" && issue.resolvedAt.length > 0;
    return status === "DISPUTED" && !resolved;
  });
}

type FinancialBooking = PaymentBooking & Pick<Booking, "ownerId" | "renterId" | "depositCents" | "depositRetainedCents" | "depositRefundedCents" | "depositStatus" | "platformFeeCents" | "ownerPayoutCents" | "depositTransferId" | "depositTransferredCents">;

export function rentRefundRows(
  b: Pick<FinancialBooking, "rentAmountCents" | "platformFeeCents" | "ownerPayoutCents">,
  refund: NonNullable<ReturnType<typeof rentRefundSummary>>,
  isOwner: boolean,
): [string, number | null][] {
  const rows: [string, number | null][] = [
    ["Pierwotny koszt najmu", b.rentAmountCents],
    [refund.remaining === 0 ? "Zwrot najmu — potwierdzony (100%)" : "Zwrot najmu — potwierdzony", refund.refund],
    ["Koszt najmu po zwrocie", refund.remaining],
  ];
  if (isOwner) rows.push(
    ["Pierwotna prowizja MojaSzafa", b.platformFeeCents],
    ["Pierwotne wynagrodzenie właściciela", b.ownerPayoutCents],
    ["Prowizja MojaSzafa po zwrocie", refund.fee],
    ["Wynagrodzenie właściciela po zwrocie", refund.payout],
  );
  return rows;
}

export function financialRows(b: FinancialBooking, userId: string): [string, number | null][] {
  if (b.ownerId !== userId && b.renterId !== userId) throw new Error("Brak dostępu");
  const cancellation = readRenterCancellation(b.renterCancellation);
  const { refund, cancelledWithoutCharge } = bookingPaymentPresentation(b);
  if (cancelledWithoutCharge) {
    const rows: [string, number | null][] = [["Pierwotny koszt najmu", b.rentAmountCents]];
    if (b.ownerId === userId) rows.push(
      ["Pierwotna prowizja MojaSzafa", b.platformFeeCents],
      ["Pierwotne wynagrodzenie właściciela", b.ownerPayoutCents],
    );
    rows.push(["Pobrano", 0]);
    return rows;
  }
  const hasDeposit = (b.depositCents ?? 0) > 0 || b.depositStatus !== "NONE";
  const rows: [string, number | null][] = refund ? rentRefundRows(b, refund, b.ownerId === userId) : [["Koszt najmu", b.rentAmountCents]];
  if (!refund && cancellation && cancellation.amountCents > 0) rows.push([cancellation.status === "FAILED" ? "Zwrot najmu — wymaga pomocy obsługi" : "Zwrot najmu — w toku (100%)", cancellation.amountCents]);
  if (hasDeposit) rows.push(["Kaucja w rezerwacji", b.depositCents], ["Zatrzymana kaucja", b.depositRetainedCents], [b.depositStatus === "REFUND_PENDING" ? "Zwrot kaucji — zlecony" : ["REFUNDED", "PARTIALLY_REFUNDED"].includes(b.depositStatus) ? "Zwrot kaucji — potwierdzony" : "Zwrot kaucji — zapisany", b.depositRefundedCents]);
  if (b.ownerId === userId) {
    const rent = b.ownerTransferId ? b.ownerTransferCents : cancellation || refund?.remaining === 0 ? 0 : null;
    const compensation = b.depositTransferId ? b.depositTransferredCents : b.depositRetainedCents === 0 ? 0 : null;
    if (!refund) rows.push(["Prowizja MojaSzafa", cancellation ? 0 : b.platformFeeCents], [ownerRentalQuoteLabel(b), cancellation ? 0 : b.ownerPayoutCents]);
    rows.push(["Najem — przekazano", rent]);
    if (hasDeposit) rows.push(["Kaucja — przekazano", compensation]);
    rows.push(["Łącznie przekazano na saldo Stripe", rent === null || (hasDeposit && compensation === null) ? null : rent + (hasDeposit ? compensation ?? 0 : 0)]);
  }
  return rows;
}
