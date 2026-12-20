const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const Stripe = require("stripe");
const ts = require("typescript");

const webhook = new Stripe("sk_test_mock").webhooks;
const secret = "whsec_payments_mock";
const db = "postgresql://test.invalid/staging";
const dbHash = createHash("sha256").update(db).digest("hex");
const metadata = { bookingId: "booking", type: "rental_agreed_refund" };
const refund = {
  id: "re_123", object: "refund", metadata, charge: "ch_123", payment_intent: "pi_123",
  currency: "pln", amount: 9000, status: "pending",
};

function harness(overrides = {}) {
  const env = {
    VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "staging", APP_URL: "https://stagingmojaszafa.eu",
    DATABASE_URL: db, STAGING_CRON_DATABASE_URL_SHA256: dbHash,
    STRIPE_SECRET_KEY: "sk_test_mock", STRIPE_WEBHOOK_SECRET: secret, ...overrides,
  };
  const state = {
    writes: [], bookingWrites: [], reads: 0, transactions: 0, platform: "acct_platform",
    current: { ...refund }, charge: { id: refund.charge, currency: "pln", payment_intent: refund.payment_intent, livemode: false },
    entry: { id: "operation", status: "IN_FLIGHT", lastErrorCode: null, stripeId: refund.id, amount: refund.amount,
      params: { metadata, payment_intent: refund.payment_intent, amount: refund.amount },
      booking: { paymentRef: refund.payment_intent, depositCents: 0, paymentStatus: "PAID", rentRefundedCents: 0, refundedAt: null, settlementCompletedAt: null, settlementLegacyReview: false, renterCancellation: null } },
  };
  const prisma = {
    async $transaction(callback) {
      state.transactions++;
      return callback({
        $queryRaw: async strings => assert.match(strings.join(""), /FOR UPDATE/),
        booking: { update: async ({ data }) => { state.bookingWrites.push(data); Object.assign(state.entry.booking, data); } },
        settlementOperation: {
          findUnique: async () => state.entry,
          update: async ({ data }) => { state.writes.push(data); Object.assign(state.entry, data); },
        },
      });
    },
  };
  const mocks = {
    "@/app/lib/prisma": { prisma },
    "@/app/lib/reviewInvitations": {},
    "@/app/lib/mailer": {},
    "@/app/lib/stripeDisputes": {},
    stripe: class {
      webhooks = webhook;
      accounts = { retrieve: async () => ({ id: state.platform }) };
      refunds = { retrieve: async () => { state.reads++; return state.current; } };
      charges = { retrieve: async () => state.charge };
    },
  };
  const modules = new Map();
  function load(file) {
    if (modules.has(file)) return modules.get(file);
    const exports = {};
    const source = readFileSync(path.join(__dirname, "..", file), "utf8");
    const js = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    new Function("exports", "require", "process", "console", js)(exports, name =>
      mocks[name] ?? (name.startsWith("@/") ? load(name.slice(2) + ".ts") : require(name)),
    { env }, { error() {} });
    modules.set(file, exports);
    return exports;
  }
  const route = load("app/api/stripe/webhook/route.ts");
  function send({ event = {}, object = refund, signingSecret = secret } = {}) {
    const body = JSON.stringify({ type: "refund.updated", livemode: false, data: { object }, ...event });
    const signature = webhook.generateTestHeaderString({ payload: body, secret: signingSecret });
    return route.POST(new Request("https://stagingmojaszafa.eu/api/stripe/webhook", {
      method: "POST", body, headers: { "stripe-signature": signature },
    }));
  }
  return { send, state };
}

test("Payments webhook rejects signature, event mode and scope mismatches before database access", async () => {
  const { send, state } = harness();
  for (const input of [
    { signingSecret: "whsec_other" },
    { event: { livemode: true } },
    { event: { account: "acct_connected" } },
    { event: { context: "acct_other" } },
    { event: { type: "payment_intent.succeeded" }, object: { object: "payment_intent", livemode: true } },
    { event: { type: "charge.refunded" }, object: { object: "charge", livemode: true } },
  ]) assert.equal((await send(input)).status, 400);
  assert.equal(state.transactions, 0);
});

