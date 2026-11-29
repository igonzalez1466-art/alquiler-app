import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import nextServer from 'next/server.js';
import ts from 'typescript';

const { NextResponse } = nextServer;
const root = new URL('../', import.meta.url);
const { schedules } = JSON.parse(readFileSync(new URL('vercel.json', root), 'utf8'));
const databaseUrl = 'postgresql://staging:dummy@db.invalid/staging';
const staging = {
  VERCEL_ENV: 'preview',
  VERCEL_GIT_COMMIT_REF: 'staging',
  APP_URL: 'https://stagingmojaszafa.eu',
  CRON_SECRET: 'test-cron-secret',
  DATABASE_URL: databaseUrl,
  STAGING_CRON_DATABASE_URL_SHA256: createHash('sha256').update(databaseUrl).digest('hex'),
  STRIPE_SECRET_KEY: 'sk_test_example',
};

async function runSettlement(overrides = {}, bearer = 'Bearer test-cron-secret') {
  const calls = [];
  const schedule = schedules['settle-rent'];
  const { GET } = load('app' + schedule.path + '/route.ts', { ...staging, ...overrides }, {
    'node:crypto': { createHash },
    'next/server': { NextResponse },
    '@prisma/client': { Prisma: { DbNull: Symbol(), JsonNull: Symbol() } },
    '@/app/lib/prisma': { prisma: { booking: {
      async findMany({ where }) {
        const queue = where.status === 'CANCELLED' ? 'cancellations' : 'rent';
        calls.push(queue);
        return [{ id: queue }];
      },
      async update() { calls.push('attempt'); },
    } } },
    '@/app/lib/rentOnlySettlement': { async settleRentOnlyBooking() { calls.push('settle'); return true; } },
    '@/app/lib/renterCancellation': { async processRenterCancellation() { calls.push('refund-retry'); return 'SUCCEEDED'; } },
    '@/app/lib/incidentNotification': { async sendPendingIncidentEmails() { calls.push('email'); } },
  });
  const request = new Request('https://stagingmojaszafa.eu' + schedule.path, {
    method: schedule.requestMethod, headers: bearer === null ? {} : { authorization: bearer },
  });
  return { response: await GET(request), calls };
}

test('settle-rent authenticates before accessing any work queue', async () => {
  for (const [overrides, bearer] of [[{}, null], [{}, 'Bearer wrong'], [{ CRON_SECRET: undefined }, undefined]]) {
    const { response, calls } = await runSettlement(overrides, bearer);
    assert.equal(response.status, 401);
    assert.deepEqual(calls, []);
  }
});

test('settle-rent rejects an unverified Preview before database, Stripe or email work', async () => {
  for (const overrides of [
    { VERCEL_GIT_COMMIT_REF: 'feature', APP_URL: 'https://preview.invalid' },
    { VERCEL_GIT_COMMIT_REF: undefined },
    { VERCEL_ENV: undefined },
    { VERCEL_ENV: undefined, VERCEL_GIT_COMMIT_REF: undefined, APP_URL: undefined },
    { APP_URL: 'https://stagingmojaszafa.eu.example.invalid' },
    { DATABASE_URL: 'postgresql://prod:dummy@db.invalid/prod' },
    { DATABASE_URL: undefined },
    { STAGING_CRON_DATABASE_URL_SHA256: undefined },
    { STRIPE_SECRET_KEY: undefined },
    { STRIPE_SECRET_KEY: 'sk_live_example' },
    { STRIPE_SECRET_KEY: 'rk_live_example' },
  ]) {
    const { response, calls } = await runSettlement(overrides);
    assert.equal(response.status, 503);
    assert.deepEqual(calls, []);
  }
});

test('settle-rent allows all existing work queues in verified staging and preserves the production contract', async () => {
  assert.equal(schedules['settle-rent'].requestMethod, 'GET');
  for (const overrides of [{}, { STRIPE_SECRET_KEY: 'rk_test_example' }, {
    VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', APP_URL: 'https://production.invalid',
    STAGING_CRON_DATABASE_URL_SHA256: undefined, STRIPE_SECRET_KEY: 'sk_live_example',
  }]) {
    const { response, calls } = await runSettlement(overrides);
    assert.equal(response.status, 200);
    assert.deepEqual(calls, ['rent', 'attempt', 'settle', 'cancellations', 'refund-retry', 'email']);
  }
});

function load(file, env, modules) {
  const source = readFileSync(new URL(file, root), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, URL, process: { env }, console: { log() {}, error() {} },
    require(id) {
      if (Object.hasOwn(modules, id)) return modules[id];
      if (id === '@/app/lib/stagingCancellationCron') {
        return load('app/lib/stagingCancellationCron.ts', env, modules);
      }
      throw new Error('Unexpected dependency: ' + id);
    },
  });
  return exports;
}

