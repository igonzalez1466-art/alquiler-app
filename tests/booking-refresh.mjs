import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const jsx = (type, props) => ({ type, props });
function load(path, modules = {}, globals = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, root), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, URLSearchParams, process: { env: {} }, ...globals,
    require(id) {
      if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx };
      assert.ok(Object.hasOwn(modules, id), 'Unmocked module: ' + id);
      return modules[id];
    },
  });
  return exports;
}
function find(node, type) {
  if (Array.isArray(node)) return node.map(child => find(child, type)).find(Boolean);
  if (!node || typeof node !== 'object') return undefined;
  return node.type === type ? node : find(node.props?.children, type);
}

test('PAY-10 returns only the submitted booking to the list after confirmation', async () => {
  const display = load('app/lib/bookingDisplayStatus.ts');
  const destinations = [];
  let stripeResult = { paymentIntent: { status: 'processing' } };
  const PayForm = load('app/bookings/[id]/pay/PayForm.tsx', {
    react: { useState: value => [value, () => {}] },
    '@stripe/stripe-js': { loadStripe: () => null },
    '@stripe/react-stripe-js': {
      Elements: 'Elements', PaymentElement: 'PaymentElement', useElements: () => ({}),
      useStripe: () => ({ confirmPayment: async () => stripeResult }),
    },
    '@/app/lib/bookingDisplayStatus': display,
    '@/app/lib/userMessage': { userMessage: (_, fallback) => fallback },
  }, { window: { location: { assign: value => destinations.push(value) } } }).default;
  const { type: Inner, props } = PayForm({ bookingId: 'test-booking', clientSecret: 'mock', hasDeposit: false }).props.children;
  const submit = find(Inner(props), 'button').props.onClick;
  await submit();
  assert.deepEqual(destinations, ['/bookings?section=renter&payment=test-booking']);
  stripeResult = { error: { message: 'Declined' } };
  await submit();
  assert.equal(destinations.length, 1);
});

test('PAY-10 refreshes while pending and cancels polling after confirmation or timeout', () => {
  const callbacks = new Map(), cleared = [], refreshes = [];
  let cleanup, timedOut = false;
  const Pending = load('app/bookings/_components/PaymentConfirmationPending.tsx', {
    react: {
      useState: () => [timedOut, value => { timedOut = value; }],
      useEffect: run => { cleanup = run(); },
    },
    'next/navigation': { useRouter: () => ({ refresh: () => refreshes.push(true) }) },
  }, { window: {
    setInterval: (callback, delay) => { assert.equal(delay, 4000); callbacks.set('interval', callback); return 'interval'; },
    setTimeout: (callback, delay) => { assert.equal(delay, 60000); callbacks.set('timeout', callback); return 'timeout'; },
    clearInterval: id => cleared.push(id),
    clearTimeout: id => cleared.push(id),
  } }).default;
  assert.match(find(Pending(), 'span').props.children, /Trwa potwierdzanie/);
  callbacks.get('interval')();
  assert.equal(refreshes.length, 1);
  cleanup();
  assert.deepEqual(cleared, ['interval', 'timeout']);
  callbacks.get('timeout')();
  const fallback = Pending();
  assert.match(find(fallback, 'span').props.children, /dłużej niż zwykle/);
  find(fallback, 'button').props.onClick();
  assert.equal(refreshes.length, 2);
});

test('LOG-11 refreshes the committed return once and leaves failed saves on the form', async () => {
  const events = [];
  let accept, reject;
  let action = new Promise((resolve, failure) => { accept = resolve; reject = failure; });
  const Form = load('app/bookings/[id]/_components/ReturnForm.tsx', {
    react: { useState: value => [value, () => {}], useRef: value => ({ current: value }) },
    './ShippingMethodFields': { default: 'ShippingMethodFields' },
    '../_actions/updateReturnAction': { updateReturnAction: () => { events.push('save'); return action; } },
    '@/app/lib/bookingActionFeedback': { announceBookingAction: () => events.push('feedback') },
    '@/app/lib/userMessage': { userMessage: (_, fallback) => fallback },
  }, { FormData, window: {
    history: { state: {}, replaceState: (_state, _title, hash) => events.push(hash) },
    location: { reload: () => events.push('reload') },
  } }).default;
  const props = { bookingId: 'booking', locked: false, initial: { returnStatus: 'PENDING', returnCarrier: null, returnTrackingNumber: null } };
  const event = { preventDefault() {} };
  const submit = Form(props).props.onSubmit;
  submit(event);
  submit(event);
  assert.deepEqual(events, ['save']);
  accept();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['save', 'feedback', '#return-section', 'reload']);

  events.length = 0;
  action = new Promise((resolve, failure) => { reject = failure; });
  Form(props).props.onSubmit(event);
  reject(new Error('Save failed'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['save']);
});
