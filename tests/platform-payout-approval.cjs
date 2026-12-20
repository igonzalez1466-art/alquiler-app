const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const ts = require("typescript");
const { renderToStaticMarkup } = require("react-dom/server");

function load(file, dependencies = {}) {
  const exports = {};
  const js = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  new Function("exports", "require", "process", js)(exports, name => dependencies[name] ?? require(name), {
    env: { STRIPE_SECRET_KEY: "sk_test_mock", STAGING_PAYOUT_DESTINATION_ID: "ba_mock", STAGING_PAYOUT_SAFETY_RESERVE_CENTS: "1500" },
  });
  return exports;
}

const policy = load("app/admin/finance/platformPayoutPolicy.ts", { "@/app/lib/stripeTreasury": {} });
const lifecycle = load("app/lib/platformPayoutLifecycle.ts");
const treasury = { surplus: 55000, details: { earnedFees: 40000 }, issues: [] };
const movement = (id, type, source, amount, fee, status = "available") =>
  ({ id, type, source, amount, fee, net: amount - fee, status, currency: "pln" });

test("PAYOUT approval caps withdrawals at the lower of safe excess and unwithdrawn net commission", () => {
  assert.deepEqual(policy.commissionCeiling(treasury, 2000, 10000, 5000), { excess: 50000, net: 28000, maximum: 28000, issues: [] });
  assert.equal(policy.commissionCeiling({ ...treasury, surplus: 20000 }, 2000, 10000, 5000).maximum, 15000);
  assert.equal(policy.commissionCeiling(treasury, 2000, 10000, 55000).maximum, 0);
  assert.equal(policy.commissionCeiling(treasury, 40000, 10000, 5000).maximum, 0);
  for (const result of [
    policy.commissionCeiling(treasury, null, 0, 5000),
    policy.commissionCeiling(treasury, 0, null, 5000),
    policy.commissionCeiling(treasury, 0, 0, null),
    policy.commissionCeiling({ ...treasury, surplus: null, issues: ["unreconciled"] }, 0, 0, 5000),
  ]) {
    assert.equal(result.maximum, null);
    assert.ok(result.issues.length);
  }
  assert.equal(policy.requestedAmount("12,05"), 1205);
  assert.equal(policy.requestedAmount("12.5"), 1250);
  for (const input of ["0", "-1", "1e2", "0.001", "1,002", null]) assert.equal(policy.requestedAmount(input), null);
});

test("PAYOUT approval conciliates costs and prior paid or returned payouts without counting a pending return", () => {
  const paid = { id: "po_paid", status: "paid", amount: 1500, currency: "pln", livemode: false, balance_transaction: "txn_paid" };
  const failed = { ...paid, id: "po_failed", status: "failed", balance_transaction: "txn_failed", failure_balance_transaction: "txn_return" };
  const ledger = [
    movement("txn_charge", "charge", "ch_1", 10000, 250),
    movement("txn_fee", "stripe_fee", null, -100, 25),
    movement("txn_paid", "payout", "po_paid", -1500, 10),
    movement("txn_failed", "payout", "po_failed", -1500, 0),
    movement("txn_return", "payout_failure", "po_failed", 1500, 0),
  ];
  const provider = { movements: ledger, charges: [{ id: "ch_1", captured: true, amount_captured: 10000 }], refunds: [], transfers: [] };
  assert.equal(policy.ledgerFees(provider), 385);
  assert.equal(policy.verifiedPayouts(provider, [paid, failed]).withdrawn, 1500);
  assert.equal(policy.verifiedPayouts(provider, [{ ...paid, status: "in_transit" }]), null);
  assert.equal(policy.verifiedPayouts({ ...provider, movements: [...ledger.slice(0, -1), { ...ledger.at(-1), status: "pending" }] }, [failed]), null);
  assert.equal(policy.ledgerFees({ ...provider, movements: ledger.slice(1) }), null);
});

