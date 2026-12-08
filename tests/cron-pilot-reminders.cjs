const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { createHash } = require("node:crypto");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const hour = 3_600_000;
const due = new Date("2026-12-08T11:00:00Z");
const owner = { id: "owner", email: "owner@example.test" };
const renter = { id: "renter", email: "renter@example.test" };
const booking = { id: "b", bookingNumber: 1, ownerId: owner.id, renterId: renter.id,
  owner, renter, cancelledAt: null, listing: { title: "QA" } };

function fixture(stage, status, production = false) {
  const database = "postgresql://example.invalid/production";
  const env = production ? {
    VERCEL_ENV: "production", APP_URL: "https://mojaszafa.com", DATABASE_URL: database,
    PROD_REMINDER_DATABASE_URL_SHA256: createHash("sha256").update(database).digest("hex"),
    PROD_INCIDENT_REMINDERS_ENABLED: "true", PROD_REMINDER_BOOKINGS: "b:owner:renter",
  } : {
    APP_URL: "https://staging.example.test", STAGING_INCIDENT_EMAILS: [owner.email, renter.email].join(","),
  };
  const incident = { id: "i", bookingId: booking.id, booking, stage, status,
    reason: "NOT_RECEIVED", responseDueAt: due, acceptedAt: null, reviewStartedAt: null,
    refundCents: null, description: "QA" };
  const rows = new Map();
  const mails = [];
  let beforeSendCheck;
  let beforeLock;
  let selected = 0;
  let reviewWrites = 0;
  const notifications = {
    async findFirst({ where }) {
      return [...rows.values()].find(row => row.incidentId === where.incidentId &&
        row.eventKey.startsWith(where.eventKey.startsWith));
    },
    async upsert({ where, create }) {
      if (!rows.has(where.eventKey)) {
        rows.set(where.eventKey, { id: String(rows.size + 1), ...create, incident, attempts: 0 });
      }
      return rows.get(where.eventKey);
    },
    async findMany({ where }) {
      const [scope] = where.AND;
      const matchesPrefix = (row, predicates) => predicates.some(rule => row.eventKey.startsWith(rule.eventKey.startsWith));
      return [...rows.values()].filter(row => !row.sentAt &&
        (!row.leaseUntil || row.leaseUntil <= new Date()) &&
        (!scope.incident || scope.incident.bookingId === row.incident.bookingId) &&
        (!scope.OR || matchesPrefix(row, scope.OR)) &&
        (!scope.NOT || !matchesPrefix(row, scope.NOT.OR)) &&
        (!scope.eventKey || scope.eventKey.in.includes(row.eventKey))).map(row => ({ ...row }));
    },
    async updateMany({ where, data }) {
      const row = [...rows.values()].find(item => item.id === where.id);
      assert(row && !row.sentAt);
      if (data.attempts) row.attempts += data.attempts.increment;
      else assert.equal(+where.leaseUntil, +row.leaseUntil);
      Object.assign(row, { ...data, attempts: row.attempts });
      return { count: 1 };
    },
  };
  const tx = {
    async $queryRaw(parts, id) {
      assert.match(parts.join(""), /FOR UPDATE/);
      assert.equal(id, booking.id);
      beforeLock?.();
    },
    booking: { async findUniqueOrThrow() { return booking; } },
    incident: {
      async findUnique() { return incident; },
      async updateMany({ where, data }) {
        assert.equal(where.reviewStartedAt, null);
        if (incident.reviewStartedAt) return { count: 0 };
        Object.assign(incident, data);
        reviewWrites++;
        return { count: 1 };
      },
    },
    incidentNotification: notifications,
  };
  const prisma = {
    incident: {
      async findMany({ where }) {
        selected++;
        const candidates = [incident, { ...incident, id: "other", bookingId: "other",
          booking: { ...booking, id: "other" } }];
        return candidates.filter(item => where.status.in.includes(item.status) && due <= where.responseDueAt.lte &&
          (where.booking.OR ? where.booking.OR.some(entry => entry.id === item.booking.id &&
            entry.ownerId === item.booking.ownerId && entry.renterId === item.booking.renterId) : item === incident))
          .map(({ id, bookingId }) => ({ id, bookingId }));
      },
      async findUnique({ where }) {
        beforeSendCheck?.();
        return where.id === incident.id ? incident : null;
      },
    },
    incidentNotification: notifications,
    async $transaction(callback) { return callback(tx); },
  };
  const dependencies = {
    "@/app/lib/prisma": { prisma },
    "@/app/lib/mailer": { sendMail: async mail => mails.push(mail) },
    "@/app/lib/stagingCancellationCron": { isIsolatedStaging: () => !production },
    "node:crypto": { createHash },
  };
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file);
    const exports = {};
    const source = readFileSync(resolve(__dirname, "..", file), "utf8");
    const compiled = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    vm.runInNewContext(compiled, {
      exports, Date, Intl, encodeURIComponent,
      process: { env },
      console: { error(...args) { assert.fail(args.join(" ")); } },
      require(id) {
        if (Object.hasOwn(dependencies, id)) return dependencies[id];
        if (/^@\/app\/lib\/(incident[A-Z]\w+|rentalCalendarDate|pilotReminderAccess)$/.test(id)) {
          return load(`${id.slice(2)}.ts`);
        }
        assert.fail(`Unexpected dependency, including payment clients: ${id}`);
      },
    });
    cache.set(file, exports);
    return exports;
  }
  const { processIncidentResponseReminders: run } = load("app/lib/incidentResponseReminders.ts");
  const { queueIncidentEmail: queue, sendPendingIncidentEmails: sendGeneral } = load("app/lib/incidentNotification.ts");
  return { run, incident, mails, rows, env, sendGeneral, reviewWrites: () => reviewWrites,
    selected: () => selected,
    queueGeneral: () => queue(tx, incident, "evidence", renter.id, "evidence:i"),
    queueReminder: (event, deadline = due) => queue(tx, incident, event, null,
      `${event}:i:${deadline.toISOString()}`),
    beforeSendCheck(callback) { beforeSendCheck = callback; },
    beforeLock(callback) { beforeLock = callback; },
  };
}

