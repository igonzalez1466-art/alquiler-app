const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

function fixture() {
  let guard;
  const session = { user: { id: "qa", role: "ADMIN" } };
  let role = "ADMIN";
  const writes = [];
  const locks = [];
  const record = async () => { writes.push("write"); return []; };
  const tx = {
    $queryRaw: async (parts, id) => {
      assert.deepEqual([id], [session.user.id]);
      assert.match(parts.join("?"), /WHERE id = \? FOR SHARE/);
      locks.push(id);
      return role ? [{ role }] : [];
    },
    user: { updateManyAndReturn: record },
    listing: { update: record, updateMany: record },
    marketplaceReport: { updateMany: record },
  };
  const prisma = {
    user: { findUnique: async ({ where }) => where.id === "qa" && role ? { role } : null },
    $transaction: async fn => fn(tx),
  };
  function load(file) {
    const source = readFileSync(path.resolve(__dirname, "..", file), "utf8");
    const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const mocks = {
      "@prisma/client": { Role: { ADMIN: "ADMIN", USER: "USER" } },
      "next/navigation": { redirect: url => { throw Error("redirect:" + url); } },
      "@/app/lib/auth": { getSession: async () => session },
      "@/app/lib/prisma": { prisma },
      "next/cache": { revalidatePath() {} },
      "@/app/lib/marketplaceModeration": { moderationReason: () => "QA" },
      "@/app/lib/marketplaceSuspensionEmail": { sendMarketplaceSuspensionNotice: async () => assert.fail("unexpected email") },
      "@/app/lib/privateListerDeclaration": {},
      "@/app/lib/marketplaceReports": { reviewOutcomes: { NO_ACTION: "ok" } },
      "../_lib/requireAdmin": guard,
    };
    const exports = {};
    new Function("exports", "require", js)(exports, name => { assert.ok(name in mocks, name); return mocks[name]; });
    return exports;
  }
  guard = load("app/admin/_lib/requireAdmin.ts");
  const listings = load("app/admin/listings/actions.ts");
  const users = load("app/admin/users/actions.ts");
  const reports = load("app/admin/reports/actions.ts");
  const operations = [
    [users.moderateMarketplaceAccount, { userId: "test", operation: "restore" }],
    [listings.moderateListing, { listingId: "test", operation: "block" }],
    [listings.adminToggleListingAvailable, { listingId: "test", next: "false" }],
    [reports.reviewMarketplaceReport, { id: "test", outcome: "NO_ACTION" }],
  ].map(([action, data]) => () => {
    const form = new FormData();
    for (const [k,v] of Object.entries(data)) form.set(k,v);
    return action(form);
  });
  return { guard, operations, writes, locks, session, change: r => { role = r; } };
}

test("an open admin page cannot authorize moderation after role removal", async () => {
  const q = fixture();
  assert.equal(await q.guard.requireAdmin(), q.session);
  for (const run of q.operations) await run();
  assert.equal(q.writes.length, 4);
  for (const role of ["USER", null]) {
    q.change(role);
    await assert.rejects(q.guard.requireAdmin(), /^Error: redirect:\/$/);
    for (const run of q.operations) await assert.rejects(run(), /^Error: redirect:\/$/);
    assert.equal(q.session.user.role, "ADMIN");
    assert.equal(q.writes.length, 4);
  }
  assert.equal(q.locks.length, 12);
});

test("ordinary and missing sessions cannot start an admin write", async () => {
  const q = fixture();
  q.session.user.role = "USER";
  await assert.rejects(q.guard.requireAdmin(), /^Error: redirect:\/$/);
  await assert.rejects(q.operations[0](), /^Error: redirect:\/$/);
  q.session.user = null;
  await assert.rejects(q.operations[1](), /redirect:\/login/);
  assert.deepEqual(q.locks, []);
  assert.deepEqual(q.writes, []);
});
