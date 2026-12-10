const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function fixture(initialValue = null) {
  let stored = initialValue;
  const steps = [];
  const cookies = [];
  const window = {
    dispatchEvent(event) { steps.push([`event:${event.type}`, this["ga-disable-G-TEST"]]); },
  };
  const document = {
    get cookie() { return "_ga=a; _ga_TEST=b; session=s; preference=p"; },
    set cookie(value) { cookies.push(value); },
  };
  const exports = {};
  const source = readFileSync(resolve(__dirname, "../app/lib/cookieConsent.ts"), "utf8");
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    exports, window, document, Event, location: { hostname: "preview.example.test" },
    localStorage: {
      getItem() { return stored; },
      setItem(key, value) { steps.push([key, window["ga-disable-G-TEST"]]); stored = value; },
    },
    process: { env: { NEXT_PUBLIC_GA_MEASUREMENT_ID: "G-TEST" } },
  });
  return { ...exports, window, steps, cookies };
}

test("missing and damaged consent are treated as unset", () => {
  for (const saved of [null, "{", '{"status":"unknown","analytics":true}']) {
    assert.equal(fixture(saved).readCookieConsent(), null);
  }
});

test("withdrawing disables gtag before saving or notifying and expires only its cookies", () => {
  const f = fixture('{"status":"custom","analytics":true,"marketing":false}');
  assert.equal(f.readCookieConsent().analytics, true);
  f.saveCookieConsent({ status: "custom", analytics: false, marketing: false });
  assert.deepEqual(f.steps, [["cookie-consent-v2", true], ["event:cookie-consent-changed", true]]);
  assert.equal(f.readCookieConsent().analytics, false);
  for (const name of ["_ga", "_ga_TEST"]) {
    assert.ok(f.cookies.includes(`${name}=; Max-Age=0; Path=/`));
    assert.ok(f.cookies.includes(`${name}=; Max-Age=0; Path=/; Domain=example.test`));
  }
  assert.ok(f.cookies.every(cookie => /^_ga(?:_TEST)?=/.test(cookie)));
});

test("accepting only analytics enables collection and preserves the marketing choice", () => {
  const f = fixture();
  f.saveCookieConsent({ status: "custom", analytics: true, marketing: false });
  assert.equal(f.window["ga-disable-G-TEST"], false);
  assert.equal(f.readCookieConsent().marketing, false);
  assert.equal(f.cookies.length, 0);
});