test("PROD incident reminders only send authorized pilot notices, once per deadline", async () => {
  const f = fixture("DELIVERY", "AWAITING_OWNER", true);
  await f.queueGeneral();
  await f.run(due);
  await f.run(due);
  assert.deepEqual(f.mails.map(mail => mail.to), [owner.email]);
  assert.equal(f.rows.get("evidence:i:owner").sentAt, undefined);
  assert.equal(f.reviewWrites(), 1);
  assert.equal(f.incident.status, "AWAITING_OWNER");
  await f.sendGeneral();
  assert.equal(f.mails.length, 2);
});

test("STAGING picks up an existing current reminder and leaves expired or superseded notices untouched", async () => {
  const f = fixture("DELIVERY", "AWAITING_OWNER");
  await f.queueReminder("response_overdue");
  await f.queueReminder("response_overdue", new Date(+due - hour));
  await f.queueReminder("response_reminder");
  await f.queueGeneral();
  await f.sendGeneral();
  assert.equal(f.mails.length, 1);
  assert.equal((await f.run(due)).queued, 0);
  assert.equal((await f.run(due)).queued, 0);
  assert.equal(f.mails.length, 2);
  const sentKeys = [...f.rows.values()].filter(row => row.sentAt).map(row => row.eventKey);
  assert.deepEqual(sentKeys, [`response_overdue:i:${due.toISOString()}:owner`, "evidence:i:owner"]);
});

test("PROD incident reminders fail closed for absent, empty, mismatched and disabled pilot configuration", async () => {
  const f = fixture("DELIVERY", "AWAITING_OWNER", true);
  await f.queueGeneral();
  delete f.env.PROD_REMINDER_BOOKINGS;
  await f.run(due);
  f.env.PROD_REMINDER_BOOKINGS = "";
  await f.run(due);
  f.env.PROD_REMINDER_BOOKINGS = "b:someone-else:renter";
  await f.run(due);
  f.env.PROD_REMINDER_BOOKINGS = "b:owner:renter";
  delete f.env.PROD_INCIDENT_REMINDERS_ENABLED;
  await f.run(due);
  assert.equal(f.selected(), 1);
  assert.equal(f.reviewWrites(), 0);
  assert.equal(f.mails.length, 0);
});

test("incident pilot rechecks authorization under lock and before sending; general drain cannot send a reminder", async () => {
  const locked = fixture("DELIVERY", "AWAITING_OWNER", true);
  locked.beforeLock(() => { locked.env.PROD_REMINDER_BOOKINGS = ""; });
  assert.equal((await locked.run(due)).queued, 0);
  assert.equal(locked.reviewWrites(), 0);
  const sending = fixture("DELIVERY", "AWAITING_OWNER", true);
  sending.beforeSendCheck(() => { sending.env.PROD_REMINDER_BOOKINGS = ""; });
  assert.equal((await sending.run(due)).queued, 1);
  const [notice] = sending.rows.values();
  notice.leaseUntil = null;
  await sending.sendGeneral();
  assert.equal(notice.sentAt, undefined);
  assert.equal(sending.mails.length, 0);
});

for (const [stage, status, recipient] of [
  ["DELIVERY", "AWAITING_OWNER", owner],
  ["DELIVERY", "AWAITING_RENTER", renter],
  ["DELIVERY", "OPEN", owner],
  ["RETURN", "ESCALATED", renter],
]) {
  test(`${stage}/${status}: correct recipient, no duplicates or financial transition`, async () => {
    const { run, incident, mails, rows, reviewWrites } = fixture(stage, status);
    assert.equal((await run(new Date(+due - 25 * hour))).queued, 0);
    const withinWindow = new Date(+due - 23 * hour);
    assert.equal((await run(withinWindow)).queued, 1);
    assert.equal((await run(withinWindow)).queued, 0);
    assert.equal(incident.reviewStartedAt, null);
    assert.equal((await run(due)).queued, 1);
    assert.equal((await run(new Date(+due + 8 * 24 * hour))).queued, 0);
    assert.deepEqual(mails.map(mail => mail.to), [recipient.email, recipient.email]);
    assert.deepEqual([...rows.keys()].map(key => key.split(":")[0]), ["response_reminder", "response_overdue"]);
    assert.equal(reviewWrites(), 1);
    assert.equal(+incident.reviewStartedAt, +due);
    assert.equal(+incident.reviewDueAt, +due + 7 * 24 * hour);
    assert.equal(incident.status, status);
    assert.equal(incident.acceptedAt, null);
    assert.equal(incident.refundCents, null);
  });
}
