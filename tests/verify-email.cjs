const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const email = "qa@example.test";
const code = "123456";
const jsx = (type, props) => ({ type, props });
const flush = () => new Promise(resolve => setImmediate(resolve));

function load(file, dependencies, globals = {}) {
  const { outputText } = ts.transpileModule(readFileSync(path.join(root, file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const exports = {};
  new Function("exports", "require", "fetch", outputText)(
    exports, name => {
      assert.ok(Object.hasOwn(dependencies, name), "Unexpected module: " + name);
      return dependencies[name];
    }, globals.fetch,
  );
  return exports;
}

function find(node, predicate) {
  if (Array.isArray(node)) return node.map(child => find(child, predicate)).find(Boolean);
  if (!node || typeof node !== "object") return undefined;
  return predicate(node) ? node : find(node.props?.children, predicate);
}
const element = (tree, type) => find(tree, node => node.type === type);

function harness({ linked = true, suppliedCode = code, verified = false, expired = false, translate = false } = {}) {
  const user = {
    id: "local-user", emailVerified: verified ? new Date() : null,
    verificationCode: verified ? null : "mock-hash",
    verificationExpiresAt: new Date(Date.now() + (expired ? -60000 : 60000)),
  };
  const updates = [], responses = [], calls = [], slots = [], effects = [];
  let slot;
  let mounted = false;
  const api = load("app/api/auth/verify-email/route.ts", {
    "next/server": { NextResponse: { json: (body, options) => Response.json(body, options) } },
    "bcryptjs": { compare: async (value, hash) => value === code && hash === "mock-hash" },
    "@/app/lib/prisma": { prisma: { user: {
      findUnique: async ({ where }) => where.email === email ? user : null,
      update: async ({ data }) => { updates.push(data); Object.assign(user, data); },
    } } },
  });
  const params = new URLSearchParams(linked ? { email, code: suppliedCode } : {});
  const client = load("app/verify-email/VerifyEmailClient.tsx", {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "next/link": "Link",
    "next/navigation": { useSearchParams: () => params },
    react: {
      useState(value) {
        const index = slot++;
        if (!(index in slots)) slots[index] = value;
        return [slots[index], next => { slots[index] = next; }];
      },
      useRef(value) {
        const index = slot++;
        return slots[index] ?? (slots[index] = { current: value });
      },
      useEffect(effect) { if (!mounted) effects.push(effect); },
      useCallback: callback => callback,
    },
  }, {
    async fetch(url, options) {
      assert.equal(url, "/api/auth/verify-email");
      calls.push(JSON.parse(options.body));
      const response = await api.POST(new Request("http://localhost" + url, options));
      const data = await response.json();
      responses.push(data);
      return Response.json(translate ? { ...data, error: "Different translation" } : data, { status: response.status });
    },
  }).default;
  function render() {
    slot = 0;
    const tree = client();
    mounted = true;
    return tree;
  }
  async function mount() {
    render();
    for (const effect of effects) effect();
    await flush();
    return render();
  }
  return { mount, render, updates, responses, calls };
}

function assertCompletion(tree, message) {
  assert.equal(element(tree, "form"), undefined);
  assert.equal(element(tree, "input"), undefined);
  assert.equal(find(tree, node => node.props.role === "status").props.children, message);
  const link = element(tree, "Link");
  assert.equal(link.props.href, "/login");
  assert.equal(link.props.children, "Zaloguj się");
}

test("valid email link verifies the account and replaces the form with the Polish login prompt", async () => {
  const screen = harness();
  assertCompletion(await screen.mount(), "E-mail został poprawnie zweryfikowany.");
  assert.equal(screen.updates.length, 1);
  assert.equal(screen.updates[0].verificationCode, null);
});

test("already verified response hides the form based on a stable code, regardless of translated error text", async () => {
  const screen = harness({ verified: true, translate: true });
  assertCompletion(await screen.mount(), "E-mail jest już zweryfikowany.");
  assert.equal(screen.responses[0].code, "EMAIL_ALREADY_VERIFIED");
  assert.equal(screen.updates.length, 0);
});

test("without an email link the form waits for manual input and accepts a valid code", async () => {
  const screen = harness({ linked: false });
  const initial = await screen.mount();
  assert.deepEqual(screen.calls, []);
  assert.equal(element(initial, "form").type, "form");
  find(initial, node => node.type === "input" && node.props.type === "email").props.onChange({ target: { value: email } });
  find(initial, node => node.type === "input" && node.props.type === "text").props.onChange({ target: { value: code } });
  await element(screen.render(), "form").props.onSubmit({ preventDefault() {} });
  assert.deepEqual(screen.calls, [{ email, code }]);
  assertCompletion(screen.render(), "E-mail został poprawnie zweryfikowany.");
});

test("invalid and expired codes show distinct errors and keep the form available", async () => {
  for (const [options, message] of [
    [{ suppliedCode: "111111" }, "Nieprawidłowy kod weryfikacyjny."],
    [{ expired: true }, "Kod weryfikacyjny wygasł."],
  ]) {
    const screen = harness(options);
    const tree = await screen.mount();
    assert.ok(element(tree, "form"));
    assert.equal(find(tree, node => node.props.role === "alert").props.children, message);
    assert.equal(element(tree, "button").props.disabled, false);
    assert.equal(element(tree, "Link"), undefined);
    assert.deepEqual(screen.updates, []);
  }
});
