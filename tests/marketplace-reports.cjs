const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function setup() {
  const root = path.resolve(__dirname, "..");
  const rows = [];
  const mail = [];
  let mailFails = false;
  let session = { user: { id: "reporter" } };
  let transaction = Promise.resolve();
  const marketplaceReport = {
    findFirst: async ({ where }) => rows.find(row =>
      row.reporterId === where.reporterId && row.targetId === where.targetId &&
      row.targetType === where.targetType && row.reviewedAt === null),
    count: async ({ where }) => rows.filter(row => row.reporterId === where.reporterId && row.createdAt >= where.createdAt.gte).length,
    create: async ({ data }) => {
      const row = { ...data, id: "report-" + (rows.length + 1), createdAt: new Date(), reviewedAt: null };
      rows.push(row);
      return row;
    },
    update: async ({ where, data }) => Object.assign(rows.find(row => row.id === where.id), data),
    updateMany: async ({ where, data }) => {
      const row = rows.find(row => row.id === where.id && row.reviewedAt === null);
      if (row) Object.assign(row, data);
      return { count: Number(!!row) };
    },
  };
  const tx = {
    $queryRaw: async () => session ? [{ id: session.user.id }] : [],
    user: { findUnique: async ({ where }) => where.id === "missing" ? null : { id: where.id } },
    listing: { findUnique: async ({ where }) => {
      assert.equal(where.isDraft, false);
      if (where.id === "draft") return null;
      return { id: where.id, userId: where.id === "own" ? "reporter" : "owner" };
    } },
    marketplaceReport,
  };
  const prisma = {
    marketplaceReport,
    $transaction(fn) {
      const result = transaction.then(() => fn(tx));
      transaction = result.catch(() => {});
      return result;
    },
  };
  function load(file) {
    const { outputText } = ts.transpileModule(fs.readFileSync(path.join(root, file), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const exports = {};
    vm.runInNewContext(outputText, { exports, URL, console: { error() {} }, require(id) {
      if (id === "@/app/lib/prisma") return { prisma };
      if (id === "@/app/lib/auth") return { getSession: async () => session };
      if (id === "@/app/lib/marketplaceReports") return load("app/lib/marketplaceReports.ts");
      if (id === "@/app/lib/marketplaceReportEmail") return load("app/lib/marketplaceReportEmail.ts");
      if (id === "@/app/lib/authEmailLinks") return { authEmailOrigin: () => "https://stagingmojaszafa.eu" };
      if (id === "@/app/lib/mailer") return { sendMail: async (message) => {
        if (mailFails) throw Error("SMTP unavailable");
        mail.push(message);
      } };
      if (id === "next/cache") return { revalidatePath() {} };
      if (id === "../_lib/requireAdmin") return { withAdminWrite: async fn => {
        if (session?.user?.role !== "ADMIN") throw Error("ADMIN required");
        return fn(prisma, session.user.id);
      } };
      throw Error("Unexpected dependency: " + id);
    } });
    return exports;
  }
  return {
    rows, mail,
    setMailFailure: () => { mailFails = true; },
    setSession: value => { session = value; },
    submit: load("app/report/actions.ts").submitMarketplaceReport,
    review: load("app/admin/reports/actions.ts").reviewMarketplaceReport,
  };
}
function form(values) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}
const userReport = { type: "USER", id: "owner", reason: "ABUSE", description: "  Obraźliwe wypowiedzi.  " };
const listingReport = { type: "LISTING", id: "listing", reason: "IMAGES", description: "Nieodpowiednie zdjęcie." };

test("creates reports for profiles and listings without moderating either target", async () => {
  const { submit, rows } = setup();
  assert.ok((await submit({}, form(userReport))).reference);
  assert.ok((await submit({}, form(listingReport))).reference);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].description, userReport.description.trim());
  assert.equal(rows[0].reporterId, "reporter");
  assert.equal(rows[1].targetType, "LISTING");
});