for (const name of ['cancel-unpaid-bookings', 'cancel-unaccepted-bookings']) {
  const schedule = schedules[name];
  const file = 'app' + schedule.path + '/route.ts';

  async function run(overrides = {}, query = '', bearer = 'Bearer test-cron-secret', mocks = {}) {
    const queries = [];
    const { GET } = load(file, { ...staging, ...overrides }, {
      'node:crypto': { createHash },
      'next/server': { NextResponse },
      '@/app/lib/prisma': { prisma: { booking: { async findMany(args) {
        queries.push(args);
        return mocks.bookings ?? [];
      } } } },
      '@/app/lib/mailer': { sendMail: mocks.sendMail },
      '@/app/lib/paymentExpiry': { expireUnpaidBooking: mocks.expireUnpaidBooking },
      '@/app/lib/approvalExpiry': { APPROVAL_WINDOW_MS: 43_200_000 },
    });
    const request = new Request('https://stagingmojaszafa.eu' + schedule.path + query, {
      method: schedule.requestMethod,
      headers: { authorization: bearer },
    });
    return { response: await GET(request), queries };
  }

  test(name + ' accepts the configured GET in isolated staging', async () => {
    assert.equal(schedule.requestMethod, 'GET');
    const { response, queries } = await run();
    assert.equal(response.status, 200);
    assert.equal(queries.length, 1);
    assert.equal(Object.hasOwn(queries[0].where, 'bookingNumber'), false);
  });

  test(name + ' keeps authenticated single-booking runs and input validation', async () => {
    for (const overrides of [{}, { VERCEL_GIT_COMMIT_REF: 'feature', APP_URL: 'https://preview.invalid' }]) {
      const { response, queries } = await run(overrides, '?bookingNumber=42');
      assert.equal(response.status, 200);
      assert.equal(queries.length, 1);
      assert.equal(queries[0].where.bookingNumber, 42);
    }
    for (const query of ['?bookingNumber=', '?bookingNumber=0', '?bookingNumber=1.5', '?bookingNumber=9007199254740992']) {
      const { response, queries } = await run({}, query);
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error, 'Invalid bookingNumber');
      assert.equal(queries.length, 0);
    }
    const { response, queries } = await run({}, '', 'Bearer wrong');
    assert.equal(response.status, 401);
    assert.equal(queries.length, 0);
  });

  test(name + ' fails before querying when staging isolation is unverified', async () => {
    for (const overrides of [
      { DATABASE_URL: 'postgresql://prod:dummy@db.invalid/prod' },
      { DATABASE_URL: undefined },
      { STAGING_CRON_DATABASE_URL_SHA256: undefined },
      { STRIPE_SECRET_KEY: 'sk_live_example' },
      { STRIPE_SECRET_KEY: 'rk_live_example' },
      { STRIPE_SECRET_KEY: undefined },
      { APP_URL: 'https://stagingmojaszafa.eu.example.invalid' },
      { VERCEL_GIT_COMMIT_REF: undefined },
    ]) {
      for (const query of ['', '?bookingNumber=42']) {
        const { response, queries } = await run(overrides, query);
        assert.equal(response.status, 503);
        assert.equal(queries.length, 0);
      }
    }
  });

  test(name + ' preserves the batch rules outside staging', async () => {
    const preview = await run({ VERCEL_GIT_COMMIT_REF: 'feature', APP_URL: 'https://preview.invalid' });
    assert.equal(preview.response.status, 400);
    assert.equal(preview.queries.length, 0);

    const production = await run({ VERCEL_ENV: 'production', STAGING_CRON_DATABASE_URL_SHA256: undefined });
    assert.equal(production.response.status, 200);
    assert.equal(production.queries.length, 1);
  });

  if (name !== 'cancel-unpaid-bookings') continue;

  const booking = {
    id: 'unpaid-1',
    bookingNumber: 10122,
    startDate: new Date('2026-11-30T12:00:00Z'),
    endDate: new Date('2026-12-01T12:00:00Z'),
    renter: { name: 'Anna <test>', email: 'renter@example.invalid' },
    owner: { name: 'Jan & Ewa', email: 'owner@example.invalid' },
    listing: { id: 'listing-1', title: 'Kurtka <zimowa>', pricePerDay: 45 },
  };

  test('unpaid cancellation sends one Polish message per role across concurrent runs and retries', async () => {
    let cancelled = false;
    const messages = [];
    const mocks = {
      bookings: [booking],
      async expireUnpaidBooking() {
        if (cancelled) return false;
        cancelled = true;
        return true;
      },
      async sendMail(message) { messages.push(message); },
    };
    const invoke = () => run({}, '?bookingNumber=10122', undefined, mocks);
    const results = await Promise.all([invoke(), invoke()]);
    results.push(await invoke());
    const bodies = await Promise.all(results.map(({ response }) => response.json()));
    assert.deepEqual(bodies.map((body) => body.cancelled).sort(), [0, 0, 1]);
    assert.deepEqual(messages.map((message) => message.to), [booking.renter.email, booking.owner.email]);
    const [renter, owner] = messages;
    assert.match(renter.html, /Cześć Anna &lt;test&gt;/);
    assert.match(renter.html, /możesz złożyć nową rezerwację/);
    assert.match(owner.html, /Cześć Jan &amp; Ewa/);
    assert.match(owner.html, /najemca nie opłacił jej w ciągu 12 godzin/);
    assert.match(owner.html, /nie blokuje już terminów/);
    for (const message of messages) {
      assert.match(message.subject, /#10122/);
      assert.match(message.html, /Kurtka &lt;zimowa&gt;/);
    }
    assert.equal(results[0].queries[0].include.owner.select.email, true);
  });

  test('unpaid cancellation notifies the owner independently and deduplicates a shared mailbox', async () => {
    for (const [renterEmail, failRenter, expected] of [
      ['', false, [booking.owner.email]],
      [booking.renter.email, true, [booking.renter.email, booking.owner.email]],
      [' OWNER@example.invalid ', false, ['OWNER@example.invalid']],
    ]) {
      const attempts = [];
      const { response } = await run({}, '', undefined, {
        bookings: [{ ...booking, renter: { ...booking.renter, email: renterEmail } }],
        async expireUnpaidBooking() { return true; },
        async sendMail({ to }) {
          attempts.push(to);
          if (failRenter && to === renterEmail) throw new Error('Mock SMTP error');
        },
      });
      assert.equal((await response.json()).cancelled, 1);
      assert.deepEqual(attempts, expected);
    }
  });
}
