const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { createHash } = require("node:crypto");
const Stripe = require("stripe");
const ts = require("typescript");

const webhook = new Stripe("sk_test_mock").webhooks;
const platformSecret = "whsec_platform_mock";
const connectSecret = "whsec_connect_mock";
const created = 1796000000;
const payout = {
  id: "po_123", object: "payout", livemode: false, status: "pending", type: "bank_account",
  amount: 12345, currency: "pln", created, arrival_date: created + 86400, failure_code: null,
};

function harness(overrides = {}) {
  const state = { current: payout, events: new Map(), snapshots: new Map(), reads: [], transactions: 0, ...overrides };
  const db = "postgresql://test.invalid/staging";
  const env = {
    VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "staging", APP_URL: "https://stagingmojaszafa.eu",
    DATABASE_URL: db, STAGING_CRON_DATABASE_URL_SHA256: createHash("sha256").update(db).digest("hex"),
    STRIPE_SECRET_KEY: "sk_test_mock", STRIPE_PAYOUT_PLATFORM_WEBHOOK_SECRET: platformSecret,
    STRIPE_PAYOUT_CONNECT_WEBHOOK_SECRET: connectSecret, ...overrides.env,
  };
  let queue = Promise.resolve();
  const prisma = {
    async $transaction(callback) {
      state.transactions++;
      let release;
      const writes = [];
      try {
        await callback({
          async $queryRaw(parts, ...values) {
            assert.match(parts.join(""), /pg_advisory_xact_lock/);
            assert.match(values[0], /^acct_/);
            assert.equal(values[1], payout.id);
            const previous = queue;
            queue = new Promise(resolve => { release = resolve; });
            await previous;
          },
          stripePayoutEvent: {
            findUnique: async ({ where }) => state.events.get(where.id),
            create: async ({ data }) => {
              if (state.databaseError) throw Error("database down");
              writes.push(() => state.events.set(data.id, data));
            },
          },
          stripePayoutSnapshot: { upsert: async ({ create }) => {
            writes.push(() => state.snapshots.set(create.stripeAccountId + ":" + create.payoutId, create));
          } },
        });
        for (const write of writes) write();
      } finally { release?.(); }
    },
  };
  function load(file, dependencies) {
    const exports = {};
    const js = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    new Function("exports", "require", "process", js)(exports, name => dependencies[name] ?? require(name), { env });
    return exports;
  }
  const staging = load("app/lib/stagingCancellationCron.ts", {});
  const route = load("app/api/stripe/payouts/webhook/[scope]/route.ts", {
    "@/app/lib/prisma": { prisma },
    "@/app/lib/stagingCancellationCron": staging,
    stripe: class {
      webhooks = webhook;
      accounts = { retrieve: async () => ({ id: "acct_platform" }) };
      payouts = { retrieve: async (id, _, options) => {
        state.reads.push([id, options]);
        if (state.stripeError) throw Error("stripe down");
        return state.readCurrent ? state.readCurrent() : state.current;
      } };
    },
  });
  function send({ scope = "connect", type = "payout.created", id = "evt_1", payload = payout, account = "acct_owner",
    secret = scope === "connect" ? connectSecret : platformSecret, live = false, eventCreated = created } = {}) {
    const body = JSON.stringify({ id, type, created: eventCreated, livemode: live, data: { object: payload },
      ...(scope === "connect" ? { account } : {}) });
    const signature = webhook.generateTestHeaderString({ payload: body, secret });
    return route.POST(new Request("https://stagingmojaszafa.eu/api/stripe/payouts/webhook/" + scope,
      { method: "POST", body, headers: { "stripe-signature": signature } }), { params: Promise.resolve({ scope }) });
  }
  return { send, state };
}

