import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { Prisma } from '@prisma/client';
import nextServer from 'next/server.js';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const databaseUrl = 'postgresql://qa:dummy@staging.invalid/db';
const staging = {
  VERCEL_ENV: 'preview',
  VERCEL_GIT_COMMIT_REF: 'staging',
  APP_URL: 'https://stagingmojaszafa.eu',
  DATABASE_URL: databaseUrl,
  STAGING_CRON_DATABASE_URL_SHA256: createHash('sha256').update(databaseUrl).digest('hex'),
  STRIPE_SECRET_KEY: 'sk_test_dummy',
  STAGING_REVIEW_INVITATION_EMAILS: ' OWNER@example.invalid, renter@example.invalid ',
  CRON_SECRET: 'mock-cron-secret',
  SMTP_HOST: 'mock', SMTP_USER: 'mock', SMTP_PASS: 'mock',
};

function load(path, env, modules) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, root), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, URL, process: { env }, console: { error() {} },
    require(id) {
      assert.ok(Object.hasOwn(modules, id), 'Unmocked dependency: ' + id);
      return modules[id];
    },
  });
  return exports;
}

function fixture(overrides = {}) {
  const env = { ...staging, ...overrides };
  const calls = [], messages = [], reviewed = new Set(), statuses = new Map();
  const booking = {
    id: 'booking', bookingNumber: 1, ownerId: 'o',
    owner: { id: 'o', email: 'owner@example.invalid', name: 'Owner' },
    renter: { id: 'r', email: 'renter@example.invalid', name: 'Renter' },
    listing: { title: 'Test listing' },
  };
  const state = { eligible: true, beforeClaim: () => {} };
  const prisma = {
    booking: { async findUnique() { return booking; } },
    review: { async findFirst({ where }) { return reviewed.has(where.reviewerId) ? { id: 'review' } : null; } },
    async $queryRaw(strings, ...values) {
      const query = Prisma.sql(strings, ...values);
      calls.push(query);
      if (query.text.includes('UPDATE "ReviewInvitation"')) {
        const [, recipient] = values;
        state.beforeClaim(recipient);
        if (!state.eligible || reviewed.has(recipient) || statuses.get(recipient) !== 'PENDING') return [];
        statuses.set(recipient, 'SENDING');
        return [{ recipientId: recipient }];
      }
      return state.eligible ? [{ id: booking.id }] : [];
    },
    async $executeRaw(strings, ...values) {
      const query = Prisma.sql(strings, ...values);
      calls.push(query);
      const [, recipient] = values;
      if (query.text.includes('INSERT INTO')) {
        if (!statuses.has(recipient)) statuses.set(recipient, 'PENDING');
      } else if (query.text.includes("'SKIPPED'")) {
        if (statuses.get(recipient) === 'PENDING') statuses.set(recipient, 'SKIPPED');
      } else if (query.text.includes("'SENT'")) {
        assert.equal(statuses.get(recipient), 'SENDING');
        statuses.set(recipient, 'SENT');
      } else {
        assert.match(query.text, /INTERVAL '1 hour'/);
        statuses.set(values[2], values[0]);
      }
    },
  };
  const modules = {
    'node:crypto': { createHash }, 'next/server': nextServer,
    '@prisma/client': { Prisma }, '@/app/lib/prisma': { prisma },
    '@/app/lib/mailer': { async sendMail(message) {
      messages.push(message);
      if (state.smtpError) throw state.smtpError;
    } },
  };
  modules['@/app/lib/stagingCancellationCron'] = load('app/lib/stagingCancellationCron.ts', env, modules);
  const service = load('app/lib/reviewInvitations.ts', env, modules);
  modules['@/app/lib/reviewInvitations'] = service;
  const { GET } = load('app/api/cron/review-invitations/route.ts', env, modules);
  return { ...service, GET, calls, messages, booking, reviewed, statuses, state };
}

const request = (bearer = 'Bearer mock-cron-secret') => new Request('https://stagingmojaszafa.eu/api/cron/review-invitations', {
  headers: bearer ? { authorization: bearer } : {},
});