test("PAYOUT shares the 28 PLN ceiling after verified payouts and blocks a linked pending refund", async () => {
  const treasuryModule = load("app/lib/stripeTreasury.ts", {
    "@/app/lib/stripeDisputeStatus": load("app/lib/stripeDisputeStatus.ts"),
    "@/app/lib/renterCancellationPolicy": { readRenterCancellation: () => null },
  });
  const provider = {
    charges: [{ id: "ch_rent", payment_intent: "pi_rent", metadata: {}, currency: "pln",
      status: "succeeded", captured: true, amount_captured: 40000, amount_refunded: 0 }],
    refunds: [],
    transfers: [{ id: "tr_owner", source_transaction: "ch_rent", metadata: {}, currency: "pln", amount: 34000, amount_reversed: 0 }],
    disputes: [],
    movements: [
      movement("txn_rent", "charge", "ch_rent", 40000, 700),
      movement("txn_owner", "transfer", "tr_owner", -34000, 0),
      movement("txn_paid", "payout", "po_paid", -1000, 0),
      movement("txn_failed", "payout", "po_failed", -1000, 0),
      movement("txn_return", "payout_failure", "po_failed", 1000, 0),
    ],
  };
  const payouts = [
    { id: "po_paid", currency: "pln", amount: 1000, livemode: false, status: "paid", balance_transaction: "txn_paid" },
    { id: "po_failed", currency: "pln", amount: 1000, livemode: false, status: "failed",
      balance_transaction: "txn_failed", failure_balance_transaction: "txn_return" },
  ];
  const booking = {
    id: "booking", paymentRef: "pi_rent", paymentStatus: "PAID", rentAmountCents: 40000,
    rentRefundedCents: 0, ownerTransferId: "tr_owner", ownerTransferCents: 34000, depositStatus: "NONE",
    settlementCompletedAt: new Date(), rentSettlement: { fee: 6000, refund: 0, payout: 34000 },
    incidents: [], settlementOperations: [],
  };
  const { platformCommissionReview } = load("app/admin/finance/platformPayoutPolicy.ts", {
    "@/app/lib/stripeTreasury": { ...treasuryModule, readStripeTreasury: async () => provider },
  });
  const balance = { livemode: false, available: [{ currency: "pln", amount: 4300 }], pending: [] };
  const stripe = { payouts: { list: () => ({ autoPagingToArray: async () => payouts }) },
    balance: { retrieve: () => { throw Error("The shared balance read must be reused"); } } };
  const bookings = [booking];
  const db = { booking: { findMany: async () => bookings } };
  const review = await platformCommissionReview(db, stripe, Promise.resolve(balance));
  assert.deepEqual(review.issues, []);
  assert.equal(review.treasury.details.reserve, 0);
  assert.equal(review.treasury.details.earnedFees, 6000);
  assert.equal(review.evidence.fees, 700);
  assert.equal(review.evidence.withdrawn, 1000);
  assert.equal(review.maximum, 2800);

  bookings.push({
    ...booking, id: "booking_refunded", paymentRef: "pi_refunded", paymentStatus: "REFUNDED",
    rentAmountCents: 9000, rentRefundedCents: 9000, ownerTransferId: null, ownerTransferCents: 0,
    rentSettlement: { fee: 0, refund: 9000, payout: 0 },
    settlementOperations: [{ kind: "refund", status: "SUCCEEDED", amount: 9000, stripeId: "re_rent" }],
  });
  provider.charges.push({
    ...provider.charges[0], id: "ch_refunded", payment_intent: "pi_refunded",
    amount_captured: 9000, amount_refunded: 9000,
  });
  provider.refunds.push({ id: "re_rent", charge: "ch_refunded", status: "succeeded", amount: 9000, currency: "pln" });
  provider.movements.push(
    movement("txn_refunded_charge", "charge", "ch_refunded", 9000, 393, "pending"),
    movement("txn_refund", "refund", "re_rent", -9000, 0, "pending"),
  );
  const pendingBalance = { ...balance, pending: [{ currency: "pln", amount: -393 }] };
  const blocked = await platformCommissionReview(db, stripe, Promise.resolve(pendingBalance));
  assert.equal(blocked.treasury.pending, -393);
  assert.equal(blocked.treasury.details.pendingRefunds, 0);
  assert.equal(blocked.treasury.surplus, null);
  assert.equal(blocked.excess, null);
  assert.equal(blocked.maximum, null);
  assert.equal(blocked.evidence.withdrawn, 1000);
  assert.deepEqual(blocked.issues, ["W Stripe są nieuzgodnione ruchy środków."]);
});

