const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function load(file, dependencies = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require: name => dependencies[name], Date, console });
  return exports;
}

const booking = { id: "booking", bookingNumber: 10162, paymentRef: "pi_test", rentAmountCents: 20000, ownerTransferId: "tr_existing" };
const original = structuredClone(booking);
let saved;
let currentStatus = "needs_response";
let isolated = true;
let liveMode = false;
const notices = [];
const mail = [];
const tx = {
  $queryRaw: async () => [],
  booking: { findUnique: async () => booking, findMany: async () => [{ id: booking.id }] },
  user: { findMany: async () => [{ email: "ADMIN@example.test" }, { email: "admin@example.test" }] },
  stripeDispute: {
    findUnique: async () => saved,
    upsert: async ({ create, update }) => { saved = saved ? { ...saved, ...update } : create; },
    findFirst: async ({ where }) => saved && !where.status.notIn.includes(saved.status) ? saved : null,
  },
  stripeDisputeNotice: {
    createMany: async ({ data }) => notices.push(...data.map((notice, id) => ({ ...notice, id, attemptedAt: null }))),
    findMany: async () => notices.filter(notice => !notice.attemptedAt),
    updateMany: async ({ where, data }) => {
      const row = notices.find(notice => notice.id === where.id && !notice.attemptedAt);
      if (row) Object.assign(row, data);
      return { count: Number(!!row) };
    },
    update: async ({ where, data }) => Object.assign(notices.find(notice => notice.id === where.id), data),
  },
};
let serial = Promise.resolve();
const prisma = { ...tx, $transaction(fn) {
  const run = serial.then(() => fn(tx));
  serial = run.catch(() => {});
  return run;
} };
const modules = {
  "@/app/lib/prisma": { prisma },
  "@/app/lib/stagingCancellationCron": { isIsolatedStaging: () => isolated },
  "@/app/lib/stripeDisputeStatus": load("app/lib/stripeDisputeStatus.ts"),
  "@/app/lib/mailer": { sendMail: async data => mail.push(data) },
};
modules["@/app/lib/stripeEventScope"] = {
  stripeEventMode: () => isolated ? { live: liveMode } : null,
  stripeEventMatchesScope: load("app/lib/stripeEventScope.ts").stripeEventMatchesScope,
};
const charge = { id: "ch_test", livemode: false, payment_intent: "pi_test", metadata: { bookingId: booking.id }, amount_captured: 20000, currency: "pln", disputed: true };
const dispute = { object: "dispute", livemode: false, id: "dp_test", charge: "ch_test", amount: 20000, currency: "pln", reason: "fraudulent", created: 100, evidence_details: { due_by: 200 } };
const stripe = { charges: { retrieve: async () => charge }, disputes: {
  retrieve: async () => ({ ...dispute, livemode: liveMode, status: currentStatus }),
  list: async () => ({ has_more: false, data: [{ ...dispute, status: currentStatus }] }),
} };
const { recordStripeDispute } = load("app/lib/stripeDisputes.ts", modules);
const { assertRentalDisputeAllowsSettlement, stripeChargeBlocksRentalSettlement } = load("app/lib/rentalDisputeGuard.ts", modules);
const event = (type, created, overrides = {}) => ({ type: "charge.dispute." + type, created, livemode: false, data: { object: dispute }, ...overrides });

(async () => {
  await recordStripeDispute(stripe, event("created", 100, { livemode: true }));
  isolated = false;
  await recordStripeDispute(stripe, event("created", 100));
  isolated = true;
  booking.depositChargeId = charge.id;
  await recordStripeDispute(stripe, event("created", 100));
  delete booking.depositChargeId;
  assert.equal(saved, undefined);

  await Promise.all([recordStripeDispute(stripe, event("created", 100)), recordStripeDispute(stripe, event("funds_withdrawn", 101))]);
  assert.equal(saved.bookingId, booking.id);
  assert.equal(saved.status, "needs_response");
  assert.equal(+saved.responseDueAt, 200000);
  assert.equal(notices.length, 1);
  assert.equal(mail.length, 1);
  assert.ok(notices[0].sentAt);
  await assert.rejects(assertRentalDisputeAllowsSettlement(prisma, booking.id), /Stripe/);
  assert.equal(await stripeChargeBlocksRentalSettlement(stripe, charge), true);

  currentStatus = "won";
  await recordStripeDispute(stripe, event("funds_reinstated", 152));
  await recordStripeDispute(stripe, event("closed", 150));
  await recordStripeDispute(stripe, event("updated", 120));
  assert.equal(saved.status, "won");
  assert.equal(+saved.closedAt, 150000);
  assert.equal(+saved.latestEventAt, 152000);
  assert.equal(await stripeChargeBlocksRentalSettlement(stripe, charge), false);
  await assertRentalDisputeAllowsSettlement(prisma, booking.id);

  currentStatus = "lost";
  await recordStripeDispute(stripe, event("closed", 160));
  assert.equal(saved.status, "lost");
  await assert.rejects(assertRentalDisputeAllowsSettlement(prisma, booking.id), /Stripe/);
  assert.equal(mail.length, 1);
  assert.deepEqual(booking, original);

  liveMode = true;
  saved = undefined;
  charge.livemode = true;
  const liveEvent = event("created", 170, { livemode: true, data: { object: { ...dispute, livemode: true } } });
  await recordStripeDispute(stripe, { ...liveEvent, account: "acct_other" });
  assert.equal(saved, undefined);
  await recordStripeDispute(stripe, liveEvent);
  assert.equal(saved.status, "lost");
  assert.equal(mail.length, 1);
  await assert.rejects(assertRentalDisputeAllowsSettlement(prisma, booking.id), /Stripe/);
  assert.equal(await stripeChargeBlocksRentalSettlement(stripe, charge), true);
  console.log("Stripe dispute isolation, duplicate delivery, ordering, notifications and settlement gates passed.");
})().catch(err => { console.error(err); process.exitCode = 1; });