test("Rental refund deliveries record current pending, successful or failed state without moving funds", async () => {
  const { send, state } = harness();
  assert.equal((await send({ event: { type: "refund.created" } })).status, 200);
  assert.equal(state.entry.status, "PENDING");
  state.current.status = "succeeded";
  assert.equal((await send()).status, 200);
  assert.equal((await send({ object: { ...refund, status: "pending" } })).status, 200);
  assert.equal(state.writes.length, 2);
  assert.equal(state.entry.status, "SUCCEEDED");
  state.current = { ...refund, status: "failed", failure_reason: "expired_or_canceled_card" };
  assert.equal((await send({ event: { type: "refund.failed" } })).status, 200);
  assert.equal(state.entry.status, "FAILED");
  assert.equal(state.entry.lastErrorCode, "expired_or_canceled_card");
});

test("Rental refund reconciliation rejects mismatched data and retries an early delivery", async () => {
  const { send, state } = harness();
  assert.equal((await send({ object: { ...refund, id: "re_other" } })).status, 200);
  assert.equal(state.reads, 0);
  state.entry.startedAt = new Date();
  state.entry.stripeId = null;
  assert.equal((await send()).status, 500);
  state.entry.stripeId = refund.id;
  for (const data of [{ amount: 1 }, { currency: "eur" }, { payment_intent: "pi_other" }]) {
    state.current = { ...refund, ...data };
    assert.equal((await send()).status, 500);
  }
  state.current = refund;
  state.charge.livemode = true;
  assert.equal((await send()).status, 500);
  assert.equal(state.writes.length, 0);
});

test("LIVE payment events require explicit enablement, production identity, approved DB and platform", async () => {
  const config = {
    VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main", APP_URL: "https://mojaszafa.com",
    STRIPE_SECRET_KEY: "sk_live_mock", STRIPE_LIVE_PLATFORM_ACCOUNT_ID: "acct_platform",
    STRIPE_LIVE_DATABASE_URL_SHA256: dbHash,
  };
  const delivery = { event: { livemode: true } };
  const enabled = { ...config, STRIPE_LIVE_EVENTS_ENABLED: "true" };
  for (const env of [config, { ...enabled, APP_URL: "https://stagingmojaszafa.eu" },
    { ...enabled, VERCEL_ENV: "preview" }, { ...enabled, DATABASE_URL: "postgresql://test.invalid/other" }]) {
    const { send, state } = harness(env);
    assert.equal((await send(delivery)).status, 404);
    assert.equal(state.transactions, 0);
  }
  const { send, state } = harness(enabled);
  state.platform = "acct_wrong";
  assert.equal((await send(delivery)).status, 500);
  assert.equal(state.transactions, 0);
  state.platform = "acct_platform";
  state.charge.livemode = true;
  assert.equal((await send(delivery)).status, 200);
  assert.equal(state.entry.status, "PENDING");
});

test("A late failed refund repairs an already reconciled journal and booking only once", async () => {
  const { send, state } = harness();
  state.entry.status = "FAILED";
  state.entry.lastErrorCode = "expired_or_canceled_card";
  Object.assign(state.entry.booking, { paymentStatus: "REFUNDED", rentRefundedCents: 9000, refundedAt: new Date(), settlementCompletedAt: new Date(), renterCancellation: { refundId: refund.id, amountCents: 9000, paymentIntent: refund.payment_intent, status: "SUCCEEDED" } });
  state.current = {...refund, status: "failed", failure_reason: "expired_or_canceled_card"};
  for (let i=0;i<2;i++) assert.equal((await send({ event: { type: "refund.failed" } })).status, 200);
  assert.equal(state.writes.length, 0);
  assert.equal(state.bookingWrites.length, 1);
  assert.equal(state.entry.booking.paymentStatus, "PAID");
  assert.equal(state.entry.booking.rentRefundedCents, 0);
  assert.equal(state.entry.booking.settlementCompletedAt, null);
  assert.equal(state.entry.booking.settlementLegacyReview, true);
  assert.equal(state.entry.booking.renterCancellation.status, "FAILED");
});