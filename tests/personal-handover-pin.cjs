const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { AsyncLocalStorage } = require('node:async_hooks');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const delivery = 'DELIVERY';
const returned = 'RETURN';

function fixture(overrides = {}) {
  const bookings = new Map();
  const actors = new AsyncLocalStorage();
  const settlements = [], invitations = [];
  const env = { AUTH_SECRET: 'local-unit-test-secret' };
  const cache = new Map();
  let tail = Promise.resolve();
  function add(id, changes = {}) {
    const record = {
      id, ownerId: 'owner', renterId: 'renter', cancelledAt: null, status: 'CONFIRMED', paymentStatus: 'PAID',
      shippingStatus: 'SHIPPED', carrier: 'Odbiór osobisty', deliveryConfirmationStatus: 'AWAITING_CONFIRMATION',
      returnStatus: 'PENDING', returnCarrier: null, returnConfirmationStatus: 'NOT_REQUESTED',
      deliveryPinAttempts: 0, returnPinAttempts: 0, depositCents: 0, depositStatus: 'NONE',
      deliveryConfirmBy: null, returnConfirmBy: null, incidents: [], ...changes,
    };
    bookings.set(id, record);
    return record;
  }
  const b = add('booking', overrides);
  function serial(fn) {
    const next = tail.then(fn);
    tail = next.catch(() => {});
    return next;
  }
  const tx = {
    $queryRaw: async query => assert.match(query.join(''), /FOR UPDATE/),
    incident: { findFirst: async ({ where }) => bookings.get(where.bookingId)?.incidents.find(i => i.stage === where.stage && i.status !== 'RESOLVED') },
    booking: {
      findUnique: async ({ where }) => structuredClone(bookings.get(where.id) ?? null),
      update: async ({ where, data }) => Object.assign(bookings.get(where.id), data),
      updateMany: async ({ where, data }) => {
        const record = bookings.get(where.id);
        if (!record || record.renterId !== where.renterId || record.paymentStatus !== where.paymentStatus ||
          !where.deliveryConfirmationStatus.in.includes(record.deliveryConfirmationStatus)) return { count: 0 };
        Object.assign(record, data);
        return { count: 1 };
      },
    },
  };
  const prisma = { ...tx, $transaction: fn => serial(() => fn(tx)) };
  const session = { getSession: async () => actors.getStore() ? { user: { id: actors.getStore() } } : null };
  const mocks = {
    '@/app/lib/auth': session,
    'next-auth': { getServerSession: session.getSession },
    '@/auth.config': {},
    '@/app/lib/prisma': { prisma },
    '@/app/lib/rentOnlySettlement': { trySettleRentOnlyBooking: async id => {
      assert.equal(bookings.get(id).deliveryConfirmationStatus, 'CONFIRMED');
      settlements.push(id);
    } },
    '@/app/lib/reviewInvitations': { tryInviteBookingReview: async id => invitations.push(id) },
    'next/cache': { revalidatePath() {} },
    'node:crypto': require('node:crypto'),
  };
  function load(file) {
    if (cache.has(file)) return cache.get(file);
    const exports = {};
    const source = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    vm.runInNewContext(source, { exports, Buffer, Date, process: { env }, require(id) {
      if (id in mocks) return mocks[id];
      assert(id.startsWith('@/'), id);
      return load(id.slice(2) + '.ts');
    } });
    cache.set(file, exports);
    return exports;
  }
  const actions = load('app/bookings/[id]/_actions/personalHandoverActions.ts');
  return { b, add, env, settlements, invitations,
    reveal: (actor, stage = delivery, id = b.id) => actors.run(actor, () => actions.revealPersonalHandoverPin(id, stage)),
    confirm: (actor, pin, stage = delivery, id = b.id) => actors.run(actor, () => actions.confirmPersonalHandoverPin(id, stage, pin)),
    manual: () => actors.run('renter', () => {
      const data = new FormData();
      data.set('bookingId', b.id);
      return load('app/bookings/[id]/_actions/confirmDeliveryAction.ts').confirmDeliveryAction(data);
    }),
  };
}

