const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const source = ts.transpileModule(
  fs.readFileSync(path.resolve(__dirname, "../app/bookings/actions.ts"), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;

function fixture({ actor = "owner", beforeUpdate = {}, initial = {} } = {}) {
  const booking = {
    id: "booking", bookingNumber: 1, listingId: "listing",
    status: "PENDING", paymentStatus: "PENDING", cancelledAt: null,
    paidAt: null, paymentRef: null, refundedAt: null, rentRefundedCents: 0, ownerTransferId: null,
    depositStatus: "NONE", depositPaidAt: null, depositPaymentIntentId: null, depositChargeId: null,
    depositRefundId: null, depositTransferId: null, settlementCompletedAt: null, settlementOperations: [],
    startDate: new Date("2026-12-10"), endDate: new Date("2026-12-12"),
    listing: { userId: "owner", title: "QA" }, renter: { name: "QA", email: "qa@example.invalid" },
    ...initial,
  };
  const emails = [], invalidations = [];
  let updates = 0;
  const prisma = {
    booking: {
      async findUnique() { return structuredClone(booking); },
      async updateMany({ where, data }) {
        updates++;
        Object.assign(booking, beforeUpdate);
        const matches = Object.entries(where).every(([key, value]) => {
          if (key === "listing") return booking.listing.userId === value.userId;
          if (key === "settlementOperations") return "none" in value && booking.settlementOperations.length === 0;
          return booking[key] === value;
        });
        if (!matches) return { count: 0 };
        Object.assign(booking, data);
        return { count: 1 };
      },
    },
  };
  const modules = {
    "@/app/lib/prisma": { prisma },
    "@/auth.config": { authConfig: {} },
    "next-auth/next": { getServerSession: async () => actor ? { user: { id: actor } } : null },
    "next/cache": { revalidatePath: route => invalidations.push(route) },
    "@/app/lib/mailer": { sendMail: async message => emails.push(message) },
  };
  const exports = {};
  vm.runInNewContext(source, {
    exports, Date, process: { env: { APP_URL: "https://staging.example.invalid" } },
    require: id => modules[id] ?? {},
  });
  return { booking, emails, invalidations, get updates() { return updates; }, reject: exports.rejectBookingAction };
}

test("owner rejection atomically closes the booking and its uncharged payment", async () => {
  const f = fixture();
  await f.reject("booking");
  assert.equal(f.updates, 1);
  assert.equal(f.booking.status, "CANCELLED");
  assert.equal(f.booking.paymentStatus, "CANCELLED");
  assert.ok(f.booking.cancelledAt instanceof Date);
  assert.equal(f.booking.paymentRef, null);
  assert.equal(f.emails.length, 1);
  assert.ok(f.invalidations.length > 0);
});

test("an accepted, already closed or reassigned booking cannot be rejected from a stale read", async () => {
  for (const beforeUpdate of [
    { status: "AWAITING_PAYMENT" }, { cancelledAt: new Date() }, { listing: { userId: "new-owner" } },
  ]) {
    const f = fixture({ beforeUpdate });
    await assert.rejects(f.reject("booking"), /została już przetworzona/u);
    assert.notEqual(f.booking.status, "CANCELLED");
    assert.equal(f.booking.paymentStatus, "PENDING");
    assert.equal(f.emails.length, 0);
    assert.equal(f.invalidations.length, 0);
  }
});

test("owner rejection cannot overwrite payment, refund or settlement evidence", async () => {
  for (const beforeUpdate of [
    { paymentStatus: "PAID" }, { paymentStatus: "AUTHORIZED" }, { paidAt: new Date() },
    { paymentRef: "pi_fixture" }, { refundedAt: new Date() }, { rentRefundedCents: 500 },
    { depositStatus: "PAID" }, { depositPaidAt: new Date() }, { depositPaymentIntentId: "pi_fixture" },
    { depositChargeId: "ch_fixture" }, { depositRefundId: "re_fixture" }, { depositTransferId: "tr_fixture" },
    { ownerTransferId: "tr_fixture" }, { settlementCompletedAt: new Date() }, { settlementOperations: [{}] },
  ]) {
    const f = fixture({ beforeUpdate });
    await assert.rejects(f.reject("booking"), /została już przetworzona/u);
    assert.equal(f.booking.status, "PENDING");
    assert.equal(f.booking.cancelledAt, null);
    assert.equal(f.emails.length, 0);
    assert.equal(f.invalidations.length, 0);
  }
});

test("only the listing owner can reach the rejection write", async () => {
  for (const actor of [null, "renter"]) {
    const f = fixture({ actor });
    await assert.rejects(f.reject("booking"));
    assert.equal(f.updates, 0);
    assert.equal(f.emails.length, 0);
  }
});