test('auth and isolation run before database or SMTP on both invitation entry points', async () => {
  for (const bearer of [null, 'Bearer wrong']) {
    const f = fixture();
    assert.equal((await f.GET(request(bearer))).status, 401);
    assert.deepEqual(f.calls, []);
  }
  for (const bad of [
    { VERCEL_GIT_COMMIT_REF: 'feature' }, { VERCEL_ENV: undefined }, { APP_URL: 'https://wrong.invalid' },
    { DATABASE_URL: 'postgresql://unexpected.invalid/db' }, { STRIPE_SECRET_KEY: 'sk_live_dummy' },
    { STAGING_CRON_DATABASE_URL_SHA256: undefined },
  ]) {
    const f = fixture(bad);
    assert.equal((await f.GET(request())).status, 503);
    await f.inviteBookingReview(f.booking.id);
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.messages, []);
  }
});

test('only exact authorized recipients receive email, and an empty list does no work', async () => {
  const empty = fixture({ STAGING_REVIEW_INVITATION_EMAILS: undefined });
  assert.deepEqual(await (await empty.GET(request())).json(), { processed: 0 });
  await empty.inviteBookingReview(empty.booking.id);
  assert.deepEqual(empty.calls, []);

  const f = fixture({ STAGING_REVIEW_INVITATION_EMAILS: ' OWNER@example.invalid , *@example.invalid' });
  assert.deepEqual(await (await f.GET(request())).json(), { processed: 1 });
  assert.deepEqual(f.messages.map(message => message.to), ['owner@example.invalid']);
  assert.equal(f.statuses.get('r'), undefined);
  assert.match(f.calls[0].text, /lower\(btrim\(u.email\)\) IN/);
  assert.deepEqual(f.calls[0].values, ['owner@example.invalid']);
});

test('batch, direct eligibility and atomic claim use the same booking and incident conditions', async () => {
  const f = fixture();
  await f.GET(request());
  const queries = [f.calls[0], f.calls[1], f.calls.find(query => query.text.includes("SET status = 'SENDING'"))];
  for (const { text } of queries) {
    assert.match(text, /b.status = 'CONFIRMED' AND b."cancelledAt" IS NULL/);
    assert.match(text, /b."paymentStatus" = 'PAID'/);
    assert.match(text, /b."rentRefundedCents" < COALESCE/);
    assert.match(text, /b."returnConfirmationStatus" IN \('CONFIRMED', 'AUTO_CONFIRMED'\)/);
    assert.match(text, /b."settlementCompletedAt" IS NOT NULL/);
    assert.match(text, /c.status <> 'RESOLVED'/);
    assert.match(text, /"damageClaimStatus" NOT IN \('OPEN', 'CLAIMED'\)/);
    assert.match(text, /issue.details->>'resolvedAt'/);
  }
  const ineligible = fixture();
  ineligible.state.eligible = false;
  await ineligible.inviteBookingReview(ineligible.booking.id);
  assert.deepEqual(ineligible.messages, []);

  const changed = fixture();
  changed.state.beforeClaim = () => { changed.state.eligible = false; };
  await changed.inviteBookingReview(changed.booking.id);
  assert.deepEqual(changed.messages, []);
});

test('concurrent calls send once per role and skip reviews recorded before or during the claim', async () => {
  const f = fixture();
  await Promise.all([f.inviteBookingReview(f.booking.id), f.inviteBookingReview(f.booking.id)]);
  await f.inviteBookingReview(f.booking.id);
  assert.equal(f.messages.length, 2);
  assert.match(f.messages.find(m => m.to === 'owner@example.invalid').text, /najemcą Renter/);
  assert.match(f.messages.find(m => m.to === 'renter@example.invalid').text, /właścicielem Owner/);

  const r = fixture();
  r.reviewed.add('o');
  r.state.beforeClaim = recipient => r.reviewed.add(recipient);
  await r.inviteBookingReview(r.booking.id);
  assert.deepEqual(r.messages, []);
  assert.equal(r.statuses.get('o'), 'SKIPPED');
  assert.match(r.calls.find(query => query.text.includes("SET status = 'SENDING'")).text, /NOT EXISTS \(SELECT 1 FROM "Review"/);
});

test('an ambiguous SMTP failure is never retried automatically', async () => {
  const f = fixture();
  f.state.smtpError = new Error('Unknown result after SMTP submission');
  await f.inviteBookingReview(f.booking.id);
  await f.inviteBookingReview(f.booking.id);
  assert.equal(f.messages.length, 2);
  assert.deepEqual([...f.statuses.values()], ['UNKNOWN', 'UNKNOWN']);
});
