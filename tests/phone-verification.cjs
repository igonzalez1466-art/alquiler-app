const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const phone = '+48123456789';
const otherPhone = '+48987654321';

function fixture(onCheck = () => {}, deployment = {}) {
  const calls = [], invalidated = [], modules = new Map();
  const env = { TWILIO_ACCOUNT_SID: 'fake', TWILIO_AUTH_TOKEN: 'fake', TWILIO_VERIFY_SERVICE_SID: 'fake', ...deployment };
  const account = { id: 'me', phone: null, phoneVerifiedAt: null, phoneVerificationTarget: null, phoneVerificationSentAt: null };
  const other = { id: 'other', phone: null };
  const prisma = {
    user: {
      async findUnique({ where }) {
        if (where.id) return { ...account };
        calls.push('lookup');
        return [account, other].find(row => row.phone === where.phone) ?? null;
      },
      async update({ data }) {
        calls.push('challenge');
        Object.assign(account, data);
      },
      async updateMany({ where, data }) {
        calls.push('confirm');
        if (account.phoneVerificationTarget !== where.phoneVerificationTarget ||
            account.phoneVerificationSentAt !== where.phoneVerificationSentAt) return { count: 0 };
        if (other.phone === data.phone) throw Object.assign(new Error('unique'), { code: 'P2002' });
        Object.assign(account, data);
        return { count: 1 };
      },
    },
    booking: { findMany: async () => [] },
  };
  const mocks = {
    "@/app/components/ProfileAvatar": { default: "ProfileAvatar" },
    '@/app/lib/stagingCancellationCron': { isIsolatedStaging: () => false },
    '@/app/lib/prisma': { prisma },
    '@/app/lib/auth': { getSession: async () => ({ user: { id: account.id } }) },
    '@/app/lib/identityRequirement': { hasRequiredIdentity: () => true, safeIdentityReturn: () => null },
    '@/app/lib/identityVerification': { identityView: () => ({ status: 'verified', testMode: true }) },
    'next/cache': { revalidatePath: (...args) => invalidated.push(args) },
    'next/server': { NextResponse: { json: (body, options) => ({ body, ...options }) } },
    'next/navigation': { redirect: () => assert.fail('Unexpected redirect') },
    'next/link': { default: 'Link' },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    stripe: class { constructor() { assert.fail('Unexpected Stripe client'); } },
  };
  function load(file) {
    if (modules.has(file)) return modules.get(file);
    const exports = {};
    const source = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    });
    vm.runInNewContext(source.outputText, {
      exports, Date, Error, URLSearchParams, Buffer, console,
      process: { env },
      fetch: async (url, options) => {
        const checking = url.endsWith('/VerificationCheck');
        calls.push(checking ? 'twilio-check' : 'twilio-send');
        assert.equal(options.body.get('To'), phone);
        if (checking) onCheck(account);
        return { ok: true, json: async () => ({ status: 'approved' }) };
      },
      require(id) {
        if (id in mocks) return mocks[id];
        if (id === '@/app/components/PolandLocationField') return {default:'PolandLocationField'};
        if (id === './locationActions') return {saveHomeLocation(){}};
        if (id.startsWith('@/')) return load(id.slice(2) + '.ts');
        if (file === 'app/account/page.tsx' && id.startsWith('./')) return { default: id.slice(2) };
        if (id.startsWith('./')) return load(path.posix.join(path.posix.dirname(file), id + '.ts'));
        throw new Error('Missing test mock: ' + id);
      },
    });
    modules.set(file, exports);
    return exports;
  }
  return { account, other, calls, invalidated, load, env };
}

test('PROD phone pilot requires an exact user ID before starting an SMS challenge', async () => {
  for (const list of [undefined, '', ' , \t, ', 'me-other, other']) {
    const { account, calls, load } = fixture(undefined, {
      VERCEL_ENV: 'production', PROD_VERIFICATION_PILOT_USER_IDS: list,
    });
    const { startPhoneVerification } = load('app/account/phoneActions.ts');
    assert.equal((await startPhoneVerification(phone)).ok, false);
    assert.equal(account.phoneVerificationTarget, null);
    assert.deepEqual(calls, []);
  }
  const { calls, load, env } = fixture(undefined, {
    VERCEL_ENV: 'production', PROD_VERIFICATION_PILOT_USER_IDS: 'other, me ',
  });
  const { startPhoneVerification, confirmPhoneVerification } = load('app/account/phoneActions.ts');
  assert.equal((await startPhoneVerification(phone)).ok, true);
  assert.deepEqual(calls.splice(0), ['lookup', 'twilio-send', 'challenge']);
  env.PROD_VERIFICATION_PILOT_USER_IDS = '';
  assert.equal((await confirmPhoneVerification('123456')).ok, true);
  assert.deepEqual(calls, ['twilio-check', 'confirm']);
});

