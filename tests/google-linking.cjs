const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const bcrypt = require("bcryptjs");
const ts = require("typescript");
const handleLogin = require(path.join(__dirname, "../node_modules/next-auth/core/lib/callback-handler.js")).default;

const email = "owner@example.test";
const password = "synthetic-password";
const hash = bcrypt.hashSync(password, 4);

function fixture(initial, beforeUpdate = () => {}) {
  let row = initial && { id: "local", role: "USER", email, ...initial };
  let linked = false;
  const prisma = {
    user: {
      findUnique: async ({ where }) => row?.email === where.email ? { ...row } : null,
      create: async ({ data }) => row = { ...data, id: "new", role: "USER" },
      update: async ({ where, data }) => {
        beforeUpdate(row);
        assert.equal(where.id, row.id);
        return Object.assign(row, data);
      },
      updateMany: async ({ where, data }) => {
        beforeUpdate(row);
        if (!Object.entries(where).every(([key, value]) => row[key] === value)) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    account: {
      findUnique: async () => linked ? { user: { ...row } } : null,
      create: async ({ data }) => {
        assert.equal(data.userId, row.id);
        linked = true;
        return data;
      },
    },
  };
  const source = readFileSync(path.join(__dirname, "../auth.config.ts"), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const exports = {};
  const mocks = { "@/app/lib/prisma": { prisma }, "@prisma/client": { Role: { USER: "USER" } } };
  new Function("exports", "require", "process", js)(exports, name => mocks[name] ?? require(name), { env: {} });
  const config = exports.authConfig;
  const [google, credentials] = config.providers.map(provider => provider.options);
  const login = async (profile = {}) => handleLogin({
    profile: google.profile({ sub: "google-id", email: " OWNER@EXAMPLE.TEST ", email_verified: true, ...profile }),
    account: { provider: "google", type: "oauth", providerAccountId: "google-id" },
    options: { ...config, provider: google },
  });
  return {
    login, link: config.events.linkAccount, row: () => row,
    localLogin: () => credentials.authorize({ email, password }),
  };
}

test("Google cannot activate a pending password or its old email code", async () => {
  const flow = fixture({ passwordHash: hash, emailVerified: null, verificationCode: "pending", verificationExpiresAt: new Date() });
  await assert.rejects(flow.localLogin(), /EMAIL_NOT_VERIFIED/);
  assert.equal((await flow.login()).user.id, "local");
  assert(flow.row().emailVerified instanceof Date);
  assert.equal(flow.row().passwordHash, null);
  assert.equal(flow.row().verificationCode, null);
  assert.equal(flow.row().verificationExpiresAt, null);
  assert.equal(await flow.localLogin(), null);
  assert.equal((await flow.login()).user.id, "local");
});

test("verified credentials survive linking and subsequent Google logins", async () => {
  const verified = new Date(123);
  const flow = fixture({ passwordHash: hash, emailVerified: verified });
  await flow.login();
  await flow.login();
  assert.equal(flow.row().emailVerified, verified);
  assert.equal((await flow.localLogin()).id, "local");
});

test("a concurrent legitimate verification is not overwritten", async () => {
  const verified = new Date(456);
  const flow = fixture({ passwordHash: hash, emailVerified: null }, row => { row.emailVerified = verified; });
  await flow.login();
  assert.equal(flow.row().emailVerified, verified);
  assert.equal((await flow.localLogin()).id, "local");
});

test("linking a different address or another provider does not verify local credentials", async () => {
  const flow = fixture({ passwordHash: hash, emailVerified: null, verificationCode: "pending" });
  for (const [provider, address] of [["google", "other@example.test"], ["google", null], ["other", email]]) {
    await flow.link({ user: flow.row(), account: { provider }, profile: { email: address } });
    assert.equal(flow.row().emailVerified, null);
    assert.equal(flow.row().passwordHash, hash);
    assert.equal(flow.row().verificationCode, "pending");
  }
});

test("Google must confirm a nonblank address and can create a Google-only account", async () => {
  const flow = fixture(null);
  for (const profile of [{ email_verified: false }, { email_verified: undefined }, { email: "  " }]) {
    await assert.rejects(flow.login(profile), /GOOGLE_EMAIL_NOT_VERIFIED/);
    assert.equal(flow.row(), null);
  }
  assert.equal((await flow.login()).user.id, "new");
  assert.equal(flow.row().email, email);
  assert(flow.row().emailVerified instanceof Date);
  assert.equal(await flow.localLogin(), null);
});
