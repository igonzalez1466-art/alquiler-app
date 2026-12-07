const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { test } = require('node:test');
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

function setup(options = {}) {
  const {
    userId = 'owner', origin = qaOrigin, isolated = true,
    deployment = 'mojaszafa-qa-payout-bkr0wut3g-inigos-projects-7b8237e1.vercel.app',
    readKey = 'rk_test_read', expressKey = 'sk_test_express', stagingKey = 'sk_test_staging',
    stagingPlatform = 'acct_platform', expressPlatform = stagingPlatform,
    account = { id: 'acct_owner', type: 'none', controller: { stripe_dashboard: { type: 'express' } } },
    target = stripeUrl, fail = false,
  } = options;
  const calls = [];
  class Stripe {
    constructor(key) {
      this.accounts = {
        retrieve: async id => {
          calls.push(['retrieve', key, id]);
          if (id) return account;
          return { id: key === stagingKey ? expressPlatform : stagingPlatform };
        },
        createLoginLink: async id => {
          calls.push(['createLoginLink', key, id]);
          if (fail) throw new Error('Stripe internal details');
          return { url: target };
        },
      };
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
        return where.id === 'owner' ? { stripeAccountId: 'acct_owner' } : null;
      } } },
    },
    '@/app/lib/stagingCancellationCron': { isIsolatedStaging: () => isolated },
  };
  vm.runInNewContext(outputText, {
    exports, URL, require: id => deps[id],
    process: { env: {
      NEXTAUTH_URL: origin, VERCEL_URL: deployment, STRIPE_SECRET_KEY: readKey,
      QA_PAYOUT_STRIPE_EXPRESS_SECRET_KEY: expressKey,
      STAGING_STRIPE_EXPRESS_SECRET_KEY: stagingKey,
    } },
  });
  const redirectsTo = url => assert.rejects(() => exports.openStripeConnectDashboard('acct_owner'), error => error.url === url);
  return { calls, redirectsTo };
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