test('STAGING phone requests still work with an empty PROD pilot list', async () => {
  const { calls, load } = fixture(undefined, {
    VERCEL_ENV: 'preview', APP_URL: 'https://stagingmojaszafa.eu', PROD_VERIFICATION_PILOT_USER_IDS: '',
  });
  assert.equal((await load('app/account/phoneActions.ts').startPhoneVerification(phone)).ok, true);
  assert.deepEqual(calls, ['lookup', 'twilio-send', 'challenge']);
});

test('TEL-05 checks the normalized number before Twilio and preserves final uniqueness', async () => {
  const { account, other, calls, invalidated, load } = fixture();
  const { startPhoneVerification, confirmPhoneVerification } = load('app/account/phoneActions.ts');
  other.phone = phone;
  const duplicate = await startPhoneVerification('0048 123-456-789');
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.message, 'Ten numer telefonu jest już przypisany do innego konta.');
  assert.equal(Object.keys(duplicate).sort().join(','), 'message,ok');
  assert.deepEqual(calls.splice(0), ['lookup']);
  assert.equal(account.phoneVerificationTarget, null);

  other.phone = null;
  assert.equal((await startPhoneVerification('123 456 789')).ok, true);
  assert.deepEqual(calls.splice(0), ['lookup', 'twilio-send', 'challenge']);
  assert.match((await startPhoneVerification(phone)).message, /Poczekaj 30 sekund/);
  assert.deepEqual(calls, []);

  other.phone = phone;
  assert.match((await confirmPhoneVerification('123456')).message, /przypisany do innego konta/);
  assert.deepEqual(calls.splice(0), ['twilio-check', 'confirm']);
  assert.equal(account.phone, null);
  assert.equal(account.phoneVerifiedAt, null);
  assert.deepEqual(invalidated, []);

  other.phone = null;
  assert.equal((await confirmPhoneVerification('123456')).ok, true);
  assert.equal(account.phone, phone);
  assert.equal(account.phoneVerificationTarget, null);
  assert.deepEqual(invalidated, [['/account'], ['/bookings/[id]', 'page'], ['/listing/[id]', 'page']]);
  calls.length = 0;
  const same = await startPhoneVerification('123456789');
  assert.equal(same.alreadyVerified, true);
  assert.notEqual(same.maskedPhone, phone);
  assert.deepEqual(calls, []);

  account.phoneVerificationTarget = 'invalid';
  account.phoneVerificationSentAt = new Date();
  assert.equal((await confirmPhoneVerification('123456')).ok, false);
  assert.deepEqual(calls, []);
});

test('TEL-05 cannot confirm a challenge superseded while Twilio was checking it', async () => {
  const { account, calls, invalidated, load } = fixture(row => {
    row.phoneVerificationTarget = otherPhone;
    row.phoneVerificationSentAt = new Date();
  });
  const { confirmPhoneVerification } = load('app/account/phoneActions.ts');
  Object.assign(account, { phoneVerificationTarget: phone, phoneVerificationSentAt: new Date() });
  assert.match((await confirmPhoneVerification('123456')).message, /Kod wygasł/);
  assert.deepEqual(calls, ['twilio-check', 'confirm']);
  assert.equal(account.phone, null);
  assert.equal(account.phoneVerificationTarget, otherPhone);
  assert.deepEqual(invalidated, []);
});

const descendants = node => Array.isArray(node) ? node.flatMap(descendants)
  : node && typeof node === 'object' ? [node, ...descendants(node.props?.children)] : [];

test('TEL-06 uses the same phone status in account and notifications', async () => {
  const { account, load } = fixture();
  const { GET } = load('app/api/bookings/pending-tasks/route.ts');
  const AccountPage = load('app/account/page.tsx').default;
  for (const [number, timestamp, verified] of [
    [null, new Date(), false],
    ['   ', new Date(), false],
    ['123', new Date(), false],
    [phone + '\n', new Date(), false],
    [phone, null, false],
    [otherPhone, new Date(), true],
  ]) {
    Object.assign(account, { phone: number, phoneVerifiedAt: timestamp });
    const panel = descendants(await AccountPage({})).find(node => node.type === 'PhoneVerification');
    assert.equal(panel.props.verified, verified);
    if (!verified) assert.equal(panel.props.maskedPhone, '—');
    const tasks = await GET();
    assert.equal(tasks.body.tasks.some(task => task.id === 'profile:phone'), !verified);
  }
});
