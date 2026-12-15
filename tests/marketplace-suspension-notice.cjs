const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function setup({ isAdmin = true, role = "USER" } = {}) {
  const account = { role, email: "qa@example.test", marketplaceSuspendedAt: null };
  const notices = [];
  const user = { updateManyAndReturn: async ({ where, data }) => {
    if (account.role !== where.role || Boolean(account.marketplaceSuspendedAt) !== Boolean(where.marketplaceSuspendedAt)) return [];
    Object.assign(account, data);
    return [{ email: account.email }];
  } };
  function load(file) {
    const source = fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
    const exports = {};
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
      exports, URL, Date, require(id) {
        if (id === "next/cache") return { revalidatePath() {} };
        if (id === "../_lib/requireAdmin") return { requireAdmin: async () => {
          if (!isAdmin) throw new Error("Admin required");
          return { user: { id: "admin" } };
        } };
        if (id === "@/app/lib/prisma") return { prisma: { user } };
        if (id === "@/app/lib/marketplaceModeration") return { moderationReason: form => form.get("reason") };
        if (id === "@/app/lib/marketplaceSuspensionEmail") return load("app/lib/marketplaceSuspensionEmail.ts");
        if (id === "@/app/lib/authEmailLinks") return { authEmailOrigin: () => "https://stagingmojaszafa.eu" };
        if (id === "@/app/lib/mailer") return { sendMail: async notice => notices.push(notice) };
        throw new Error("Unexpected dependency " + id);
      },
    });
    return exports;
  }
  return { account, notices, moderate: load("app/admin/users/actions.ts").moderateMarketplaceAccount };
}
function form(operation, userReason = "Wiadomość <QA>") {
  const data = new FormData();
  data.set("userId", "qa");
  data.set("operation", operation);
  data.set("reason", "Internal reporter note");
  data.set("userReason", userReason);
  return data;
}

test("suspension sends one Polish email and preserves the distinction between reasons", async () => {
  const { account, notices, moderate } = setup();
  await Promise.all([moderate(form("suspend")), moderate(form("suspend"))]);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].to, "qa@example.test");
  assert.match(notices[0].text, /Powód decyzji: Wiadomość <QA>/);
  assert.match(notices[0].html, /Wiadomość &lt;QA&gt;/);
  assert.match(notices[0].text, /trwających rezerwacji/);
  assert.match(notices[0].html, /https:\/\/stagingmojaszafa\.eu\/contact/);
  assert.doesNotMatch(JSON.stringify(notices), /Internal reporter note/);
  assert.equal(account.marketplaceSuspensionUserReason, "Wiadomość <QA>");
  await moderate(form("restore"));
  assert.equal(account.marketplaceSuspensionUserReason, null);
  assert.equal(account.marketplaceSuspendedAt, null);
  assert.equal(notices.length, 1);
});

test("rejects a missing user explanation and restricts suspension to administrators targeting ordinary users", async () => {
  const normal = setup();
  await assert.rejects(normal.moderate(form("suspend", " ")), /Powód|powód/);
  assert.equal(normal.account.marketplaceSuspendedAt, null);
  const nonAdmin = setup({ isAdmin: false });
  await assert.rejects(nonAdmin.moderate(form("suspend")), /Admin required/);
  const adminTarget = setup({ role: "ADMIN" });
  await adminTarget.moderate(form("suspend"));
  assert.equal(adminTarget.account.marketplaceSuspendedAt, null);
  assert.equal(adminTarget.notices.length, 0);
});