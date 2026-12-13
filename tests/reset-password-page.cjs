const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const ts = require("typescript");

function harness() {
  const tokens = new Map([
    ["active", { expires: new Date(Date.now() + 60_000) }],
    ["expired", { expires: new Date(Date.now() - 60_000) }],
  ]);
  const lookups = [];
  const prisma = {
    verificationToken: {
      async findUnique({ where, select }) {
        assert.deepEqual(select, { expires: true });
        lookups.push(where.token);
        return tokens.get(where.token) ?? null;
      },
    },
  };
  const mocks = {
    "next/link": (props) => React.createElement("a", props),
    "next/navigation": { useRouter: () => ({}) },
    "@/app/lib/prisma": { prisma },
  };
  function load(file) {
    const exports = {};
    const absolute = path.join(__dirname, "..", file);
    const source = ts.transpileModule(readFileSync(absolute, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    new Function("exports", "require", source)(exports, (name) => {
      if (Object.hasOwn(mocks, name)) return mocks[name];
      if (name === "./ResetPasswordClient") return load("app/reset-password/ResetPasswordClient.tsx");
      if (name === "@/app/lib/userMessage") return load("app/lib/userMessage.ts");
      if (name === "react" || name === "react/jsx-runtime") return require(name);
      throw new Error(`Unexpected dependency: ${name}`);
    });
    return exports;
  }
  const page = load("app/reset-password/page.tsx").default;
  return {
    lookups,
    tokens,
    async render(searchParams) {
      return renderToStaticMarkup(await page({ searchParams: Promise.resolve(searchParams) }));
    },
  };
}

function checkNotice(html, message) {
  assert.match(html, message);
  assert.match(html, /role="alert"/);
  assert.match(html, /href="\/forgot-password"/);
  assert.match(html, /Poproś o nowy link/);
  assert.doesNotMatch(html, /<form|type="password"/);
}

test("valid recovery link renders the password fields without consuming the token", async () => {
  const { render, lookups, tokens } = harness();
  const html = await render({ token: "active" });
  assert.match(html, /<form/);
  assert.equal((html.match(/type="password"/g) ?? []).length, 2);
  assert.doesNotMatch(html, /role="alert"/);
  assert.deepEqual(lookups, ["active"]);
  assert.ok(tokens.has("active"));
});

test("reopening a consumed recovery link shows the Polish notice without a form", async () => {
  const { render, tokens } = harness();
  assert.match(await render({ token: "active" }), /<form/);
  tokens.delete("active");
  checkNotice(await render({ token: "active" }), /został już użyty lub jest nieprawidłowy/);
});

test("expired recovery link shows the Polish expiry notice without deleting the token", async () => {
  const { render, tokens } = harness();
  const html = await render({ token: "expired" });
  checkNotice(html, /Link do resetowania hasła wygasł/);
  assert.ok(tokens.has("expired"));
});

test("missing and repeated token parameters show the notice without querying Neon", async () => {
  const { render, lookups } = harness();
  for (const token of [undefined, "", ["active", "expired"]]) {
    checkNotice(await render({ token }), /został już użyty lub jest nieprawidłowy/);
  }
  assert.deepEqual(lookups, []);
});
