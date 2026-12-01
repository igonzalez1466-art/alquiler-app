const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { renderToStaticMarkup } = require("react-dom/server");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const payout = {
  id: "po_ig", amount: 15000, currency: "pln", type: "bank_account", status: "paid", livemode: false,
  automatic: true, reconciliation_status: "completed", created: 1795996800, arrival_date: 1796083200,
  destination: { id: "ba_private", object: "bank_account", last4: "1234", currency: "pln", account_number: "PRIVATE_BANK" },
  balance_transaction: "txn_debit",
};
const row = (id, type, amount, fee, source, status = "available") => ({
  id, type, amount, fee, net: amount - fee, source, status, currency: "pln", created: 1795996800, reporting_category: type,
});
const debit = row("txn_debit", "payout", -15000, 0, "po_ig", "pending");
const sources = [
  row("txn_a", "payment", 10000, 200, { id: "py_a", object: "charge", source_transfer: "tr_first" }),
  row("txn_b", "payment", 5000, 0, { id: "py_b", object: "charge", source_transfer: "tr_second" }),
  row("txn_c", "payment", 700, 0, { id: "py_c", object: "charge", source_transfer: "tr_unknown", metadata: { bookingNumber: "999999" } }),
  row("txn_fee", "stripe_fee", -300, 0, null),
  row("txn_adjustment", "adjustment", 50, 0, null),
  row("txn_reversal", "transfer_refund", -250, 0, "trr_reversal"),
];

