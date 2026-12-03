const assert = require("node:assert/strict");
const { AsyncLocalStorage } = require("node:async_hooks");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const React = require("react");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const bookingPath = "app/bookings/[id]";
const noop = () => null;
const prismaTypes = { Prisma: { DbNull: null, AnyNull: Symbol("AnyNull") } };

function application(mocks, components = {}) {
  const cache = new Map();
  function load(file) {
    file = path.normalize(file);
    if (cache.has(file)) return cache.get(file);
    const exports = {};
    cache.set(file, exports);
    const source = ts.transpileModule(fs.readFileSync(path.join(root, file), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    vm.runInNewContext(source, {
      exports, Date, Intl, URL, Buffer, FormData, File,
      process: { env: { STRIPE_SECRET_KEY: "sk_test_simulated", AUTH_SECRET: "qa-pin-secret" } },
      require(spec) {
        if (spec in mocks) return mocks[spec];
        if (spec === "@prisma/client") return prismaTypes;
        if (spec === "react/jsx-runtime") return require(spec);
        if (spec === "node:crypto") return require(spec);
        const target = spec.startsWith("@/") ? spec.slice(2) : spec.startsWith(".") ? path.join(path.dirname(file), spec) : null;
        assert.ok(target, `Unexpected import ${spec}`);
        const name = path.basename(target);
        if (path.normalize(target) === path.normalize(bookingPath + "/actions")) return { openChatFromBookingAction: noop };
        if (name in components) return { __esModule: true, default: components[name] };
        if (path.normalize(target).startsWith(path.normalize("app/lib") + path.sep) || fs.existsSync(path.join(root, target + ".ts"))) {
          return load(target + ".ts");
        }
        return { __esModule: true, default: noop };
      },
    });
    return exports;
  }
  return load;
}

function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement(tree)) return [];
  return [tree, ...nodes(tree.props.children)];
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test("INC-22 stale retry button refreshes after concurrent settlement without duplicating money", { timeout: 8000 }, async () => {
  const booking = {
    id: "qa-inc-22", renterId: "renter", ownerId: "owner", status: "CONFIRMED", paymentStatus: "PAID",
    paymentRef: "pi_mock", cancelledAt: null, depositStatus: "NONE", depositCents: 0, depositClaim: null,
    settlementCompletedAt: null, settlementDecision: null, settlementLegacyReview: false, rentSettlement: null,
    deliveryIssue: null, deliveryConfirmedAt: new Date(), deliveryConfirmationStatus: "CONFIRMED",
    rentAmountCents: 18000, platformFeeCents: 2700, ownerPayoutCents: 15300,
    owner: { stripeAccountId: "acct_mock" },
  };
  const incident = {
    id: "qa-incident", bookingId: booking.id, stage: "DELIVERY", reason: "NOT_AS_DESCRIBED",
    status: "AGREEMENT_REACHED", acceptedAt: new Date(), createdAt: new Date(), refundCents: 4000,
    resolution: "QA", description: "", evidence: [],
  };
  const stripeReachedTransfer = deferred(), releaseTransfer = deferred();
  const retryReachedTransaction = deferred(), backgroundFinished = deferred();
  const context = new AsyncLocalStorage();
  const stripeCalls = [], journal = new Map(), errors = [], invalidations = [];
  let refreshed = 0, capturedRefund = 0, pauseRetry = true;
  const snapshot = () => ({ ...structuredClone(incident), createdAt: incident.createdAt.toISOString() });
  let panelCase = snapshot();
  class StripeMock {
    paymentIntents = { retrieve: async () => ({ status: "succeeded", amount: 18000, currency: "pln", metadata: { bookingId: booking.id }, latest_charge: { id: "ch_mock", disputed: false, amount_refunded: capturedRefund } }) };
    accounts = { retrieve: async () => ({ details_submitted: true, payouts_enabled: true, capabilities: { transfers: "active" } }) };
    charges = { retrieve: async () => ({ disputed: false, amount_refunded: capturedRefund }) };
    refunds = {
      create: async (params, options) => {
        stripeCalls.push({ kind: "refund", ...params, key: options.idempotencyKey });
        capturedRefund = params.amount;
        return { id: "re_mock", amount: params.amount };
      },
      retrieve: async () => ({ status: "succeeded", amount: capturedRefund }),
    };
    transfers = { create: async (params, options) => {
      stripeCalls.push({ kind: "transfer", ...params, key: options.idempotencyKey });
      stripeReachedTransfer.resolve();
      await releaseTransfer.promise;
      return { id: "tr_mock", amount: params.amount };
    } };
  }
  const ledger = {
    findFirst: async () => [...journal.values()][0] ?? null,
    findUnique: async ({ where }) => journal.get(where.bookingId_kind.kind) ?? null,
    findUniqueOrThrow: async ({ where }) => structuredClone([...journal.values()].find(row => row.id === where.id)),
    upsert: async ({ create }) => {
      if (!journal.has(create.kind)) journal.set(create.kind, { ...create, id: create.kind, attempt: 1, startedAt: null, stripeId: null, status: "READY" });
      return structuredClone(journal.get(create.kind));
    },
    updateMany: async ({ where, data }) => {
      const row = journal.get(where.id);
      if (!row || !Object.entries(where).every(([key, value]) => row[key] === value)) return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    },
  };
  const tx = {
    $queryRaw: async () => [],
    booking: {
      findUnique: async () => structuredClone(booking),
      findUniqueOrThrow: async () => structuredClone(booking),
      update: async ({ data }) => Object.assign(booking, data),
    },
    incident: {
      findUnique: async () => structuredClone(incident),
      findUniqueOrThrow: async () => structuredClone(incident),
      update: async ({ data }) => Object.assign(incident, data),
    },
    incidentEvidence: { async create() { assert.fail("Completed retry must not write evidence"); } },
    settlementOperation: ledger,
  };
  const prisma = { ...tx, async $transaction(fn) {
    if (context.getStore() === "retry" && pauseRetry) {
      pauseRetry = false;
      retryReachedTransaction.resolve();
      await backgroundFinished.promise;
    }
    return fn(tx);
  } };
  const load = application({
    "@/app/lib/prisma": { prisma },
    "@/app/lib/stagingCancellationCron": { isIsolatedStaging: () => false },
    "@/app/lib/auth": { getSession: async () => ({ user: { id: "owner" } }) },
    "@/app/lib/incidentNotification": { queueIncidentEmail: async () => {}, sendPendingIncidentEmails: async () => {} },
    "@/app/lib/bookingEvidencePhotoFiles": { prepareBookingEvidencePhotoFiles: async () => assert.fail("Unexpected upload") },
    "stripe": StripeMock,
    "next-auth": { getServerSession: async () => ({ user: { id: "owner" } }) },
    "@/auth.config": { authConfig: {} },
    "react": { useEffect() {}, useRef: current => ({ current }), useState: initial => [initial, value => { if (typeof value === "string" && value) errors.push(value); }] },
    "next/cache": { revalidatePath: p => invalidations.push(p) },
    "next/navigation": { useRouter: () => ({ refresh() { refreshed++; panelCase = snapshot(); } }) },
  }, { IncidentFinancialAgreement: noop, ClaimActionButton: noop });
  const settle = load("app/lib/rentOnlySettlement.ts").settleRentOnlyBooking;
  const panel = load(bookingPath + "/_components/IncidentPanel.tsx").default;
  const render = () => nodes(panel({ bookingId: booking.id, userId: "owner", isOwner: true, rentCents: 18000, cases: [panelCase], carrierStages: { DELIVERY: false, RETURN: false }, rentalStartDate: "2026-11-20" }));
  const retryForm = tree => tree.find(node => node.type === "form" && nodes(node).some(child => child.props.name === "operation" && child.props.value === "retry"));
  const running = settle(booking.id).finally(() => backgroundFinished.resolve());
  await Promise.race([stripeReachedTransfer.promise, running.then(() => assert.fail("Settlement never reached Stripe transfer"))]);
  const visible = retryForm(render());
  assert.ok(visible);
  assert.ok(nodes(visible).some(node => node.props.children === "Sprawdź / ponów rozliczenie"));
  const form = new FormData();
  for (const input of nodes(visible).filter(node => node.type === "input")) form.set(input.props.name, input.props.value);
  const click = context.run("retry", () => visible.props.action(form));
  await Promise.race([retryReachedTransaction.promise, click.then(() => assert.fail("Retry did not reach the action transaction"))]);
  assert.equal(incident.status, "AGREEMENT_REACHED");
  releaseTransfer.resolve();
  await Promise.all([running, click]);

  assert.equal(refreshed, 1);
  assert.deepEqual(errors, []);
  assert.equal(panelCase.status, "RESOLVED");
  assert.equal(retryForm(render()), undefined);
  assert.ok(render().some(node => typeof node.props.children === "string" && node.props.children.endsWith("Zgłoszenie zakończone.")));
  assert.ok(invalidations.includes("/bookings/" + booking.id));
  assert.deepEqual(stripeCalls.map(({ kind, amount, key }) => [kind, amount, key]), [
    ["refund", 4000, "settlement-refund-1"], ["transfer", 11900, "settlement-rent-1"],
  ]);
  assert.equal(journal.size, 2);
  assert.ok([...journal.values()].every(row => row.status === "SUCCEEDED"));
});

test("PIN-09 active unpaid booking exposes neither receipt control and rejects direct confirmation", async () => {
  const activeUntil = new Date(Date.now() + 60 * 60 * 1000);
  const base = {
    id: "qa-pin-09", ownerId: "owner", renterId: "renter", status: "AWAITING_PAYMENT", paymentStatus: "PENDING",
    cancelledAt: null, createdAt: new Date(), startDate: new Date("2026-12-10"), endDate: new Date("2026-12-12"),
    paymentDueAt: activeUntil, paymentRef: null, depositCents: 0, depositStatus: "NONE",
    depositClaim: null, deliveryIssue: null, returnIssue: null, incidents: [],
    carrier: "Odbiór osobisty", returnCarrier: "Odbiór osobisty", deliveryPinAttempts: 0, returnPinAttempts: 0,
    owner: { id: "owner" }, renter: { id: "renter" }, listing: { title: "QA", pricePerDay: 50 },
  };
  let actor, current, writes = 0;
  const session = { getSession: async () => ({ user: { id: actor } }) };
  const tx = {
    $queryRaw: async () => [],
    incident: { findFirst: async () => null },
    booking: {
      findUnique: async () => structuredClone(current),
      update: async () => { writes++; assert.fail("An unpaid PIN must not write"); },
      updateMany: async ({ where }) => {
        const candidates = where.OR ?? [where];
        assert.ok(candidates.every(clause => clause.paymentStatus === "PAID" || clause.paymentStatus === "REFUNDED"));
        assert.ok(candidates.every(clause => clause.paymentStatus !== current.paymentStatus));
        return { count: 0 };
      },
    },
    bookingEvidencePhoto: { findMany: async () => [] },
  };
  const needsMock = message => async () => assert.fail(message);
  function PinMarker() { return null; }
  function ReceiptMarker() { return null; }
  const load = application({
    "@/app/lib/prisma": { prisma: { ...tx, $transaction: fn => fn(tx) } },
    "@/app/lib/auth": session,
    "@/auth.config": { authConfig: {} },
    "@/app/lib/defaultDeliveryPoint": { assignDefaultDeliveryPoint: async () => null },
    "@/app/lib/rentOnlySettlement": { trySettleRentOnlyBooking: needsMock("Unexpected settlement") },
    "@/app/lib/reviewInvitations": { tryInviteBookingReview: needsMock("Unexpected review invitation") },
    "next-auth": { getServerSession: session.getSession },
    "next/cache": { revalidatePath: needsMock("Unexpected cache invalidation") },
    "next/navigation": { notFound: needsMock("Unexpected notFound"), redirect: needsMock("Unexpected redirect") },
    "next/link": { __esModule: true, default: noop },
    react: React,
  }, { PersonalHandoverPin: PinMarker, ReceiptActions: ReceiptMarker });
  const page = load(bookingPath + "/page.tsx").default;
  const pin = load(bookingPath + "/_actions/personalHandoverActions.ts");
  const confirmDelivery = load(bookingPath + "/_actions/confirmDeliveryAction.ts").confirmDeliveryAction;
  const confirmReturn = load(bookingPath + "/_actions/confirmReturnAction.ts").confirmReturnAction;
  const forms = new FormData();
  forms.set("bookingId", base.id);
  for (const scenario of [
    { stage: "DELIVERY", receiver: "renter", sender: "owner", manual: confirmDelivery, shippingStatus: "SHIPPED", deliveryConfirmationStatus: "AWAITING_CONFIRMATION", returnStatus: "PENDING", returnConfirmationStatus: "NOT_REQUESTED" },
    { stage: "RETURN", receiver: "owner", sender: "renter", manual: confirmReturn, shippingStatus: "DELIVERED", deliveryConfirmationStatus: "CONFIRMED", returnStatus: "SHIPPED", returnConfirmationStatus: "AWAITING_CONFIRMATION" },
  ]) {
    const { stage, receiver, sender, manual, ...logistics } = scenario;
    current = { ...base, ...logistics };
    const before = structuredClone(current);
    for (actor of ["owner", "renter"]) {
      const rendered = nodes(await page({ params: Promise.resolve({ id: current.id }) }));
      assert.ok(rendered.some(node => node.props.id === "payment-section"));
      assert.equal(rendered.some(node => node.props.href === "/bookings/" + current.id + "/pay"), actor === "renter");
      assert.ok(rendered.every(node => node.type !== PinMarker && node.type !== ReceiptMarker));
    }
    actor = receiver;
    const revealed = await pin.revealPersonalHandoverPin(current.id, stage);
    assert.ok(revealed.error);
    assert.equal(revealed.pin, undefined);
    await assert.rejects(manual(forms), /Nie można potwierdzić odbioru/u);
    actor = sender;
    const submitted = await pin.confirmPersonalHandoverPin(current.id, stage, "12345678");
    assert.ok(submitted.error);
    assert.equal(submitted.confirmed, undefined);
    assert.deepEqual(current, before);
    current = { ...before, status: "CONFIRMED", paymentStatus: "PAID" };
    for (actor of ["owner", "renter"]) {
      const rendered = nodes(await page({ params: Promise.resolve({ id: current.id }) }));
      assert.ok(rendered.some(node => node.type === PinMarker && node.props.stage === stage));
      assert.equal(rendered.some(node => node.type === ReceiptMarker && node.props.stage === stage), actor === receiver);
    }
  }
  assert.equal(writes, 0);
});
