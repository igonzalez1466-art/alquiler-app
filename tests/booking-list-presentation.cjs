const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const assert = require('node:assert/strict');

function load(file) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, Date, Intl, encodeURIComponent, URLSearchParams, process: { env: {} }, require: id => {
    if (id === '@prisma/client') return { Prisma: { DbNull: Symbol.for('Prisma.DbNull') } };
    if (id === '@/app/lib/prisma') return { prisma: new Proxy({}, { get() { throw Error('Unexpected database access'); } }) };
    if (id.startsWith('@/')) return load(id.slice(2) + '.ts');
    if (id.startsWith('./')) return load(path.join(path.dirname(file), id + '.ts'));
    throw Error(id);
  } });
  return exports;
}
const { bookingListPresentation } = load('app/lib/bookingListPresentation.ts');
const now = new Date('2026-12-22T12:00:00Z');
const due = new Date(+now + 3600000);
const b = {
  id: 'b', bookingNumber: 1, ownerId: 'owner', renterId: 'renter', status: 'AWAITING_PAYMENT', paymentStatus: 'PENDING',
  paymentDueAt: due, createdAt: new Date(+now - 3600000), startDate: new Date('2026-12-28T00:00:00Z'),
  endDate: new Date('2026-12-31T00:00:00Z'), cancelledAt: null, shippingStatus: 'PENDING',
  deliveryConfirmationStatus: 'NOT_REQUESTED', returnStatus: 'PENDING', returnConfirmationStatus: 'NOT_REQUESTED',
  returnConfirmedAt: null, depositStatus: 'NONE', depositCents: 0, depositClaim: null, settlementDecision: null,
  settlementCompletedAt: null, deliveryIssue: null, returnIssue: null, settlementLegacyReview: false, depositDecisionAt: null,
  listing: { title: 'Test' }, incidents: [], rentAmountCents: 18000, amountCents: 19000, pricePerDayCents: 4500,
  agreedDeliveryMethod: 'PERSONAL', szukamOfferId: null, carrier: null,
};
const view = (booking, role = 'renter', review = false, paymentId) => bookingListPresentation(booking, role, now, review, paymentId);
let result = view(b);
assert.equal(result.group, 'action');
assert.equal(result.tasks[0].id, 'b:pay');
assert.equal(result.amountCents, 18000);
assert.equal(result.method, 'Odbiór osobisty');
assert.equal(view(b, 'owner').group, 'active');
assert.equal(view(b, 'renter', false, 'b').tasks.length, 0);
assert.equal(view(b, 'renter', false, 'b').payment, 'pending');
assert.equal(view({ ...b, paymentDueAt: now }).tasks.length, 0);
assert.equal(view({ ...b, paymentDueAt: now }).paymentExpired, true);
assert.equal(view({ ...b, paymentDueAt: now }, 'renter', false, 'b').paymentExpired, false);
assert.equal(view({ ...b, status: 'PENDING' }, 'owner').tasks[0].id, 'b:approve');
assert.equal(view({ ...b, status: 'PENDING' }).group, 'active');
const paid = { ...b, status: 'CONFIRMED', paymentStatus: 'PAID', shippingStatus: 'DELIVERED', deliveryConfirmationStatus: 'CONFIRMED' };
const incident = { stage: 'DELIVERY', status: 'AWAITING_RENTER', reason: 'NOT_AS_DESCRIBED', acceptedAt: null,
  responseDueAt: new Date(+now - 1000), reviewStartedAt: new Date(+now - 86400000), reviewDueAt: due,
  administrativeDecision: null, refundCents: null };
result = view({ ...paid, incidents: [incident] });
assert.equal(result.group, 'action');
assert.equal(result.overdueIncident, true);
assert.equal(result.actionPriority, -1);
assert.equal(result.responseDeadline, incident.responseDueAt);
assert.equal(result.reviewDeadline, due);
assert.equal(result.tasks[0].href, '/account/incidents/b');
assert.equal(view({ ...paid, incidents: [incident] }, 'owner').group, 'active');
assert.equal(view({ ...paid, deliveryConfirmationStatus: 'DISPUTED' }).hasIncident, true);
const complete = { ...paid, returnConfirmationStatus: 'CONFIRMED', settlementCompletedAt: now };
assert.equal(view(complete).group, 'history');
assert.equal(view(complete, 'renter', true).group, 'action');
assert.equal(view(complete, 'renter', true).actionPriority, 3);
assert.equal(view({ ...b, status: 'CANCELLED', paymentStatus: 'CANCELLED' }).group, 'history');
const cancelled = { ...paid, status: 'CANCELLED', paymentStatus: 'REFUNDED', settlementCompletedAt: now,
  incidents: [{ ...incident, status: 'RESOLVED', acceptedAt: now, refundCents: 18000 }] };
assert.equal(view(cancelled).cancelledReturn, true);
assert.equal(view(cancelled).group, 'active', 'A cancelled booking needing physical return remains active');
assert.equal(view({ ...cancelled, returnConfirmationStatus: 'CONFIRMED' }).group, 'history');
assert.equal(view({ ...b, agreedDeliveryMethod: null, carrier: null }).method, null);
assert.equal(view({ ...b, agreedDeliveryMethod: 'INPOST', szukamOfferId: 'offer' }).method, 'Odbiór osobisty');
assert.equal(view({ ...b, rentAmountCents: null }).amountCents, 19000);
assert.equal(view({ ...b, rentAmountCents: null, amountCents: null }).amountCents, null);
console.log('PASS booking list: role-specific action, pending payment, expired deadline, incident review, history, cancelled return and snapshot amount.');