test("PAYOUT applies signed reconciled adjustments once and blocks unclassified or mismatched movements", () => {
  const provider = { movements: [movement("txn_minus", "adjustment", null, -1000, 100),
    movement("txn_plus", "adjustment", null, 700, 0)], charges: [], refunds: [], transfers: [] };
  const classification = { txn_minus: { net: -1100, evidence: "UAT/12" }, txn_plus: { net: 700, evidence: "UAT/13" } };
  const adjustments = policy.commissionAdjustments(provider, JSON.stringify(classification));
  assert.equal(adjustments.net, -400);
  assert.equal(policy.ledgerFees(provider), 0);
  assert.equal(policy.commissionCeiling(treasury, 0, 0, 5000, adjustments.net).net, 39600);
  assert.equal(policy.commissionAdjustments(provider, undefined), null);
  assert.equal(policy.commissionAdjustments(provider, JSON.stringify({ ...classification, txn_plus: { net: 701, evidence: "UAT/13" } })), null);
});

function fixture() {
  const state = {
    user: "qa_admin", role: "ADMIN", isolated: true, current: { maximum: 25000, issues: [], evidence: { fingerprint: "verified" } },
    row: null, other: [], writes: [], transitions: [], reads: 0, payments: [], transactions: {},
  };
  let queue = Promise.resolve();
  const prisma = {
    user: { findUnique: async ({ where }) => { assert.equal(where.id, state.user); return { role: state.role }; } },
    async $transaction(fn) {
      let release;
      try {
        return await fn({
          async $queryRaw(parts) {
            assert.match(parts.join(""), /pg_advisory_xact_lock/);
            const previous = queue;
            queue = new Promise(resolve => { release = resolve; });
            await previous;
          },
          platformPayoutRequest: {
            findFirst: async ({ where }) => [state.row, ...state.other].find(row => row && where.status.in.includes(row.status) &&
              (!where.id || where.id.not !== row.id)) ?? null,
            findUnique: async ({ where }) => [state.row, ...state.other].find(row => row &&
              (where.id ? row.id === where.id : row.stripePayoutId === where.stripePayoutId)) ?? null,
            create: async ({ data }) => { state.row = { ...data, id: "qa_request" }; state.writes.push("create"); return state.row; },
            update: async ({ where, data }) => {
              assert.equal(where.id, state.row.id);
              state.row = { ...state.row, ...data };
              state.writes.push(data.status);
            },
          },
          platformPayoutTransition: { create: async ({ data }) => { state.transitions.push(data); } },
        });
      } finally { release?.(); }
    },
  };
  const { platformPayoutAction } = load("app/admin/finance/platformPayoutActions.ts", {
    stripe: class StripeReadOnly {
      accounts = {
        retrieve: async () => ({ id: state.accountId ?? "acct_platform" }),
        retrieveExternalAccount: async () => ({ id: "ba_mock", currency: "pln", object: "bank_account" }),
      };
      payouts = {
        list: async () => { if (state.stripeError) throw Error("offline"); return { data: state.payments, has_more: false }; },
        retrieve: async id => { if (state.stripeError) throw Error("offline"); return state.payments.find(p => p.id === id); },
      };
      balanceTransactions = { retrieve: async id => state.transactions[id] };
    },
    "next/navigation": { redirect: url => { throw Object.assign(Error("redirect"), { url }); } },
    "@/app/lib/auth": { getSession: async () => ({ user: { id: state.user } }) },
    "@/app/lib/prisma": { prisma },
    "@/app/lib/stagingCancellationCron": { isIsolatedStaging: () => state.isolated },
    "@/app/lib/platformPayoutLifecycle": lifecycle,
    "./platformPayoutPolicy": { requestedAmount: policy.requestedAmount, platformCommissionReview: async () => {
      state.reads++;
      return state.current;
    } },
  });
  const run = async (intent, fields = {}) => {
    const data = new FormData();
    Object.entries({ intent, requestId: "qa_request", ...fields }).forEach(([key, value]) => data.set(key, value));
    try { await platformPayoutAction(data); } catch (error) {
      if (!error.url) throw error;
      return new URL(error.url, "http://localhost").searchParams.get("result");
    }
    throw Error("Missing redirect");
  };
  return { state, run };
}

