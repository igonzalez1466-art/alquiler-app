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

function load(file, env, modules) {
  const source = readFileSync(new URL(file, root), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, URL, process: { env }, console: { log() {} },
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

  async function run(overrides = {}, query = '', bearer = 'Bearer test-cron-secret') {
    const queries = [];
    const { GET } = load(file, { ...staging, ...overrides }, {
      'node:crypto': { createHash },
      'next/server': { NextResponse },
      '@/app/lib/prisma': { prisma: { booking: { async findMany(args) {
        queries.push(args);
        return [];
      } } } },
      '@/app/lib/mailer': {},
      '@/app/lib/paymentExpiry': {},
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
}
