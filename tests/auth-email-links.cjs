const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const routes = ["app/api/auth/register/route.ts", "app/api/register/route.ts", "app/api/forgot-password/route.ts"];
const email = "test+mail@example.test";
const sources = new Map();

function harness(environment, smtpFails = false) {
  const messages = [];
  const writes = [];
  const logs = [];
  const modules = new Map();
  let recovery = false;
  const console = Object.fromEntries(["log", "info", "warn", "error"].map(level =>
    [level, (...args) => logs.push(args.map(value => value instanceof Error ? value.stack : String(value)))]));
  const mocks = {
    "next/server": { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    "bcryptjs": { hash: async () => "mock-hash" },
    "nodemailer": { createTransport: () => ({
      sendMail: async message => {
        messages.push(message);
        if (smtpFails) throw new Error("SMTP echoed message: " + message.html);
        return { messageId: "mock-id" };
      },
    }) },
    "@/app/lib/prisma": { prisma: {
      user: {
        findUnique: async () => recovery ? { email } : null,
        create: async ({ data }) => { writes.push("create user"); return { id: "mock", ...data }; },
      },
      verificationToken: {
        deleteMany: async () => writes.push("delete token"),
        create: async ({ data }) => writes.push(data.token),
      },
    } },
  };
  const env = {
    NODE_ENV: "production", SMTP_HOST: "smtp.invalid", SMTP_USER: "mock", SMTP_PASS: "mock",
    ...environment,
  };
  function load(file) {
    if (modules.has(file)) return modules.get(file);
    if (!sources.has(file)) sources.set(file, ts.transpileModule(readFileSync(path.join(root, file), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText);
    const exports = {};
    new Function("exports", "require", "process", "console", sources.get(file))(
      exports, name => mocks[name] ?? (name.startsWith("@/") ? load(name.slice(2) + ".ts") : require(name)),
      { env }, console,
    );
    modules.set(file, exports);
    return exports;
  }
  const post = file => {
    recovery = file === routes[2];
    return load(file).POST(new Request("https://untrusted.example.test/", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-host": "untrusted.example.test" },
      body: JSON.stringify({ email, name: "Test", password: "OnlyFake123!" }),
    }));
  };
  return { post, messages, writes, logs };
}

const staging = {
  VERCEL_ENV: "preview",
  NEXTAUTH_URL: "https://stagingmojaszafa.eu/",
  VERCEL_URL: "preview-id.vercel.app",
  NEXT_PUBLIC_BASE_URL: "https://mojaszafa.com",
};
const prod = {
  VERCEL_ENV: "production",
  NEXTAUTH_URL: "https://stagingmojaszafa.eu",
  NEXT_PUBLIC_BASE_URL: "https://untrusted.example.test",
};
const qa = {
  ...staging,
  APP_URL: "https://stagingmojaszafa.eu",
  NEXTAUTH_URL: "https://mojaszafa-qa-payout-git-staging-inigos-projects-7b8237e1.vercel.app",
};

for (const [label, environment, origin] of [
  ["STAGING", staging, "https://stagingmojaszafa.eu"],
  ["PROD", prod, "https://mojaszafa.com"],
  ["QA PAYOUT", qa, qa.NEXTAUTH_URL],
  ["local", { NEXTAUTH_URL: "http://127.0.0.1:3001" }, "http://127.0.0.1:3001"],
]) {
  test(label + " uses its canonical origin for both registration routes and recovery", async () => {
    for (const route of routes) {
      const { post, messages, writes, logs } = harness({ ...environment });
      const recovery = route === routes[2];
      assert.equal((await post(route)).status, recovery ? 200 : 201);
      assert.equal(messages.length, 1);
      const link = new URL(messages[0].html.match(/href="([^"]+)"/)[1]);
      assert.equal(link.origin, origin);
      assert.equal(link.pathname, recovery ? "/reset-password" : "/verify-email");
      assert.ok(!JSON.stringify(logs).includes(link.href));
      assert.ok(!JSON.stringify(logs).includes(email));
      assert.ok(!JSON.stringify(logs).includes(messages[0].subject));
      assert.ok(!JSON.stringify(logs).includes("mock-id"));
      if (recovery) {
        assert.match(writes[1], /^[a-f0-9]{64}$/);
        assert.equal(link.searchParams.get("token"), writes[1]);
        assert.ok(!JSON.stringify(logs).includes(writes[1]));
      } else {
        assert.equal(link.searchParams.get("email"), email);
        assert.match(link.searchParams.get("code"), /^\d{6}$/);
      }
    }
  });
}

test("unknown Preview origins fail before account or token writes and before SMTP", async () => {
  for (const route of routes) {
    const { post, messages, writes } = harness({
      ...staging, NEXTAUTH_URL: "https://stagingmojaszafa.eu.evil.test",
    });
    assert.equal((await post(route)).status, 500);
    assert.deepEqual(writes, []);
    assert.deepEqual(messages, []);
  }
});

test("an SMTP error echoing a recovery message leaks neither the URL nor the token to logs", async () => {
  const { post, messages, writes, logs } = harness({ ...staging }, true);
  assert.equal((await post(routes[2])).status, 500);
  assert.equal(messages.length, 1);
  assert.match(writes[1], /^[a-f0-9]{64}$/);
  const output = JSON.stringify(logs);
  assert.ok(output.includes("[MAIL] send ERROR"));
  assert.ok(!output.includes("/reset-password"));
  assert.ok(!output.includes(writes[1]));
});

test("the public mail probe has no route and cannot call SMTP", () => {
  const { existsSync } = require("node:fs");
  for (const ext of ["ts", "tsx", "js", "jsx"]) {
    assert.equal(existsSync(path.join(root, "app/api/dev/mail-test/route." + ext)), false);
  }
});

test("SMTP failures never expose recipient or subject in application logs", async () => {
  const { post, messages, logs } = harness({ ...staging }, true);
  assert.equal((await post(routes[2])).status, 500);
  const output = JSON.stringify(logs);
  assert.ok(!output.includes(messages[0].to));
  assert.ok(!output.includes(messages[0].subject));
});
