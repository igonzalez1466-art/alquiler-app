const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { renderToStaticMarkup } = require("react-dom/server");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");

function harness(initial = {}) {
  const state = { user: "one", isolated: true, mode: "staging", failed: [], calls: [], ...initial };
  const ownerId = { one: "acct_one", two: "acct_two", none: null };
  const statuses = ["pending", "in_transit", "paid", "failed", "canceled"];
  const fixtures = {
    one: { last4: "1234", amount: 12500, interval: "weekly" },
    two: { last4: "6789", amount: 98765, interval: "daily" },
  };
  function read(method, account, fixture) {
    state.calls.push([method, account]);
    assert.equal(account, ownerId[state.user]);
    if (state.failed.includes(method)) throw new Error("PRIVATE_STRIPE_FAILURE");
    return fixture(fixtures[state.user]);
  }
  class StripeMock {
    accounts = {
      retrieve: async id => read("account", id, () => ({
        id: state.wrongAccount ? "acct_two" : id, details_submitted: true, payouts_enabled: true,
        capabilities: { transfers: "active" }, type: "express", metadata: { userId: state.metadataUser ?? state.user },
      })),
      listExternalAccounts: async (id, params) => read("bank", id, f => {
        assert.equal(params.object, "bank_account");
        return { has_more: false, data: state.noBank ? [] : [{
          id: "ba_private", object: "bank_account", currency: "pln", last4: f.last4,
          default_for_currency: true, account_holder_name: "PRIVATE_BANK_HOLDER",
        }] };
      }),
    };
    balanceSettings = { retrieve: async (_, options) => read("settings", options.stripeAccount, f => ({
      payments: { payouts: { status: "enabled", schedule: { interval: f.interval, weekly_payout_days: ["monday"] } } },
    })) };
    balance = { retrieve: async (_, options) => read("balance", options.stripeAccount, f => ({
      livemode: Boolean(state.live), available: [{ amount: f.amount, currency: "pln" }], pending: [{ amount: 123, currency: "pln" }],
    })) };
    payouts = { list: async (_, options) => read("payouts", options.stripeAccount, f => ({
      has_more: false, data: state.noHistory ? [] : [...statuses, "paid"].map((status, index) => ({
        id: "po_" + index, type: index === 5 ? "card" : "bank_account", status, livemode: false,
        amount: index === 5 ? 50055 : f.amount, currency: "pln", created: 1795996800, arrival_date: 1796083200,
        failure_code: "account_closed", failure_message: "PRIVATE_RAW_FAILURE",
        reconciliation_status: "completed", metadata: { bookingNumber: "998877" },
      })),
    })) };
  }
  const controllers = {
    "@/app/components/PolandLocationField": () => null,
    "@/app/lib/polandLocation": {profilePlace:()=>null},
    "./locationActions": {saveHomeLocation() {}},
    "@/app/components/ProfileAvatar": () => null,
    "stripe": StripeMock,
    "next/link": ({ children }) => children,
    "next/navigation": { redirect: url => { throw new Error(url); } },
    "@/app/lib/auth": { getSession: async () => ({ user: { id: state.user } }) },
    "@/app/lib/prisma": { prisma: {
      user: { findUnique: async ({ where }) => {
        assert.equal(where.id, state.user);
        return { id: where.id, stripeAccountId: ownerId[where.id], email: "test@example.invalid" };
      } },
      stripePayoutSnapshot: { findMany: async ({ where }) => {
        assert.equal(where.stripeAccountId, ownerId[state.user]);
        assert.equal(where.connected, true);
        return state.tracked ?? [];
      } },
    } },
    "@/app/lib/stagingCancellationCron": { isIsolatedStaging: () => state.isolated },
    "@/app/lib/identityRequirement": { hasRequiredIdentity: () => false, safeIdentityReturn: () => null },
    "@/app/lib/identityVerification": { identityView: () => ({}) },
    "@/app/lib/phoneVerification": { maskPhone: () => "", verifiedPhone: () => null },
    "./connectActions": { startStripeConnectOnboarding() {}, openStripeConnectDashboard() {} },
  };
  const env = state.mode === "staging"
    ? { VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "staging", STRIPE_SECRET_KEY: "sk_test_mock" }
    : { VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main", STRIPE_SECRET_KEY: "sk_live_mock" };

  function load(file) {
    const exports = {};
    const code = ts.transpileModule(fs.readFileSync(path.join(root, file), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    new Function("exports", "require", "process", code)(exports, name => {
      if (Object.hasOwn(controllers, name)) return controllers[name];
      if (name === "./bankPayouts" || name === "@/app/lib/stripeFinance" || name === "@/app/lib/payoutTracking") return load((name.startsWith("@/") ? name.slice(2) : "app/account/bankPayouts") + ".ts");
      if (name === "./BankPayoutHistory") return load("app/account/BankPayoutHistory.tsx");
      if (name.startsWith("./")) return () => null;
      return require(name);
    }, { env });
    return exports;
  }
  const page = load("app/account/page.tsx").default;
  return {
    state,
    render: async (params = {}) => renderToStaticMarkup(await page({ searchParams: Promise.resolve(params) })),
  };
}

test("PAYOUT history uses the signed-in owner's account for every Stripe request", async () => {
  const { state, render } = harness();
  const one = await render({ stripeAccount: "acct_two", owner: "two" });
  assert.match(one, /•••• 1234 · PLN/);
  assert.doesNotMatch(one, /6789|acct_one|acct_two|ba_private|PRIVATE_BANK_HOLDER/);
  assert.deepEqual(state.calls.map(([method]) => method), ["account", "bank", "settings", "balance", "payouts"]);
  state.user = "two";
  const two = await render({ stripeAccount: "acct_one" });
  assert.match(two, /•••• 6789 · PLN/);
  assert.doesNotMatch(two, /1234|125,00/);
  state.user = null;
  const calls = state.calls.length;
  await assert.rejects(render, /login/);
  assert.equal(state.calls.length, calls);
});

test("PAYOUT history refuses an inconsistent Stripe account and confines payout reads to isolated staging", async () => {
  for (const flags of [{ wrongAccount: true }, { metadataUser: "two" }, { isolated: false }, { mode: "production" }]) {
    const { state, render } = harness(flags);
    const html = await render();
    assert.ok(state.calls.every(([method]) => method === "account"));
    if (flags.isolated === false) assert.equal(state.calls.length, 0);
    assert.doesNotMatch(html, /•••• 1234|Otwórz Stripe Express/);
  }
});

test("PAYOUT history renders all five bank states, dates, balance, cadence and safe failure details", async () => {
  const html = await harness().render();
  for (const label of ["Oczekująca", "W drodze", "Zrealizowana", "Nieudana", "Anulowana", "Rachunek bankowy jest zamknięty",
    "Przewidywana data wpływu", "30 lis 2026", "1 gru 2026", "Co tydzień · poniedziałek", "Konto aktywne", "Otwórz Stripe Express"]) assert.ok(html.includes(label), label);
  assert.match(html, /125,00/);
  assert.match(html, /1,23/);
  assert.doesNotMatch(html, /PRIVATE_RAW_FAILURE|500,55/);
});

test("PAYOUT history keeps confirmed absence of a bank and payouts distinct from a failed read", async () => {
  const noBank = await harness({ noBank: true, noHistory: true }).render();
  assert.match(noBank, /Brak rachunku bankowego/);
  assert.match(noBank, /Brak wypłat bankowych/);
  const disconnected = harness({ user: "none" });
  assert.match(await disconnected.render(), /Konto niepołączone/);
  assert.equal(disconnected.state.calls.length, 0);
});

test("PAYOUT history shows unavailable for partial Stripe failures without inventing a zero balance", async () => {
  const html = await harness({ failed: ["bank", "balance", "payouts"] }).render();
  assert.match(html, /Saldo dostępne w Stripe<\/dt><dd>Dane niedostępne/);
  assert.match(html, /Saldo oczekujące w Stripe<\/dt><dd>Dane niedostępne/);
  assert.match(html, /Co tydzień/);
  assert.doesNotMatch(html, /PRIVATE_STRIPE_FAILURE|Brak rachunku bankowego|0,00/);
  const wrongMode = await harness({ live: true }).render();
  assert.doesNotMatch(wrongMode, /125,00|•••• 1234/);
});

test("PAYOUT history shows bank payout totals separately and never attributes amounts to individual bookings", async () => {
  const html = await harness().render();
  assert.match(html, /osobny ruch z salda Stripe na Twój rachunek/);
  assert.match(html, /Jedna wypłata może obejmować kilka rezerwacji/);
  assert.doesNotMatch(html, /998877|reconciliation_status|createPayout/);
});

test("PAYOUT owner sees a Polish failure alert, a clearly marked webhook fallback, and disagreement with Stripe", async () => {
  const tracked = [{ payoutId: "po_0", amount: 12500, currency: "pln", status: "failed", failureCode: "account_closed",
    createdAt: new Date(1795996800 * 1000), arrivalAt: new Date(1796083200 * 1000), observedAt: new Date() }];
  const { render, state } = harness({ tracked });
  const live = await render();
  assert.match(live, /Oczekująca.*Różnica względem zapisu webhooka \(status, powód niepowodzenia\)/);
  state.failed = ["payouts", "balance"];
  const cached = await render();
  assert.match(cached, /Poniżej ostatni zapis webhooka/);
  assert.match(cached, /wypłata bankowa nie powiodła się/);
  assert.match(cached, /Otwórz Stripe Express/);
  assert.match(cached, /Saldo dostępne w Stripe<\/dt><dd>Dane niedostępne/);
});