test("PAYOUT approval revalidates the evidence, amount and solvency before recording an administrator decision", async () => {
  const { state, run } = fixture();
  assert.equal(await run("request", { amount: "150,00" }), "requested");
  assert.equal(state.row.amount, 15000);
  state.current = { ...state.current, maximum: null, issues: ["Nieuzgodnione obowiązki"] };
  assert.equal(await run("approve"), "blocked");
  state.current = { maximum: 14999, issues: [], evidence: { fingerprint: "other" } };
  assert.equal(await run("approve"), "blocked");
  state.current.maximum = 25000;
  assert.equal(await run("approve"), "stale");
  assert.deepEqual(state.writes, ["create"]);
  state.current.evidence.fingerprint = "verified";
  assert.equal(await run("approve"), "approved");
  assert.equal(state.row.approvedById, "qa_admin");
  assert.ok(state.row.approvedAt instanceof Date);
  assert.equal(state.row.evidence.requested.check.fingerprint, "verified");
  assert.deepEqual(state.transitions.map(row => row.to), ["PENDING", "APPROVED"]);
});

test("PAYOUT approval serializes duplicate requests and approvals and keeps an unresolved approval blocking", async () => {
  const { state, run } = fixture();
  assert.deepEqual((await Promise.all([run("request", { amount: "50" }), run("request", { amount: "50" })])).sort(), ["active", "requested"]);
  assert.deepEqual((await Promise.all([run("approve"), run("approve")])).sort(), ["active", "approved"]);
  assert.equal(await run("request", { amount: "25" }), "active");
  assert.equal(await run("cancel"), "blocked");
  assert.deepEqual(state.writes, ["create", "APPROVED"]);
});

test("PAYOUT rejects invalid requests inside the lock without saving records or blocking a later request", async () => {
  const { state, run } = fixture();
  assert.equal(await run("request", { amount: "250,01" }), "request_limit");
  state.current = { maximum: 0, issues: ["insufficient"], evidence: { fingerprint: "zero" } };
  assert.equal(await run("request", { amount: "1" }), "request_zero");
  state.current = { maximum: null, issues: ["unreconciled"], evidence: { fingerprint: "unknown" } };
  assert.equal(await run("request", { amount: "1" }), "request_uncertain");
  state.current = { maximum: 25000, issues: [], evidence: null };
  assert.equal(await run("request", { amount: "1" }), "request_uncertain");
  state.current = { maximum: 25000, issues: ["unreconciled"], evidence: { fingerprint: "unclear" } };
  assert.equal(await run("request", { amount: "1" }), "request_uncertain");
  assert.equal(state.row, null);
  assert.deepEqual(state.writes, []);
  assert.deepEqual(state.transitions, []);
  state.current = { maximum: 25000, issues: [], evidence: { fingerprint: "restored" } };
  assert.equal(await run("request", { amount: "250" }), "requested");
  assert.equal(state.row.amount, 25000);
});