function readyReturn() {
  return { shippingStatus: 'DELIVERED', deliveryConfirmationStatus: 'CONFIRMED',
    returnStatus: 'SHIPPED', returnConfirmationStatus: 'AWAITING_CONFIRMATION', returnCarrier: 'Odbiór osobisty' };
}

test('PIN-01 renter can reveal the personal delivery PIN', async () => {
  const f = fixture();
  const { pin } = await f.reveal('renter');
  assert.match(pin, /^1\d{7}$/);
  assert.equal((await f.reveal('renter')).pin, pin);
  assert.equal(f.b.deliveryConfirmationStatus, 'AWAITING_CONFIRMATION');
});

test('PIN-02 only the owner can enter the delivery PIN', async () => {
  const f = fixture();
  const { pin } = await f.reveal('renter');
  assert((await f.reveal('owner')).error);
  assert((await f.confirm('renter', pin)).error);
  assert((await f.confirm('owner', pin)).confirmed);
  assert.equal(f.b.deliveryConfirmedBy, 'RENTER');
  assert.equal(f.b.deliveryReceiptActorId, 'owner');
  assert.equal(f.b.deliveryReceiptMethod, 'PIN');
  assert(f.b.deliveryConfirmedAt instanceof Date);
  assert.deepEqual(f.settlements, ['booking']);
});

test('PIN-03 malformed or incorrect codes leave receipt pending and do not settle', async () => {
  const f = fixture();
  assert((await f.confirm('owner', 'x')).error);
  assert.equal(f.b.deliveryPinAttempts, 0);
  assert((await f.confirm('owner', '20000000')).error);
  assert.equal(f.b.deliveryPinAttempts, 1);
  assert.equal(f.b.deliveryConfirmationStatus, 'AWAITING_CONFIRMATION');
  assert.deepEqual(f.settlements, []);
});

test('PIN-04 persistence and the row lock enforce the attempt limit under concurrency', async () => {
  const f = fixture();
  const { pin } = await f.reveal('renter');
  const attempts = await Promise.all(Array.from({ length: 9 }, () => f.confirm('owner', '20000000')));
  assert.equal(f.b.deliveryPinAttempts, 5);
  assert.equal(attempts.filter(result => result.locked).length, 5);
  assert((await f.confirm('owner', pin)).locked);
  assert((await f.reveal('renter')).error);
  assert.deepEqual(f.settlements, []);
});

test('PIN-05 the receiver can confirm manually after lockout and receipt stays single-use', async () => {
  const f = fixture({ deliveryPinAttempts: 5 });
  await f.manual();
  assert.equal(f.b.deliveryReceiptActorId, 'renter');
  assert.equal(f.b.deliveryReceiptMethod, 'MANUAL');
  assert.equal(f.b.deliveryConfirmationStatus, 'CONFIRMED');
  await assert.rejects(f.manual());
  assert((await f.reveal('renter')).error);
  assert.deepEqual(f.settlements, ['booking']);
});

test('PIN-06 the owner reveals the return PIN and the renter confirms it', async () => {
  const f = fixture(readyReturn());
  const { pin } = await f.reveal('owner', returned);
  assert.match(pin, /^2\d{7}$/);
  assert((await f.reveal('renter', returned)).error);
  assert((await f.confirm('owner', pin, returned)).error);
  assert((await f.confirm('renter', pin, returned)).confirmed);
  assert.equal(f.b.returnStatus, 'DELIVERED');
  assert.equal(f.b.returnConfirmedBy, 'OWNER');
  assert.equal(f.b.returnReceiptActorId, 'renter');
  assert.equal(f.b.returnReceiptMethod, 'PIN');
  assert(f.b.returnConfirmedAt instanceof Date);
  assert.deepEqual(f.invitations, ['booking']);
});

