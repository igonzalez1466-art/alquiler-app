const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

const db = "postgresql://test.invalid/synthetic";
const platform = "acct_synthetic";
const live = {
  VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main", APP_URL: "https://mojaszafa.com",
  PROD_VERIFICATION_PILOT_USER_IDS: "owner,renter", DATABASE_URL: db,
  STRIPE_SECRET_KEY: "sk_live_mock", STRIPE_WEBHOOK_SECRET: "whsec_payments_mock",
  STRIPE_LIVE_PLATFORM_ACCOUNT_ID: platform, STRIPE_LIVE_EVENTS_ENABLED: "true",
  STRIPE_LIVE_DATABASE_URL_SHA256: createHash("sha256").update(db).digest("hex"),
};

function harness(paymentRef, overrides = {}, account = platform, intent = {}) {
  const env = { ...live, ...overrides };
  const calls = [];
  const booking = {
    id: "booking", renterId: "renter", ownerId: "owner", listingId: "item", paymentRef,
    status: "AWAITING_PAYMENT", paymentStatus: "PENDING", paymentDueAt: new Date(Date.now() + 60000),
    rentAmountCents: 4800, depositCents: 0,
  };
  const result = {
    id: "pi_mock", currency: "pln", amount: 4800, metadata: { bookingId: booking.id },
    client_secret: "mock-client-secret", status: "requires_payment_method", livemode: true, ...intent,
  };
  class FakeStripe {
    accounts = { retrieve: async () => {
      calls.push("platform");
      if (!account) throw new Error("Platform unavailable");
      return { id: account };
    } };
    paymentIntents = {
      create: async (params, options) => {
        calls.push("create");
        assert.equal(params.amount, booking.rentAmountCents);
        assert.equal(params.metadata.bookingId, booking.id);
        assert.equal(options.idempotencyKey, "booking-rent-v2-booking");
        return result;
      },
      retrieve: async id => { calls.push("retrieve"); assert.equal(id, paymentRef); return result; },
    };
  }
  const tx = {
    $queryRaw: async () => [],
    booking: {
      findUnique: async () => booking,
      update: async ({ data }) => { calls.push("write"); assert.equal(data.paymentRef, result.id); },
    },
  };
  const mocks = {
    stripe: FakeStripe,
    "next-auth": { getServerSession: async () => ({ user: { id: "renter" } }) },
    "@/auth.config": { authConfig: {} },
    "@/app/lib/prisma": { prisma: { $transaction: fn => fn(tx) } },
    "@/app/lib/identityRequirement": { getRequiredIdentity: async () => true },
    "@/app/lib/bookingRestrictions": { assertBookingAccountsAvailable: async () => {} },
  };
  function load(file) {
    const exports = {};
    const js = ts.transpileModule(readFileSync(path.join(__dirname, "..", file), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    new Function("exports", "require", "process", js)(exports, name =>
      mocks[name] ?? (name.startsWith("@/") ? load(name.slice(2) + ".ts") : require(name)), { env });
    return exports;
  }
  const route = load("app/api/stripe/create-intents/route.ts");
  return {
    calls,
    post: () => route.POST(new Request("http://localhost/api/stripe/create-intents", {
      method: "POST", body: JSON.stringify({ bookingId: booking.id, amount: 1 }),
    })),
  };
}

for (const ref of [null, "pi_mock"]) {
  const operation = ref ? "reuse" : "create";
  for (const [label, overrides] of [
    ["events disabled", { STRIPE_LIVE_EVENTS_ENABLED: "false" }],
    ["events absent", { STRIPE_LIVE_EVENTS_ENABLED: undefined }],
    ["missing signing secret", { STRIPE_WEBHOOK_SECRET: undefined }],
    ["invalid signing secret", { STRIPE_WEBHOOK_SECRET: "   " }],
    ["wrong branch", { VERCEL_GIT_COMMIT_REF: "other" }],
    ["wrong environment", { VERCEL_ENV: "preview" }],
    ["wrong origin", { APP_URL: "https://qa.invalid" }],
    ["wrong database", { DATABASE_URL: db + "_other" }],
    ["missing platform", { STRIPE_LIVE_PLATFORM_ACCOUNT_ID: undefined }],
    ["test key in production", { STRIPE_SECRET_KEY: "sk_test_mock" }],
  ]) {
    test(operation + ": deny " + label + " before any Stripe call", async () => {
      const flow = harness(ref, overrides);
      const res = await flow.post();
      assert.equal(res.status, 503);
      assert.doesNotMatch(await res.text(), /mock-client-secret|clientSecret/);
      assert.deepEqual(flow.calls, []);
    });
  }
  for (const account of ["acct_other", null]) {
    test(operation + ": reject mismatched or unavailable platform " + account, async () => {
      const flow = harness(ref, {}, account);
      const res = await flow.post();
      assert.equal(res.status, 503);
      assert.doesNotMatch(await res.text(), /mock-client-secret|clientSecret/);
      assert.deepEqual(flow.calls, ["platform"]);
    });
  }
  test(operation + ": non-invited owner rejected before platform lookup", async () => {
    const flow = harness(ref, { PROD_VERIFICATION_PILOT_USER_IDS: "renter" });
    assert.equal((await flow.post()).status, 403);
    assert.deepEqual(flow.calls, []);
  });
  test(operation + ": reject intent from another mode before persisting or returning its secret", async () => {
    const flow = harness(ref, {}, platform, { livemode: false });
    const res = await flow.post();
    assert.equal(res.status, 409);
    assert.doesNotMatch(await res.text(), /mock-client-secret|clientSecret/);
    assert.deepEqual(flow.calls, ["platform", ref ? "retrieve" : "create"]);
  });
  test(operation + ": matching LIVE configuration and platform, SDK simulated", async () => {
    const flow = harness(ref);
    const res = await flow.post();
    assert.equal(res.status, 200);
    assert.equal((await res.json()).clientSecret, "mock-client-secret");
    assert.deepEqual(flow.calls, ref ? ["platform", "retrieve"] : ["platform", "create", "write"]);
  });
}