test("PAYOUT approval validates scope and role before reads and lets an administrator close a stale pending request", async () => {
  const { state, run } = fixture();
  state.isolated = false;
  assert.equal(await run("request", { amount: "50" }), "error");
  state.isolated = true;
  state.role = "USER";
  assert.equal(await run("request", { amount: "50" }), "error");
  assert.equal(state.reads, 0);
  state.role = "ADMIN";
  assert.equal(await run("request", { amount: "50" }), "requested");
  assert.equal(await run("cancel", { requestId: "foreign" }), "active");
  assert.equal(await run("cancel"), "canceled");
  assert.equal(state.row.activeKey, null);
  assert.equal(state.row.closedById, "qa_admin");
  assert.equal(state.row.status, "CANCELLED");
  assert.equal(await run("request", { amount: "60" }), "requested");
});

test("PAYOUT approval panel explains an indeterminate limit and disables approval while showing the requested amount", async () => {
  const active = { id: "qa_request", amount: 12505, currency: "pln", status: "PENDING", requestedById: "qa_admin",
    createdAt: new Date(), evidence: { check: { fingerprint: "old" } }, transitions: [] };
  const panel = load("app/admin/finance/PlatformPayouts.tsx", {
    "@/app/lib/prisma": { prisma: { platformPayoutRequest: { findUnique: async () => active, findMany: async () => [active] } } },
    "@/app/lib/stripeFinance": load("app/lib/stripeFinance.ts"),
    "@/app/account/bankPayouts": load("app/account/bankPayouts.ts"),
    "./platformPayoutActions": { platformPayoutAction() {} },
    "@/app/lib/platformPayoutLifecycle": lifecycle,
    "./platformPayoutPolicy": { platformCommissionReview: async () => ({
      maximum: null, net: null, excess: null, issues: ["Nieuzgodnione obowiązki"], evidence: null, payouts: [],
    }) },
  }).default;
  const html = renderToStaticMarkup(await panel({}));
  assert.match(html, /Wypłaty MojaSzafa/);
  assert.match(html, /Maksymalna kwota do zatwierdzenia<\/dt><dd[^>]*>Nieustalona/);
  assert.match(html, /125,05/);
  assert.match(html, /Nieuzgodnione obowiązki/);
  assert.match(html, /<button(?=[^>]*value="approve")(?=[^>]*disabled="")[^>]*>/);
  assert.match(html, /Dowód uzgodnienia/);
});

test("PAYOUT panel disables both request controls when a limit is zero or indeterminate and explains the rejection", async () => {
  for (const [maximum, result, message] of [
    [0, "request_zero", /Brak dostępnych środków lub prowizji/],
    [null, "request_uncertain", /Brakuje pełnych i uzgodnionych danych/],
    [100, "request_limit", /Kwota przekracza bieżący limit/],
  ]) {
    const panel = load("app/admin/finance/PlatformPayouts.tsx", {
      "@/app/lib/prisma": { prisma: { platformPayoutRequest: { findMany: async () => [] } } },
      "@/app/lib/stripeFinance": load("app/lib/stripeFinance.ts"),
      "@/app/account/bankPayouts": load("app/account/bankPayouts.ts"),
      "./platformPayoutActions": { platformPayoutAction() {} },
      "@/app/lib/platformPayoutLifecycle": lifecycle,
      "./platformPayoutPolicy": { platformCommissionReview: async () => ({
        maximum, net: maximum, excess: maximum, issues: [], evidence: { fingerprint: "current" }, payouts: [],
      }) },
    }).default;
    const html = renderToStaticMarkup(await panel({ result }));
    assert.match(html, message);
    const disabledSubmit = /<button(?=[^>]*value="request")(?=[^>]*disabled="")[^>]*>/;
    const disabledInput = /<input(?=[^>]*name="amount")(?=[^>]*disabled="")[^>]*>/;
    assert.equal(disabledSubmit.test(html), !maximum);
    assert.equal(disabledInput.test(html), !maximum);
  }
});