test('PIN-07 codes and attempt limits are isolated by booking and stage', async () => {
  const f = fixture();
  const second = f.add('second');
  const { pin } = await f.reveal('renter');
  const otherDelivery = await f.reveal('renter', delivery, second.id);
  assert.match(otherDelivery.pin, /^1\d{7}$/);
  assert.notEqual(otherDelivery.pin, pin);
  Object.assign(second, readyReturn());
  assert.notEqual((await f.reveal('owner', returned, second.id)).pin, pin);
  assert((await f.confirm('renter', pin, returned, second.id)).error);
  assert.equal(second.returnPinAttempts, 1);
  assert.equal(second.deliveryPinAttempts, 0);
  assert.equal(f.b.deliveryPinAttempts, 0);
});

test('PIN-08 concurrent valid submissions cannot confirm or settle twice', async () => {
  const f = fixture();
  const { pin } = await f.reveal('renter');
  const results = await Promise.all([f.confirm('owner', pin), f.confirm('owner', pin)]);
  assert.equal(results.filter(result => result.confirmed).length, 1);
  assert.deepEqual(f.settlements, ['booking']);
  assert((await f.confirm('owner', pin)).error);

  const mixed = fixture();
  const revealed = await mixed.reveal('renter');
  const outcomes = await Promise.allSettled([mixed.manual(), mixed.confirm('owner', revealed.pin)]);
  assert.equal(outcomes[0].status, 'fulfilled');
  assert(outcomes[1].value.error);
  assert.equal(mixed.b.deliveryReceiptMethod, 'MANUAL');
  assert.deepEqual(mixed.settlements, ['booking']);
});

test('PIN-09 only signed-in participants can read or submit a code', async () => {
  const f = fixture();
  for (const actor of [null, 'stranger']) {
    assert((await f.reveal(actor)).error);
    assert((await f.confirm(actor, '12345678')).error);
  }
  assert.equal(f.b.deliveryPinAttempts, 0);
  delete f.env.AUTH_SECRET;
  assert((await f.reveal('renter')).error);
  assert((await f.confirm('owner', '12345678')).error);
});

test('PIN-10 payment, cancellation and the preceding delivery remain prerequisites', async () => {
  for (const state of [{ paymentStatus: 'PENDING' }, { status: 'CANCELLED' }, { cancelledAt: new Date() }]) {
    const f = fixture(state);
    assert((await f.reveal('renter')).error);
    assert((await f.confirm('owner', '12345678')).error);
  }
  const f = fixture({ returnStatus: 'SHIPPED', returnCarrier: 'Odbiór osobisty' });
  assert((await f.reveal('owner', returned)).error);
});

test('PIN-11 an open incident blocks PIN confirmation even after a recipient has revealed it', async () => {
  const f = fixture();
  const { pin } = await f.reveal('renter');
  f.b.incidents = [{ stage: delivery, status: 'OPEN' }];
  assert((await f.confirm('owner', pin)).error);
  assert((await f.reveal('renter')).error);
  assert.equal(f.b.deliveryPinAttempts, 0);
  assert.deepEqual(f.settlements, []);
});

test('PIN-12 InPost bypasses the PIN and preserves manual confirmation', async () => {
  const f = fixture({ carrier: 'InPost', trackingNumber: 'tracking' });
  assert((await f.reveal('renter')).error);
  assert((await f.confirm('owner', '12345678')).error);
  await f.manual();
  assert.equal(f.b.trackingNumber, 'tracking');
  assert.equal(f.b.deliveryReceiptMethod, 'MANUAL');
});

test('PIN-13 silence triggers no transition and confirmation leaves deposit data intact', async () => {
  const f = fixture({ shippedAt: new Date('2020-01-01'), depositCents: 0, depositStatus: 'NONE' });
  const { pin } = await f.reveal('renter');
  assert.equal(f.b.deliveryConfirmationStatus, 'AWAITING_CONFIRMATION');
  assert.equal(f.b.deliveryConfirmBy, null);
  assert.deepEqual(f.settlements, []);
  assert((await f.confirm('owner', pin)).confirmed);
  assert.equal(f.b.depositCents, 0);
  assert.equal(f.b.depositStatus, 'NONE');
  assert.equal(f.b.deliveryConfirmBy, null);
});
