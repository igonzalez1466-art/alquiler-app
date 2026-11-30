import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { createHash } from "node:crypto";
import ts from "typescript";

const hour = 3_600_000;
const dispatchedAt = new Date("2026-11-29T10:00:00Z");
const at = hours => new Date(dispatchedAt.getTime() + hours * hour);

function matches(value, filter) {
  if (filter === null || typeof filter !== "object") return value === filter;
  if ("lte" in filter) return value !== null && value <= filter.lte;
  if ("not" in filter) return value !== filter.not;
  if ("in" in filter) return filter.in.includes(filter.mode === "insensitive" ? value?.toLowerCase() : value);
  if ("none" in filter) return !value.some(item => matches(item, filter.none));
  return Object.entries(filter).every(([key, nested]) => matches(value[key], nested));
}

function fixture(envOverrides = {}) {
  const databaseUrl = "postgresql://example.invalid/staging";
  const env = {
    VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "staging",
    APP_URL: "https://stagingmojaszafa.eu", DATABASE_URL: databaseUrl,
    STAGING_CRON_DATABASE_URL_SHA256: createHash("sha256").update(databaseUrl).digest("hex"),
    STRIPE_SECRET_KEY: "sk_test_example", SMTP_HOST: "mock", SMTP_USER: "mock", SMTP_PASS: "mock",
    CRON_SECRET: "mock-cron",
    STAGING_PERSONAL_HANDOVER_EMAILS: "renter@gmail.com, OWNER@hotmail.com, blocked@example.com",
    ...envOverrides,
  };
  const rows = [];
  const emails = [];
  const calls = [];
  let beforeClaim;
  let failMail = false;
  let tail = Promise.resolve();
  function add(overrides = {}) {
    const row = {
      id: String(rows.length + 1), bookingNumber: rows.length + 1,
      status: "CONFIRMED", paymentStatus: "PAID", cancelledAt: null, incidents: [],
      shippingStatus: "SHIPPED", deliveryConfirmationStatus: "AWAITING_CONFIRMATION",
      carrier: "Odbiór osobisty", shippedAt: dispatchedAt,
      returnStatus: "PENDING", returnConfirmationStatus: "NOT_REQUESTED",
      returnCarrier: null, returnShippedAt: null,
      owner: { email: "owner@hotmail.com" }, renter: { email: "renter@gmail.com" },
      personalHandoverReminders: [], ...overrides,
    };
    rows.push(row);
    return row;
  }
  const db = {
    booking: {
      async findMany({ where }) { calls.push("read"); return rows.filter(row => matches(row, where)); },
      async findFirst({ where }) { return rows.find(row => matches(row, where)); },
    },
    async $queryRaw() { beforeClaim?.(); },
    personalHandoverReminder: {
      async createMany({ data, skipDuplicates }) {
        assert.equal(skipDuplicates, true);
        const notices = rows.find(row => row.id === data.bookingId).personalHandoverReminders;
        if (notices.some(notice => notice.stage === data.stage)) return { count: 0 };
        notices.push(data);
        return { count: 1 };
      },
      async update({ where, data }) {
        const { bookingId, stage } = where.bookingId_stage;
        Object.assign(rows.find(row => row.id === bookingId).personalHandoverReminders
          .find(notice => notice.stage === stage), data);
      },
    },
    $transaction(callback) {
      const next = tail.then(() => callback(db));
      tail = next.catch(() => {});
      return next;
    },
  };
  const modules = {};
  function load(file) {
    const code = fs.readFileSync(path.resolve(import.meta.dirname, "..", file), "utf8");
    const exports = {};
    vm.runInNewContext(ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
      exports, process: { env }, URL, Date, console: { error() {} },
      require(name) { assert.ok(name in modules, name); return modules[name]; },
    });
    return exports;
  }
  Object.assign(modules, {
    "node:crypto": { createHash },
    "next/server": { NextResponse: { json: (body, { status = 200 } = {}) => Response.json(body, { status }) } },
    "@/app/lib/prisma": { prisma: db },
    "@/app/lib/mailer": { async sendMail(mail) { emails.push(mail); if (failMail) throw Error("SMTP timeout"); } },
  });
  modules["@/app/lib/stagingCancellationCron"] = load("app/lib/stagingCancellationCron.ts");
  const service = modules["@/app/lib/personalHandoverReminders"] = load("app/lib/personalHandoverReminders.ts");
  const route = load("app/api/cron/personal-handover-reminders/route.ts");
  return { ...service, ...route, add, emails, calls,
    beforeClaim(callback) { beforeClaim = callback; }, failMail() { failMail = true; } };
}

