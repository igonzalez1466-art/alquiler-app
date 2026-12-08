const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHash } = require('node:crypto');
const ts = require('typescript');

const qaOrigin = 'https://mojaszafa-qa-payout-git-staging-inigos-projects-7b8237e1.vercel.app';
const stagingOrigin = 'https://stagingmojaszafa.eu';
const stagingDeployment = 'alquiler-app-staging-bce3336vw-inigos-projects-7b8237e1.vercel.app';
const stripeUrl = 'https://connect.stripe.com/express/acct_owner/token';
const unavailable = '/account?payoutError=unavailable#wyplaty';
const source = fs.readFileSync(path.join(__dirname, '../app/account/connectActions.ts'), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
});
const scopeSource = fs.readFileSync(path.join(__dirname, '../app/lib/stripeEventScope.ts'), 'utf8');
const scopeScript = ts.transpileModule(scopeSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;

function setup(options = {}) {
  const {
    userId = 'owner', origin = qaOrigin, isolated = true,
    deployment = 'mojaszafa-qa-payout-bkr0wut3g-inigos-projects-7b8237e1.vercel.app',
    readKey = 'rk_test_read', expressKey = 'sk_test_express', stagingKey = 'sk_test_staging',
    stagingPlatform = 'acct_platform', expressPlatform = stagingPlatform,
    account = { id: 'acct_owner', type: 'none', controller: { stripe_dashboard: { type: 'express' } } },
    target = stripeUrl, fail = false, liveBalance = true, env = {},
  } = options;
  const calls = [];
  const usersQueried = [];
  class Stripe {
    constructor(key) {
      this.accounts = {
        retrieve: async id => {
          calls.push(['retrieve', key, id]);
          if (id) return account;
          return { id: key === stagingKey || key === env.STRIPE_LIVE_EXPRESS_SECRET_KEY ? expressPlatform : stagingPlatform };
        },
        createLoginLink: async id => {
          calls.push(['createLoginLink', key, id]);
          if (fail) throw new Error('Stripe internal details');
          return { url: target };
        },
      };
      this.balance = { retrieve: async (_, { stripeAccount }) => {
        calls.push(['balance', key, stripeAccount]);
        return { livemode: liveBalance };
      } };
    }
  }

  const exports = {};
  const deps = {
    stripe: Stripe,
    'next/navigation': { redirect(url) { throw Object.assign(new Error('Redirect'), { url }); } },
    '@/app/lib/auth': { getSession: async () => userId && { user: { id: userId } } },
    '@/app/lib/prisma': {
      prisma: { user: { async findUnique({ where }) {
        assert.equal(where.id, userId);
        usersQueried.push(where.id);
        return where.id === 'owner' ? { stripeAccountId: 'acct_owner' } : null;
      } } },
    },
    '@/app/lib/stagingCancellationCron': { isIsolatedStaging: () => isolated },
  };
  const process = { env: {
    NEXTAUTH_URL: origin, VERCEL_URL: deployment, STRIPE_SECRET_KEY: readKey,
    QA_PAYOUT_STRIPE_EXPRESS_SECRET_KEY: expressKey,
    STAGING_STRIPE_EXPRESS_SECRET_KEY: stagingKey, ...env,
  } };
  const scope = {};
  vm.runInNewContext(scopeScript, { exports: scope, require: id => id === 'node:crypto' ? require(id) : deps[id], process });
  deps['@/app/lib/stripeEventScope'] = scope;
  const logs = [];
  vm.runInNewContext(outputText, {
    exports, URL, require: id => deps[id], process,
    console: Object.fromEntries(['log', 'info', 'warn', 'error'].map(method => [method, (...args) => logs.push(args)])),
  });
  const redirectsTo = url => assert.rejects(() => exports.openStripeConnectDashboard('acct_owner'), error => error.url === url);
  return { calls, redirectsTo, usersQueried, logs };
}

test('QA Express rejects unauthenticated users and callers without their own connected account', async () => {
  for (const [userId, destination] of [[null, '/login?callbackUrl=/account'], ['other-user', '/account#wyplaty']]) {
    const { redirectsTo, calls } = setup({ userId });
    await redirectsTo(destination);
    assert.deepEqual(calls, []);
  }
});

test('QA Express verifies ownership with the restricted key and uses the separate TEST key for the login link', async () => {
  const { redirectsTo, calls } = setup();
  await redirectsTo(stripeUrl);
  assert.deepEqual(calls, [
    ['retrieve', 'rk_test_read', 'acct_owner'],
    ['createLoginLink', 'sk_test_express', 'acct_owner'],
  ]);
});

test('QA Express refuses inconsistent or non-Express accounts', async () => {
  for (const account of [
    { id: 'acct_other', type: 'express' },
    { id: 'acct_owner', type: 'express', metadata: { userId: 'other-user' } },
    { id: 'acct_owner', type: 'standard' },
  ]) {
    const { redirectsTo, calls } = setup({ account });
    await redirectsTo(unavailable);
    assert.deepEqual(calls, [['retrieve', 'rk_test_read', 'acct_owner']]);
  }
});

test('QA Express requires isolated staging and the two expected TEST key types', async () => {
  for (const options of [{ isolated: false }, { deployment: 'unrelated.vercel.app' }, { expressKey: '' }, { expressKey: 'sk_live_bad' },
    { expressKey: 'rk_test_bad' }, { readKey: 'sk_test_bad' }]) {
    const { redirectsTo, calls } = setup(options);
    await redirectsTo(unavailable);
    assert.deepEqual(calls, []);
  }
});

test('Express hides provider failures and only redirects to the HTTPS Stripe origin', async () => {
  await setup({ fail: true }).redirectsTo(unavailable);
  for (const target of ['http://connect.stripe.com/express/token', 'https://connect.stripe.com.evil.test/',
    'https://connect.stripe.com:123/express/token', 'https://evil@connect.stripe.com/express/token',
    'blob:https://connect.stripe.com/token', 'https://evil.test/', 'invalid']) {
    await setup({ target }).redirectsTo(unavailable);
  }
});

test('STAGING Express uses its own TEST key after matching the two platform accounts', async () => {
  for (const readKey of ['sk_test_reader', 'rk_test_reader']) {
    const { redirectsTo, calls } = setup({ origin: stagingOrigin, deployment: stagingDeployment, readKey });
    await redirectsTo(stripeUrl);
    assert.deepEqual(calls, [
      ['retrieve', readKey, 'acct_owner'],
      ['retrieve', readKey, undefined],
      ['retrieve', 'sk_test_staging', undefined],
      ['createLoginLink', 'sk_test_staging', 'acct_owner'],
    ]);
  }
});

test('STAGING Express rejects Connect ownership and platform mismatches before creating links', async () => {
  for (const options of [
    { account: { id: 'acct_owner', type: 'express', metadata: { userId: 'other-user' } } },
    { expressPlatform: 'acct_qa' },
  ]) {
    const { redirectsTo, calls } = setup({ origin: stagingOrigin, deployment: stagingDeployment, ...options });
    await redirectsTo(unavailable);
    assert.ok(calls.length > 0);
    assert.ok(calls.every(([method]) => method === 'retrieve'));
  }
});

test('Express rejects cross-environment origins and deployments and never falls back to the other secret', async () => {
  for (const options of [
    { origin: stagingOrigin },
    { deployment: stagingDeployment },
    { origin: 'https://mojaszafa.com', deployment: stagingDeployment },
    { origin: stagingOrigin, deployment: stagingDeployment, isolated: false },
    { origin: stagingOrigin, deployment: stagingDeployment, stagingKey: '' },
    { origin: stagingOrigin, deployment: stagingDeployment, stagingKey: 'sk_live_bad' },
    { origin: stagingOrigin, deployment: stagingDeployment, readKey: 'sk_live_bad' },
    { expressKey: '' },
  ]) {
    const { redirectsTo, calls } = setup(options);
    await redirectsTo(unavailable);
    assert.deepEqual(calls, []);
  }
});

function liveSetup(options = {}) {
  const db = 'postgresql://test.invalid/isolated-live-fixture';
  return setup({
    origin: 'https://mojaszafa.com', deployment: stagingDeployment,
    account: { id: 'acct_owner', type: 'express', metadata: { userId: 'owner' } },
    ...options,
    env: {
      VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', APP_URL: 'https://mojaszafa.com',
      DATABASE_URL: db, STRIPE_LIVE_DATABASE_URL_SHA256: createHash('sha256').update(db).digest('hex'),
      STRIPE_LIVE_PLATFORM_ACCOUNT_ID: 'acct_platform', STRIPE_LIVE_EXPRESS_ENABLED: 'true',
      STRIPE_LIVE_EXPRESS_READ_KEY: 'rk_live_reader', STRIPE_LIVE_EXPRESS_SECRET_KEY: 'sk_live_express',
      ...options.env,
    },
  });
}

test('LIVE Express only opens for the linked owner using the scoped LIVE reader and dedicated link key', async () => {
  const { redirectsTo, calls, usersQueried, logs } = liveSetup();
  await redirectsTo(stripeUrl);
  assert.deepEqual(usersQueried, ['owner']);
  assert.deepEqual(calls, [
    ['retrieve', 'rk_live_reader', 'acct_owner'],
    ['retrieve', 'rk_live_reader', undefined],
    ['retrieve', 'sk_live_express', undefined],
    ['balance', 'rk_live_reader', 'acct_owner'],
    ['createLoginLink', 'sk_live_express', 'acct_owner'],
  ]);
  assert.deepEqual(logs, []);
});

test('LIVE Express rejects missing sessions and missing, mismatched, or non-Express accounts', async () => {
  for (const [options, expected, users] of [
    [{ userId: null }, '/login?callbackUrl=/account', []],
    [{ userId: 'stranger' }, '/account#wyplaty', ['stranger']],
    [{ account: { id: 'acct_other', type: 'express', metadata: { userId: 'owner' } } }, unavailable, ['owner']],
    [{ account: { id: 'acct_owner', type: 'express', metadata: { userId: 'stranger' } } }, unavailable, ['owner']],
    [{ account: { id: 'acct_owner', type: 'express' } }, unavailable, ['owner']],
    [{ account: { id: 'acct_owner', type: 'standard', metadata: { userId: 'owner' } } }, unavailable, ['owner']],
  ]) {
    const { redirectsTo, calls, usersQueried } = liveSetup(options);
    await redirectsTo(expected);
    assert.deepEqual(usersQueried, users);
    assert.ok(!calls.some(([method]) => method === 'createLoginLink'));
  }
});

test('LIVE Express fails closed before touching Neon or Stripe unless deployment, database, mode and keys are approved', async () => {
  for (const options of [
    { env: { STRIPE_LIVE_EXPRESS_ENABLED: undefined, STRIPE_LIVE_EVENTS_ENABLED: 'true' } },
    { env: { VERCEL_ENV: 'preview' } }, { env: { VERCEL_GIT_COMMIT_REF: 'staging' } },
    { env: { APP_URL: stagingOrigin } }, { origin: stagingOrigin, isolated: false },
    { deployment: 'unrelated.vercel.app' },
    { env: { DATABASE_URL: 'postgresql://test.invalid/other' } },
    { env: { STRIPE_LIVE_DATABASE_URL_SHA256: undefined } },
    { env: { STRIPE_LIVE_PLATFORM_ACCOUNT_ID: undefined } },
    { env: { STRIPE_LIVE_EXPRESS_READ_KEY: 'rk_test_wrong' } },
    { env: { STRIPE_LIVE_EXPRESS_READ_KEY: 'sk_live_overprivileged' } },
    { env: { STRIPE_LIVE_EXPRESS_SECRET_KEY: 'sk_test_wrong' } },
    { env: { STRIPE_LIVE_EXPRESS_SECRET_KEY: undefined } },
  ]) {
    const { redirectsTo, calls, usersQueried } = liveSetup(options);
    await redirectsTo(unavailable);
    assert.deepEqual(calls, []);
    assert.deepEqual(usersQueried, []);
  }
});

test('LIVE Express rejects platform mismatches and a TEST balance even with LIVE-shaped keys', async () => {
  for (const options of [
    { expressPlatform: 'acct_wrong' }, { stagingPlatform: 'acct_wrong' },
    { stagingPlatform: 'acct_owner', env: { STRIPE_LIVE_PLATFORM_ACCOUNT_ID: 'acct_owner' } },
    { liveBalance: false }, { liveBalance: null },
  ]) {
    const { redirectsTo, calls } = liveSetup(options);
    await redirectsTo(unavailable);
    assert.ok(!calls.some(([method]) => method === 'createLoginLink'));
  }
});

test('LIVE Express never redirects to an invalid destination or logs the link', async () => {
  for (const target of ['http://connect.stripe.com/token', 'https://connect.stripe.com.evil.test/token',
    'https://evil@connect.stripe.com/token', 'https://connect.stripe.com:123/token', 'https://evil.test/token']) {
    const { redirectsTo, calls, logs } = liveSetup({ target });
    await redirectsTo(unavailable);
    assert.equal(calls.at(-1)[0], 'createLoginLink');
    assert.deepEqual(logs, []);
  }
});