test("PAYOUT webhook tracks the current Stripe state for all five event types and both account scopes", async () => {
  const { send, state } = harness();
  const cases = [["created", "pending"], ["updated", "in_transit"], ["paid", "paid"], ["failed", "failed"], ["canceled", "canceled"]];
  for (const [index, [event, status]] of cases.entries()) {
    state.current = { ...payout, status, failure_code: status === "failed" ? "account_closed" : null };
    assert.equal((await send({ id: "evt_" + index, type: "payout." + event })).status, 204);
    const saved = state.snapshots.get("acct_owner:po_123");
    assert.equal(saved.status, status);
    assert.equal(saved.failureCode, state.current.failure_code);
    assert.equal(saved.amount, 12345);
    assert.equal(saved.arrivalAt.getTime(), payout.arrival_date * 1000);
    assert.equal(saved.connected, true);
  }
  assert.equal((await send({ id: "evt_platform", scope: "platform" })).status, 204);
  assert.equal(state.snapshots.get("acct_platform:po_123").connected, false);
  assert.equal(state.reads.at(-1)[1], undefined);
  assert.deepEqual(state.reads[0][1], { stripeAccount: "acct_owner" });
});

test("PAYOUT webhook rejects bad signatures, cross-scope secrets, live events and unsafe environments", async () => {
  const { send, state } = harness();
  for (const input of [{ secret: "whsec_wrong" }, { secret: platformSecret }, { live: true }, { account: null },
    { payload: { ...payout, livemode: true } }]) assert.equal((await send(input)).status, 400);
  assert.equal(state.transactions, 0);
  for (const env of [{ VERCEL_ENV: "production" }, { VERCEL_GIT_COMMIT_REF: "main" },
    { STAGING_CRON_DATABASE_URL_SHA256: "unexpected" }, { STRIPE_SECRET_KEY: "sk_live_mock" }]) {
    const rejected = harness({ env });
    assert.equal((await rejected.send()).status, 404);
    assert.equal(rejected.state.transactions, 0);
  }
  const inactive = harness({ env: { STRIPE_PAYOUT_CONNECT_WEBHOOK_SECRET: undefined } });
  assert.equal((await inactive.send()).status, 503);
  assert.equal(inactive.state.transactions, 0);
  assert.equal((await send({ type: "payment_intent.succeeded" })).status, 204);
  assert.equal(state.reads.length, 0);
});

test("PAYOUT webhook deduplicates concurrent deliveries and ignores out-of-order snapshots", async () => {
  const { send, state } = harness();
  state.current = { ...payout, status: "failed", failure_code: "account_closed" };
  assert.deepEqual((await Promise.all([send(), send(), send()])).map(response => response.status), [204, 204, 204]);
  assert.equal(state.reads.length, 1);
  assert.equal(state.events.size, 1);
  assert.equal((await send({ id: "evt_old", type: "payout.paid", eventCreated: created - 10, payload: { ...payout, status: "paid" } })).status, 204);
  assert.equal(state.snapshots.get("acct_owner:po_123").status, "failed");
  assert.equal(state.events.size, 2);

  let release;
  let observed;
  const firstObservation = new Promise(resolve => { observed = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  state.readCurrent = async () => {
    const snapshot = state.current;
    observed();
    await gate;
    return snapshot;
  };
  state.current = { ...payout, status: "in_transit" };
  const first = send({ id: "evt_first", type: "payout.updated" });
  await firstObservation;
  state.current = { ...payout, status: "failed", failure_code: "account_closed" };
  const second = send({ id: "evt_second", type: "payout.failed" });
  release();
  assert.deepEqual((await Promise.all([first, second])).map(response => response.status), [204, 204]);
  assert.equal(state.snapshots.get("acct_owner:po_123").status, "failed");
});

test("PAYOUT webhook leaves a failed Stripe or database attempt retryable with no half-written snapshot", async () => {
  const { send, state } = harness({ stripeError: true });
  assert.equal((await send()).status, 503);
  assert.equal(state.events.size, 0);
  state.stripeError = false;
  state.databaseError = true;
  assert.equal((await send()).status, 503);
  assert.equal(state.snapshots.size, 0);
  assert.equal(state.events.size, 0);
  state.databaseError = false;
  assert.equal((await send()).status, 204);
  assert.equal(state.snapshots.size, 1);
  assert.equal(state.events.size, 1);
});
