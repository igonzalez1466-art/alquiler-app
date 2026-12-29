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
    $transaction: async (cb, options) => {
      assert.equal(options.isolationLevel, "Serializable");
      return cb(prisma);
    },
    user: {
      findUnique: async ({ where }) => row && (row.email === where.email || row.id === where.id) ? { ...row, accounts: row.accounts ?? (linked ? [{ id: "one" }] : []) } : null,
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
  const mocks = { "@/app/lib/prisma": { prisma }, "@prisma/client": { Role: { USER: "USER", ADMIN: "ADMIN" } } };
  new Function("exports", "require", "process", js)(exports, name => mocks[name] ?? require(name), { env: {} });
  const config = exports.requestAuthConfig();
  const [google, credentials] = config.providers.map(provider => provider.options);
  const account = { provider: "google", type: "oauth", providerAccountId: "google-id" };
  const login = async (profile = {}, active = false) => {
    const raw = { sub: "google-id", email: " OWNER@EXAMPLE.TEST ", email_verified: true, ...profile };
    const mapped = google.profile(raw);
    const cfg = exports.requestAuthConfig();
    const user = await cfg.adapter.getUserByAccount(account) ?? mapped;
    if (!await cfg.callbacks.signIn({ account, user, profile: raw })) throw Error("denied");
    return handleLogin({
      profile: mapped, account, sessionToken: active ? "mock" : null,
      options: { ...cfg, provider: google, jwt: { decode: async () => ({ sub: row.id }) } },
    });
  };
  return {
    login, link: config.events.linkAccount, row: () => row, linked: () => linked,
    jwt: config.callbacks.jwt, request: exports.requestAuthConfig, account,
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

test("an open admin session cannot absorb a different Google identity", async () => {
  const flow = fixture({ role: "ADMIN", passwordHash: hash, emailVerified: new Date() });
  await assert.rejects(flow.login({ email: "other@example.test" }, true), /OWNER_MISMATCH/);
  assert.equal(flow.linked(), false);
  assert.equal(flow.row().passwordHash, hash);
  assert.equal((await flow.login({}, true)).user.role, "ADMIN");
  await assert.rejects(flow.login({ email: "other@example.test" }), /denied/);
});

test("linking fails closed without request-specific proof or with a different subject", async () => {
  const flow = fixture({ emailVerified: new Date() });
  const a = flow.request(), b = flow.request();
  const data = { ...flow.account, userId: "local" };
  const input = { account: flow.account, user: flow.row(), profile: { email, sub: "google-id", email_verified: true } };
  assert.equal(await a.callbacks.signIn(input), true);
  await assert.rejects(b.adapter.linkAccount(data), /IDENTITY_MISMATCH/);
  await assert.rejects(a.adapter.linkAccount({ ...data, providerAccountId: "different" }), /IDENTITY_MISMATCH/);
  assert.equal(flow.linked(), false);
  assert.equal(await b.callbacks.signIn({ ...input, profile: { ...input.profile, email_verified: false } }), false);
  await assert.rejects(flow.jwt({ token: {}, user: flow.row(), account: flow.account, profile: { ...input.profile, email: "other@example.test" } }), /IDENTITY_MISMATCH/);
});

test("admin tokens require fresh authentication, including refresh and roleless legacy tokens", async () => {
  const flow = fixture({ role: "ADMIN", passwordHash: hash, emailVerified: new Date() });
  const token = { sub: "local", email, role: "ADMIN" };
  await assert.rejects(flow.jwt({ token: { ...token }, trigger: "update", session: { adminGeneration: 1 } }), /REVOKED/);
  await assert.rejects(flow.jwt({ token: { sub: "local", email } }), /REVOKED/);
  const fresh = await flow.jwt({ token: { ...token }, user: await flow.localLogin(), account: { provider: "credentials" } });
  assert.equal((await flow.jwt({ token: fresh })).role, "ADMIN");
  flow.row().role = "USER";
  await assert.rejects(flow.jwt({ token: fresh }), /OWNER_MISMATCH/);
  assert.equal((await flow.jwt({ token: { sub: "other", role: "USER" } })).role, "USER");
});

test("Fernando links to his own verified USER and retains his credentials", async () => {
  const flow = fixture({ passwordHash: hash, emailVerified: new Date() });
  const { user } = await flow.login();
  const token = await flow.jwt({ token: { email }, user, account: flow.account, profile: { email, sub: "google-id", email_verified: true } });
  assert.equal(token.role, "USER");
  assert.equal(token.sub, "local");
  assert.equal((await flow.localLogin()).id, token.sub);
});

test("admin access stays closed during cleanup, then only the verified owner can sign in", async () => {
  const flow = fixture({ role: "ADMIN", passwordHash: hash, emailVerified: new Date(), accounts: [{ id: "original" }, { id: "foreign" }] });
  const jwt = () => flow.jwt({ token: { email }, user: flow.row(), account: flow.account,
    profile: { email, sub: "google-id", email_verified: true } });
  await assert.rejects(jwt(), /REVOKED/);
  await assert.rejects(flow.login(), /OWNER_MISMATCH/);
  flow.row().accounts = [{ id: "original" }];
  assert.equal((await jwt()).role, "ADMIN");
  assert.equal((await flow.localLogin()).role, "ADMIN");
  await assert.rejects(flow.jwt({ token: { sub: "local", email, role: "ADMIN" } }), /REVOKED/);
});