async function prepare() {
  const { state, run } = fixture();
  assert.equal(await run("request", { amount: "50" }), "requested");
  assert.equal(await run("approve"), "approved");
  const payout = { id: "po_123", type: "bank_account", amount: 5000, currency: "pln", livemode: false,
    destination: "ba_mock", created: Math.ceil(state.row.approvedAt.getTime() / 1000), status: "pending" };
  return { state, run, payout };
}

test("PAYOUT cancels an approved request only after an attestation and a complete Stripe read with no possibilities", async () => {
  const { state, run, payout } = await prepare();
  assert.equal(await run("cancel"), "blocked");
  state.stripeError = true;
  assert.equal(await run("cancel", { notExecuted: "yes" }), "review");
  assert.equal(await run("request", { amount: "50" }), "active");
  state.stripeError = false;
  state.payments = [payout];
  assert.equal(await run("cancel", { notExecuted: "yes" }), "review");
  state.payments = [];
  assert.equal(await run("cancel", { notExecuted: "yes" }), "canceled");
  assert.equal(state.row.status, "CANCELLED");
  assert.equal(state.transitions.at(-1).evidence.noPayoutsInStripe, true);
});

test("PAYOUT only links verified platform payouts and rejects reusing one on a second request", async () => {
  const { state, run, payout } = await prepare();
  for (const changes of [{ livemode: true }, { destination: "ba_another" }, { currency: "eur" }, { amount: 5001 }]) {
    state.payments = [{ ...payout, ...changes }];
    assert.equal(await run("reconcile", { payoutId: payout.id }), "review");
    assert.equal(state.row.status, "REVIEW_REQUIRED");
    assert.equal(state.row.stripePayoutId, undefined);
  }
  state.accountId = "acct_wrong";
  state.payments = [payout];
  assert.equal(await run("reconcile", { payoutId: payout.id }), "review");
  state.accountId = "acct_platform";
  assert.equal(await run("reconcile", { payoutId: payout.id }), "reconciled");
  assert.equal(state.row.status, "PROCESSING");
  assert.equal(await run("request", { amount: "50" }), "active");
  state.payments = [{ ...payout, status: "paid" }];
  assert.deepEqual((await Promise.all([run("reconcile", { payoutId: payout.id }), run("reconcile", { payoutId: payout.id })])).sort(), ["active", "reconciled"]);
  assert.equal(state.row.status, "COMPLETED");
  assert.equal(state.row.stripePayoutId, payout.id);
  assert.equal(state.row.activeKey, null);
  state.other.push({ ...state.row, id: "qa_other", status: "APPROVED", stripePayoutId: null });
  assert.equal(await run("reconcile", { requestId: "qa_other", payoutId: payout.id }), "duplicate");
});

test("PAYOUT retains the lock until a failed bank payout has an available verified return", async () => {
  const { state, run, payout } = await prepare();
  state.payments = [{ ...payout, status: "failed", failure_code: "account_closed",
    failure_balance_transaction: "txn_return", balance_transaction: "txn_debit" }];
  state.transactions.txn_debit = movement("txn_debit", "payout", payout.id, -5000, 0);
  state.transactions.txn_return = movement("txn_return", "payout_failure", payout.id, 5000, 0, "pending");
  assert.equal(await run("reconcile", { payoutId: payout.id }), "review");
  assert.equal(state.row.status, "REVIEW_REQUIRED");
  assert.equal(state.row.stripePayoutId, payout.id);
  assert.equal(await run("request", { amount: "50" }), "active");
  state.transactions.txn_return.status = "available";
  assert.equal(await run("reconcile", { payoutId: payout.id }), "reconciled");
  assert.equal(state.row.status, "FAILED");
  assert.equal(state.transitions.at(-1).evidence.returnedId, "txn_return");
  assert.equal(await run("request", { amount: "50" }), "requested");
});