test("rejects anonymous, self, draft, invalid reason and invalid description submissions", async () => {
  const { submit, rows, setSession } = setup();
  setSession(null);
  assert.ok((await submit({}, form(userReport))).error);
  setSession({ user: { id: "reporter" } });
  for (const report of [
    { ...userReport, id: "reporter" }, { ...listingReport, id: "own" }, { ...listingReport, id: "draft" },
    { ...userReport, id: "missing" }, { ...listingReport, reason: "ABUSE" },
    { ...userReport, reason: "constructor" }, { ...userReport, description: " " },
    { ...userReport, description: "a".repeat(1501) },
  ]) assert.ok((await submit({}, form(report))).error);
  assert.equal(rows.length, 0);
});

test("concurrent duplicate submissions return one reference and the daily limit applies", async () => {
  const { submit, rows } = setup();
  const results = await Promise.all([submit({}, form(userReport)), submit({}, form(userReport))]);
  assert.equal(results[0].reference, results[1].reference);
  assert.equal(results[1].duplicate, true);
  assert.equal(rows.length, 1);
  for (let i = 0; i < 9; i++) assert.ok((await submit({}, form({ ...userReport, id: "target-" + i }))).reference);
  assert.ok((await submit({}, form({ ...userReport, id: "limit" }))).error);
  assert.equal(rows.length, 10);
});

test("only admins review and repeat reviews preserve the original outcome", async () => {
  const { submit, review, rows, setSession } = setup();
  const { reference } = await submit({}, form(userReport));
  const decision = form({ id: reference, outcome: "NO_ACTION" });
  await assert.rejects(review(decision), /ADMIN required/);
  setSession({ user: { id: "admin", role: "ADMIN" } });
  await review(decision);
  await review(form({ id: reference, outcome: "MODERATED" }));
  assert.equal(rows[0].reviewerId, "admin");
  assert.equal(rows[0].outcome, "NO_ACTION");
  assert.ok(rows[0].reviewedAt);
});
test("booking number is optional and is only saved on user reports", async () => {
  const { submit, rows } = setup();
  assert.ok((await submit({}, form({ ...userReport, bookingNumber: " 10142 " }))).reference);
  assert.ok((await submit({}, form({ ...userReport, id: "another-user", bookingNumber: "" }))).reference);
  assert.ok((await submit({}, form({ ...listingReport, bookingNumber: "10142" }))).reference);
  for (const bookingNumber of ["abc", "-1", "0", "2147483648", "1.5"]) {
    assert.ok((await submit({}, form({ ...userReport, id: "invalid", bookingNumber }))).error);
  }
  assert.deepEqual(rows.map(row => row.bookingNumber), [10142, null, null]);
});

test("emails new reports once with Polish subject, summary, reporter and private link", async () => {
  const { submit, mail, rows, setSession } = setup();
  setSession({ user: { id: "reporter", name: "<QA>" } });
  const result = await submit({}, form({ ...userReport, bookingNumber: "10142" }));
  await submit({}, form(userReport));
  await submit({}, form(listingReport));
  assert.equal(mail.length, 2);
  assert.equal(mail[0].to, "kontakt@mojaszafa.com");
  assert.equal(mail[0].subject, "Zgłoszenie użytkownika — ID: owner");
  assert.equal(mail[1].subject, "Zgłoszenie ogłoszenia — ID: listing");
  assert.match(mail[0].text, /Zgłaszający: <QA> \(ID: reporter\)/);
  assert.match(mail[0].text, /Data zgłoszenia:.*czas warszawski/);
  assert.match(mail[0].text, /Opis zgłoszenia: Obraźliwe wypowiedzi/);
  assert.match(mail[0].text, /#10142/);
  assert.match(mail[0].html, /&lt;QA&gt;/);
  assert.ok(mail[0].html.includes("https://stagingmojaszafa.eu/admin/reports?report=" + result.reference));
  assert.ok(rows.every(row => row.noticeSentAt));
});

test("SMTP failure preserves the report without claiming successful delivery", async () => {
  const { submit, mail, rows, setMailFailure } = setup();
  setMailFailure();
  assert.ok((await submit({}, form(userReport))).reference);
  assert.equal(rows.length, 1);
  assert.equal(mail.length, 0);
  assert.equal(rows[0].noticeSentAt, undefined);
});