function harness(initial = {}) {
  const state = { role: "ADMIN", user: "admin", isolated: true, payouts: [payout], movements: [debit, ...sources], calls: [], ...initial };
  class StripeMock {
    balance = { retrieve: async (_, options) => {
      state.balanceAccount = options?.stripeAccount;
      return { livemode: false, pending: state.pending ?? [] };
    } };
    payouts = { list: (params, options) => {
      state.calls.push(["payouts", params, options]);
      return { autoPagingToArray: async () => {
        if (state.failedList) throw Error("PRIVATE_STRIPE");
        return state.payouts;
      } };
    } };
    balanceTransactions = {
      list: (params, options) => {
        state.calls.push(["movements", params, options]);
        return { autoPagingToArray: async () => {
          if (state.failedMovements) throw Error("PRIVATE_STRIPE");
          return params.payout ? state.movements : state.pendingLedger ?? [];
        } };
      },
      retrieve: async (id, _, options) => {
        state.calls.push(["return", id, options]);
        if (state.failedReturn) throw Error("PRIVATE_STRIPE");
        return id === "txn_debit" ? debit : state.returned;
      },
    };
  }
  const mocks = {
    stripe: StripeMock,
    "./PlatformPayouts": () => null,
    "next/link": ({ children }) => children,
    "next/navigation": { redirect: url => { throw Error(url); }, notFound: () => { throw Error("notFound"); } },
    "@/app/lib/auth": { getSession: async () => ({ user: { id: state.user } }) },
    "@/app/lib/stagingCancellationCron": { isIsolatedStaging: () => state.isolated },
    "@/app/lib/prisma": { prisma: {
      user: {
        findUnique: async () => ({ role: state.role }),
        findMany: async () => [{ id: "user_ig", name: "IG", email: null, stripeAccountId: "acct_ig" }],
      },
      booking: { findMany: async ({ where }) => {
        state.calls.push(["bookings", where]);
        return [{ bookingNumber: 10142, ownerTransferId: "tr_first" }, { bookingNumber: 10143, ownerTransferId: "tr_second" }];
      } },
      stripePayoutSnapshot: { findMany: async ({ where }) => {
        state.trackingScope = where;
        return state.tracked ?? [];
      } },
    } },
  };
  function load(file) {
    const exports = {};
    const code = ts.transpileModule(readFileSync(path.join(root, file), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    new Function("exports", "require", "process", code)(exports, name => {
      if (Object.hasOwn(mocks, name)) return mocks[name];
      if (name.startsWith("@/")) return load(name.slice(2) + ".ts");
      if (name.startsWith("./")) return load(path.posix.join(path.posix.dirname(file), name + (name === "./AdminBankPayouts" ? ".tsx" : ".ts")));
      return require(name);
    }, { env: { VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "staging", STRIPE_SECRET_KEY: "sk_test_private" } });
    return exports;
  }
  const component = load("app/admin/finance/AdminBankPayouts.tsx").default;
  const page = load("app/admin/finance/page.tsx").default;
  const verifyPage = () => page({ searchParams: Promise.resolve({ tab: "payouts" }) });
  const render = async (filters = { scope: "user_ig", payout: "po_ig" }, days = null) =>
    renderToStaticMarkup(await component({ stripe: new StripeMock(), days, filters }));
  return { render, verifyPage, state };
}

test("Admin PAYOUT requires an authenticated admin and isolated STAGING before Stripe access", async () => {
  for (const [flags, error] of [[{ user: null }, /login/], [{ role: "USER" }, /notFound/], [{ isolated: false }, null]]) {
    const h = harness(flags);
    if (error) await assert.rejects(h.verifyPage, error);
    else assert.match(renderToStaticMarkup(await h.verifyPage()), /izolacji STAGING/);
    assert.deepEqual(h.state.calls, []);
  }
  const h = harness();
  assert.ok(JSON.stringify(await h.verifyPage()).includes("Wypłaty bankowe"));
});

test("Admin PAYOUT reconciles grouped Stripe items and only links exact, owner-scoped booking evidence", async () => {
  const { render, state } = harness();
  const html = await render();
  assert.match(html, /Kwota wypłaty uzgodniona/);
  assert.match(html, /Rezerwacja #10142/);
  assert.match(html, /Rezerwacja #10143/);
  assert.match(html, /Brak potwierdzonego powiązania/);
  assert.match(html, /Opłata Stripe/);
  assert.match(html, /Korekta/);
  assert.match(html, /Cofnięcie operacji/);
  assert.match(html, /•••• 1234 · PLN/);
  assert.doesNotMatch(html, /999999|PRIVATE_BANK|ba_private|sk_test_private/);
  assert.deepEqual(state.calls.slice(0, 2).map(call => call[2]), [{ stripeAccount: "acct_ig" }, { stripeAccount: "acct_ig" }]);
  assert.equal(state.calls[2][1].ownerId, "user_ig");
  assert.equal(state.balanceAccount, "acct_ig");
  assert.match(html, /Status wypłaty: Zrealizowana/);
  assert.match(html, /Obciążenie salda Stripe:.*Status ruchu: Oczekujący/);
  const pending = [{ currency: "pln", amount: -12325 }];
  const pendingLedger = [row("txn_pending_debit", "payout", -62475, 0, "po_latest", "pending"),
    row("txn_pending_credit", "payment", 50150, 0, "py_pending", "pending")];
  const explained = await harness({ pending, pendingLedger }).render();
  assert.match(explained, /Aktualne saldo oczekujące w Stripe: -123,25/);
  assert.match(explained, /Obciążenie wypłaty bankowej · -624,75/);
  assert.match(await harness({ pending }).render(), /Ruchy Stripe nie potwierdzają pełnego składu salda/);
});

test("Admin PAYOUT filters platform, owner, dates and status and totals without mixing currencies", async () => {
  const h = harness({ payouts: [payout, { ...payout, id: "po_eur", currency: "eur", amount: 2200 },
    { ...payout, id: "po_failed", status: "failed" }, { ...payout, id: "po_card", type: "card" },
    { ...payout, id: "po_reversal", original_payout: payout.id }] });
  const html = await h.render({ scope: "platform", status: "paid" }, 7);
  assert.match(html, /Zrealizowana · PLN · 150,00/);
  assert.match(html, /Zrealizowana · EUR · 22,00/);
  assert.doesNotMatch(html, /Zrealizowana · PLN · 300,00/);
  assert.doesNotMatch(html, /Powód|po_card/);
  assert.equal(h.state.calls[0][2], undefined);
  assert.ok(h.state.calls[0][1].created.gte);
  const count = h.state.calls.length;
  assert.match(await h.render({ scope: "acct_arbitrary", payout: "po_ig" }), /Nie udało się odczytać wypłat/);
  assert.equal(h.state.calls.length, count);
});

test("Admin PAYOUT shows a failed payout return only when verified on the same Stripe account", async () => {
  const failed = { ...payout, status: "failed", failure_balance_transaction: "txn_return", failure_code: "account_closed" };
  const returned = row("txn_return", "payout_failure", 15000, 0, "po_ig", "pending");
  const h = harness({ payouts: [failed], returned });
  assert.match(await h.render(), /Zwrot na saldo Stripe: 150,00.*Oczekujący/);
  assert.deepEqual(h.state.calls[1], ["return", "txn_return", { stripeAccount: "acct_ig" }]);
  assert.match(await harness({ payouts: [failed], returned: { ...returned, source: "po_other" } }).render(), /Nie udało się potwierdzić ruchu zwrotnego/);
  assert.match(await harness({ payouts: [failed], failedReturn: true }).render(), /Nie udało się potwierdzić ruchu zwrotnego/);
});

test("Admin PAYOUT withholds booking attribution for gaps, reversals, manual payouts, and Stripe errors", async () => {
  const cases = [
    { movements: [debit, ...sources.slice(1)] }, { payouts: [{ ...payout, reversed_by: "po_reversed" }] },
    { payouts: [{ ...payout, automatic: false }] }, { failedMovements: true }, { failedList: true },
    { payouts: [{ ...payout, livemode: true }] },
  ];
  for (const flags of cases) {
    const h = harness(flags);
    const html = await h.render();
    assert.doesNotMatch(html, /Rezerwacja #|Kwota wypłaty uzgodniona|PRIVATE_STRIPE/);
    assert.ok(h.state.calls.every(([method]) => method !== "bookings"));
  }
});

test("Admin PAYOUT keeps Stripe authoritative and labels a local failed status when Stripe is unavailable", async () => {
  const tracked = [{ payoutId: "po_ig", amount: 15000, currency: "pln", status: "failed", failureCode: "account_closed",
    createdAt: new Date(payout.created * 1000), arrivalAt: new Date(payout.arrival_date * 1000), observedAt: new Date() }];
  const { render, state } = harness({ tracked });
  const live = await render();
  assert.match(live, /Status wypłaty: Zrealizowana/);
  assert.match(live, /Różnica względem zapisu webhooka.*Nieudana/);
  assert.equal(state.trackingScope.stripeAccountId, "acct_ig");
  state.failedList = true;
  assert.match(await render(), /Ostatnie zapisy webhooka.*Nieudana/);
});
