const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
function load(file, dependencies = {}) {
  const exports = {};
  const source = ts.transpileModule(fs.readFileSync(path.join(root, file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, { exports, require: name => dependencies[name] });
  return exports;
}

const { treasurySummary, readStripeTreasury } = load("app/lib/stripeTreasury.ts", {
  "@/app/lib/stripeDisputeStatus": load("app/lib/stripeDisputeStatus.ts"),
  "@/app/lib/renterCancellationPolicy": load("app/lib/renterCancellationPolicy.ts", { "./renterCancellationDeadline": load("app/lib/renterCancellationDeadline.ts") }),
});
const balance = (amount = 25000) => ({
  livemode: false, available: [{ currency: "pln", amount }], pending: [{ currency: "pln", amount: 35000 }],
});
const booking = (changes = {}) => ({
  id: "booking", paymentRef: "pi_mock", paymentStatus: "PAID", paidAt: new Date(), rentAmountCents: 10000,
  rentRefundedCents: 0, rentSettlement: null, settlementCompletedAt: null, ownerTransferId: null,
  ownerTransferCents: null, depositCents: 0, depositStatus: "NONE", renterCancellation: null,
  settlementLegacyReview: false, settlementDecision: null, incidents: [], settlementOperations: [],
  ...changes,
});
const provider = (changes = {}) => ({
  charges: [{ id: "ch_mock", payment_intent: "pi_mock", metadata: { bookingId: "booking" },
    currency: "pln", status: "succeeded", captured: true, amount_captured: 10000, amount_refunded: 0 }],
  refunds: [], transfers: [], disputes: [],
  movements: changes.disputes?.flatMap(dispute => dispute.balance_transactions ?? []) ?? [],
  ...changes,
});

test("PAYOUT treasury reserves collected unsettled rent and excludes pending balances and booked commissions", () => {
  const result = treasurySummary(balance(), [booking()], provider());
  assert.equal(result.available, 25000);
  assert.equal(result.pending, 35000);
  assert.equal(result.details.held, 10000);
  assert.equal(result.details.earnedFees, 0);
  assert.equal(result.details.reserve, 10000);
  assert.equal(result.surplus, 15000);
});

test("PAYOUT treasury reports zero excess with insufficient or negative available balance", () => {
  for (const available of [0, -250, 9999]) {
    const result = treasurySummary(balance(available), [booking()], provider());
    assert.equal(result.surplus, 0);
    assert.equal(result.issues.length, 0);
  }
});

test("PAYOUT treasury counts a pending refund once across Stripe, cancellation and settlement journal", () => {
  const b = booking({
    renterCancellation: { status: "PENDING", requestedById: "renter", amountCents: 4000 },
    rentSettlement: { refund: 4000, payout: 5100, fee: 900 },
    settlementOperations: [{ kind: "refund", status: "IN_FLIGHT", amount: 4000, stripeId: "re_mock" }],
  });
  const stripe = provider({ refunds: [{ id: "re_mock", charge: "ch_mock", status: "pending", amount: 4000, currency: "pln" }] });
  const result = treasurySummary(balance(), [b], stripe);
  assert.equal(result.details.pendingRefunds, 4000);
  assert.equal(result.details.pendingTransfers, 5100);
  assert.equal(result.details.unresolved, 0);
  assert.equal(result.details.reserve, 10000);
  assert.equal(result.surplus, 15000);
});

const disputed = (status) => ({
  charge: "ch_mock", status: "needs_response", amount: 6000, currency: "pln",
  balance_transactions: [{ id: "txn_dispute", currency: "pln", amount: -6000, fee: 1000, net: -7000, status }],
});
const settled = () => booking({
  settlementCompletedAt: new Date(), ownerTransferId: "tr_mock", ownerTransferCents: 8500,
  rentSettlement: { refund: 0, payout: 8500, fee: 1500 },
});
const transfer = { id: "tr_mock", source_transaction: "ch_mock", metadata: {}, amount: 8500, amount_reversed: 0, currency: "pln" };

test("PAYOUT treasury reserves the pending 60 PLN dispute and its 10 PLN Stripe fee", () => {
  const result = treasurySummary(balance(), [settled()], provider({ transfers: [transfer], disputes: [disputed("pending")] }));
  assert.equal(result.details.disputedPrincipal, 6000);
  assert.equal(result.details.disputeFees, 1000);
  assert.equal(result.details.disputePendingNet, -7000);
  assert.equal(result.details.disputeAvailableNet, 0);
  assert.equal(result.details.reserve, 7000);
  assert.equal(result.surplus, 18000);
});

test("PAYOUT treasury does not reserve a dispute debit already reflected in available balance", () => {
  const result = treasurySummary(balance(18000), [settled()], provider({ transfers: [transfer], disputes: [disputed("available")] }));
  assert.equal(result.details.earnedFees, 1500);
  assert.equal(result.details.disputedPrincipal, 6000);
  assert.equal(result.details.disputeFees, 1000);
  assert.equal(result.details.disputePendingNet, 0);
  assert.equal(result.details.disputeAvailableNet, -7000);
  assert.equal(result.details.reserve, 0);
  assert.equal(result.surplus, 18000);
});

test("PAYOUT treasury does not sum overlapping dispute and rental principal but reserves pending dispute fees", () => {
  const b = booking({ incidents: [{ stage: "DELIVERY", status: "AWAITING_OWNER" }] });
  const result = treasurySummary(balance(), [b], provider({ disputes: [disputed("pending")] }));
  assert.equal(result.details.disputeExposure, 10000);
  assert.equal(result.details.reserve, 11000);
  assert.equal(result.surplus, null);
});

test("PAYOUT treasury blocks on a 40 PLN transfer with no booking and other unmatched movements", () => {
  for (const stripe of [
    provider({ transfers: [{ ...transfer, source_transaction: null, amount: 4000 }] }),
    provider({ refunds: [{ id: "re_unmatched", charge: "ch_unknown", amount: 4000, status: "succeeded", currency: "pln" }] }),
    provider({ movements: [{ id: "txn_unmatched", type: "adjustment", source: null, currency: "pln", net: -4000, status: "available" }] }),
    provider({ movements: [{ id: "txn_fee", type: "stripe_fee", source: null, currency: "pln", net: -1000, status: "pending" }] }),
  ]) {
    const result = treasurySummary(balance(), [booking()], stripe);
    assert.equal(result.surplus, null);
    assert.ok(result.issues.length);
  }
});

test("PAYOUT treasury blocks on a transfer reversal even when the remaining amount matches local data", () => {
  const changedTransfer = { ...transfer, amount: 9000, amount_reversed: 500 };
  const result = treasurySummary(balance(), [settled()], provider({ transfers: [changedTransfer] }));
  assert.equal(result.surplus, null);
  assert.equal(result.details.earnedFees, 0);
});

test("PAYOUT treasury returns unknown for Stripe outage, missing or unlinked operations and an uncertain journal", () => {
  for (const result of [
    treasurySummary(null, [booking()], provider()),
    treasurySummary({ ...balance(), livemode: true }, [booking()], provider()),
    treasurySummary(balance(), null, provider()),
    treasurySummary(balance(), [booking()], null),
    treasurySummary(balance(), [booking()], provider({ charges: [] })),
    treasurySummary(balance(), [], provider()),
    treasurySummary(balance(), [booking()], provider({ disputes: [{ ...disputed("pending"), balance_transactions: [] }] })),
    treasurySummary(balance(), [booking()], provider({ disputes: [{ ...disputed("pending"), balance_transactions: [{ amount: -6000 }] }] })),
    treasurySummary(balance(), [booking()], provider({ disputes: [disputed("available")], movements: disputed("pending").balance_transactions })),
    treasurySummary(balance(), [booking()], provider({ movements: undefined })),
    treasurySummary(balance(), [booking({ settlementOperations: [{ kind: "rent", status: "IN_FLIGHT", params: { amount: 8500 }, stripeId: null }] })], provider()),
  ]) {
    assert.equal(result.surplus, null);
    assert.ok(result.issues.length);
  }
});

test("PAYOUT treasury scanner reads all five inventories and rejects truncated or live data", async () => {
  const calls = [];
  function stripe(charges) {
    return Object.fromEntries(Object.entries({ charges, refunds: [], transfers: [], disputes: [], balanceTransactions: [] }).map(([name, data]) => [name, {
      list({ limit }) {
        assert.equal(limit, 100);
        calls.push(name);
        return { async autoPagingToArray(params) { assert.equal(params.limit, 1001); return data; } };
      },
    }]));
  }
  assert.ok(await readStripeTreasury(stripe([])));
  assert.deepEqual(calls, ["charges", "refunds", "transfers", "disputes", "balanceTransactions"]);
  assert.equal(await readStripeTreasury(stripe(Array(1001).fill({ livemode: false }))), null);
  assert.equal(await readStripeTreasury(stripe([{ livemode: true }])), null);
});

test("INC-44 reports won and lost principal and detects a stale Neon dispute", () => {
  const dispute = { id: "dp_test", charge: "ch_mock", amount: 10000, currency: "pln", balance_transactions: [] };
  const b = booking({ stripeDisputes: [{ id: dispute.id, status: "won" }] });
  const won = treasurySummary(balance(), [b], provider({ disputes: [{ ...dispute, status: "won" }] }));
  assert.equal(won.details.wonDisputePrincipal, 10000);
  assert.equal(won.details.disputedPrincipal, 0);
  assert.equal(won.details.lostDisputePrincipal, 0);
  const lost = treasurySummary(balance(), [b], provider({ disputes: [{ ...dispute, status: "lost" }] }));
  assert.equal(lost.details.lostDisputePrincipal, 10000);
  assert.equal(lost.details.disputedPrincipal, 0);
  assert.equal(lost.surplus, null);
  assert.ok(lost.issues.some(issue => issue.includes("Brak pełnych danych")));
});