const returnPending = {
  shippingStatus: "DELIVERED", deliveryConfirmationStatus: "CONFIRMED",
  returnCarrier: "Odbiór osobisty", returnStatus: "SHIPPED",
  returnConfirmationStatus: "AWAITING_CONFIRMATION", returnShippedAt: dispatchedAt,
};

test("24h reminders go to the receiver and 48h alerts show the pending stage and elapsed hours", async () => {
  const f = fixture();
  const delivery = f.add();
  f.add(returnPending);
  await f.processPersonalHandoverReminders(new Date(at(24) - 1));
  assert.equal(f.emails.length, 0);
  await Promise.all([f.processPersonalHandoverReminders(at(24)), f.processPersonalHandoverReminders(at(24))]);
  assert.deepEqual(f.emails.map(mail => mail.to).sort(), ["owner@hotmail.com", "renter@gmail.com"]);
  assert.match(f.emails.find(mail => mail.to.startsWith("renter")).text, /Przekazanie/);
  assert.match(f.emails.find(mail => mail.to.startsWith("owner")).text, /Zwrot/);
  assert.equal((await f.listPersonalHandoverAlerts(new Date(at(48) - 1))).length, 0);
  const alerts = await f.listPersonalHandoverAlerts(at(48));
  assert.equal(alerts.length, 2);
  assert.equal(alerts[0].bookingNumber, delivery.bookingNumber);
  assert.equal(alerts[0].stage, "DELIVERY");
  assert.equal(alerts[1].stage, "RETURN");
  assert.ok(alerts.every(alert => alert.hours === 48));
  Object.assign(delivery, returnPending, { returnShippedAt: at(48) });
  await f.processPersonalHandoverReminders(at(72));
  assert.equal(f.emails.length, 3);
  assert.deepEqual(delivery.personalHandoverReminders.map(row => row.stage), ["DELIVERY", "RETURN"]);
});

test("excludes InPost, cancelled, confirmed, unpaid and disputed bookings, and unauthorised email", async () => {
  const f = fixture();
  f.add({ carrier: "InPost" });
  f.add({ ...returnPending, returnCarrier: "InPost" });
  f.add({ status: "CANCELLED" });
  f.add({ cancelledAt: dispatchedAt });
  f.add({ paymentStatus: "PENDING" });
  f.add({ deliveryConfirmationStatus: "CONFIRMED" });
  f.add({ ...returnPending, returnConfirmationStatus: "AUTO_CONFIRMED" });
  f.add({ incidents: [{ status: "OPEN" }] });
  f.add({ ...returnPending, incidents: [{ status: "AGREEMENT_REACHED" }] });
  const blocked = f.add({ renter: { email: "blocked@example.com" } });
  f.add({ renter: { email: "other@gmail.com" } });
  await f.processPersonalHandoverReminders(at(72));
  assert.equal(f.emails.length, 0);
  const alerts = await f.listPersonalHandoverAlerts(at(72));
  assert.equal(alerts.length, 2);
  assert.equal(alerts[0].bookingNumber, blocked.bookingNumber);
});

test("rechecks before claiming and never repeats a mail after an ambiguous SMTP error", async () => {
  const f = fixture();
  const closed = f.add();
  const pending = f.add();
  f.beforeClaim(() => { closed.deliveryConfirmationStatus = "CONFIRMED"; });
  f.failMail();
  assert.equal((await f.processPersonalHandoverReminders(at(24))).failed, 1);
  await f.processPersonalHandoverReminders(at(25));
  assert.equal(f.emails.length, 1);
  assert.equal(closed.personalHandoverReminders.length, 0);
  assert.equal(pending.personalHandoverReminders.length, 1);
  assert.equal(pending.deliveryConfirmationStatus, "AWAITING_CONFIRMATION");
});

test("the cron requires a bearer token and rejects production, other Previews and unsafe database or Stripe settings", async () => {
  const request = authorization => new Request("https://stagingmojaszafa.eu/api/cron/personal-handover-reminders", {
    headers: { authorization },
  });
  const valid = fixture();
  assert.equal((await valid.GET(request("Bearer wrong"))).status, 401);
  assert.equal(valid.calls.length, 0);
  for (const overrides of [
    { VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main", APP_URL: "https://example.com" },
    { VERCEL_GIT_COMMIT_REF: "feature" },
    { DATABASE_URL: "postgresql://example.invalid/prod" },
    { STRIPE_SECRET_KEY: "sk_live_example" },
  ]) {
    const f = fixture(overrides);
    assert.equal((await f.GET(request("Bearer mock-cron"))).status, 503);
    assert.equal((await f.listPersonalHandoverAlerts(at(48))).length, 0);
    assert.equal(f.calls.length, 0);
  }
});
