/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS runner invoked directly by Node. Keep synchronous manifest loading and Prisma resolution relative to the rehearsal checkout. */
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const manifest = require("./manifest.json");

const root = path.resolve(__dirname, "../..");
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const normalized = bytes => bytes.toString("utf8").replace(/\r\n/g, "\n");
const fromRepo = filepath => fs.readFileSync(path.join(root, filepath));

function exactBytes(entry, bytes) {
  const lf = normalized(bytes);
  assert.equal(sha256(lf), entry.lfSha256, entry.source);
  const mixedLines = new Set(entry.crlfLines);
  const exact = Buffer.from(lf.split("\n").map((line, index, lines) => {
    if (index === lines.length - 1) return line;
    return line + (entry.eol === "crlf" || mixedLines.has(index + 1) ? "\r\n" : "\n");
  }).join(""));
  assert.equal(sha256(exact), entry.sha256, entry.name);
  return exact;
}

function verifyPackage() {
  assert.deepEqual(manifest.batches.map(batch => batch.length), [8, 52]);
  assert.deepEqual(manifest.batches[1].slice(-12).map(entry => entry.name),
    ["20261208140000_private_lister_declaration", "20261208160000_marketplace_moderation",
      "20261210190000_listing_terms_acceptance", "20261214222000_marketplace_reports",
      "20261215100000_marketplace_suspension_notice", "20261217120000_szukam_local_rentals",
      "20261218190000_booking_delivery_agreement", "20261220190000_listing_categories",
      "20261221220000_szukam_categories", "20261222140000_szukam_request_attributes",
      "20261222170000_separate_fashion_sport", "20261224100000_nationwide_local_rentals"]);
  const entries = [...manifest.baseline, ...manifest.batches.flat()];
  const names = entries.map(entry => entry.name);
  assert.deepEqual(names, [...new Set(names)].sort());
  for (const asset of manifest.prismaFiles) {
    assert.equal(sha256(normalized(fromRepo(asset.source))), asset.sha256, asset.source);
  }
  return new Map(entries.map(entry => {
    const source = fromRepo(entry.source);
    if (entry.source.startsWith("ops/neon-cutover/overrides/")) {
      assert.equal(sha256(source), entry.sha256, entry.source);
    }
    const exact = exactBytes(entry, source);
    assert.deepEqual(exactBytes(entry, Buffer.from(normalized(source))), exact);
    assert.deepEqual(exactBytes(entry, Buffer.from(normalized(source).replace(/\n/g, "\r\n"))), exact);
    return [entry.name, exact];
  }));
}

function stage(dir, entries, files) {
  const migrations = path.join(dir, "migrations");
  fs.mkdirSync(migrations, { recursive: true });
  fs.writeFileSync(path.join(dir, "schema.prisma"), normalized(fromRepo("prisma/schema.prisma")));
  fs.writeFileSync(path.join(migrations, "migration_lock.toml"), normalized(fromRepo("prisma/migrations/migration_lock.toml")));
  for (const entry of entries) {
    const target = path.join(migrations, entry.name);
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, "migration.sql"), files.get(entry.name));
  }
  return path.join(dir, "schema.prisma");
}

function localPort() {
  return new Promise((resolve, reject) => {
    const socket = net.createServer().once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const { port } = socket.address();
      socket.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function rehearse(files, pgBin) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "neon-cutover-rehearsal-"));
  const port = await localPort();
  const pgData = path.join(temp, "pgdata");
  const pgLog = path.join(temp, "postgres.log");
  const database = "neon_cutover_synthetic";
  const url = "postgresql://rehearsal@127.0.0.1:" + port + "/" + database;
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => /^(PATH|SystemRoot|WINDIR|TEMP|TMP|LOCALAPPDATA|USERPROFILE|APPDATA)$/i.test(name)));
  Object.assign(env, { DATABASE_URL: url, DIRECT_URL: url, CHECKPOINT_DISABLE: "1", NO_COLOR: "1", PGCLIENTENCODING: "UTF8" });
  const prismaCli = require.resolve("prisma/build/index.js", { paths: [root] });
  const lock = require(path.join(root, "package-lock.json"));
  assert.equal(require(path.join(path.dirname(prismaCli), "../package.json")).version, lock.packages["node_modules/prisma"].version);
  const exe = name => path.join(pgBin, name + (process.platform === "win32" ? ".exe" : ""));
  const logs = [];
  function run(phase, command, args) {
    // On Windows the PostgreSQL child can inherit pg_ctl's output handles.
    // A real file keeps the long-lived server from holding spawnSync's pipes open.
    const startupLog = path.join(temp, "pg-ctl-start.log");
    const fd = phase === "start" ? fs.openSync(startupLog, "w") : null;
    let result;
    try {
      result = spawnSync(command, args, {
        cwd: temp, env, encoding: "utf8", timeout: 120000,
        ...(fd === null ? {} : { stdio: ["ignore", fd, fd] }),
      });
    } finally { if (fd !== null) fs.closeSync(fd); }
    const output = fd === null ? (result.stdout ?? "") + (result.stderr ?? "") : fs.readFileSync(startupLog, "utf8");
    logs.push({ phase, exitCode: result.status, output });
    fs.writeFileSync(path.join(temp, "phases.json"), JSON.stringify(logs, null, 2));
    assert.equal(result.status, 0, phase + "\n" + (result.error ?? output));
    return (result.stdout ?? "").trim();
  }
  const pg = (phase, name, args) => run(phase, exe(name), args);
  const prisma = (phase, args) => run(phase, process.execPath, [prismaCli, ...args]);
  const psql = (phase, args) => pg(phase, "psql", ["-X", "--dbname", url, "-v", "ON_ERROR_STOP=1", "-qAt", ...args]);
  const query = (phase, sql) => psql(phase, ["-c", sql]);
  function journal(expected, phase) {
    const rows = JSON.parse(query(phase, `SELECT json_agg(json_build_array(migration_name, checksum, finished_at IS NOT NULL AND rolled_back_at IS NULL)
      ORDER BY started_at) FROM "_prisma_migrations"`));
    assert.deepEqual(rows, expected.map(entry => [entry.name, entry.sha256, true]));
  }
  const snapshot = `SELECT json_build_array(
    (SELECT json_agg(json_build_array(id,name,email) ORDER BY id) FROM "User"),
    (SELECT json_agg(json_build_array(id,title,"pricePerDay","userId") ORDER BY id) FROM "Listing"),
    (SELECT json_agg(json_build_array(id,url,"listingId") ORDER BY id) FROM "Image"),
    (SELECT json_agg(json_build_array(id,"listingId","buyerId","sellerId") ORDER BY id) FROM "Conversation"),
    (SELECT json_agg(json_build_array(id,"conversationId","senderId",text) ORDER BY id) FROM "Message"),
    (SELECT json_agg(json_build_array(id,"listingId","renterId","startDate","endDate","amountCents") ORDER BY id) FROM "Booking"),
    (SELECT json_agg(json_build_array(id,"bookingId","reviewerId","revieweeId",rating,comment) ORDER BY id) FROM "Review"))`;
  const listings = `SELECT jsonb_agg(to_jsonb(l) ORDER BY id) FROM "Listing" l`;
  function checkListings(before, phase) {
    const after = JSON.parse(query(phase, listings));
    assert.deepEqual(after.map(row => row.id), before.map(row => row.id));
    for (const [index, original] of before.entries()) {
      const current = after[index];
      assert.deepEqual(Object.fromEntries(Object.keys(original).map(key => [key, current[key]])), original);
      assert.equal(current.privateListerDeclaredAt, null);
      assert.equal(current.privateListerDeclaredById, null);
      assert.equal(current.privateListerDeclarationVersion, null);
      assert.equal(current.moderationBlockedAt, null);
      assert.equal(current.moderationBlockedById, null);
      assert.equal(current.moderationBlockReason, null);
      assert.equal(current.listingTermsAcceptedById, null);
      assert.equal(current.listingTermsAcceptedAt, null);
      assert.equal(current.listingTermsAcceptedVersion, null);
      assert.equal(current.category, "FASHION");
      for (const field of ["itemType", "model", "specifications", "dimensions"]) assert.equal(current[field], null);
    }
  }
  function checkAccountModeration(phase) {
    const accounts = JSON.parse(query(phase, `SELECT json_agg(json_build_array(
      id, "marketplaceSuspendedAt", "marketplaceSuspendedById", "marketplaceSuspensionReason", "marketplaceSuspensionUserReason"
    ) ORDER BY id) FROM "User"`));
    assert.deepEqual(accounts, [["owner", null, null, null, null], ["renter", null, null, null, null]]);
  }

  function checkNewBookingFields(phase) {
    const bookings = JSON.parse(query(phase, `SELECT json_agg(json_build_array(id,
      "szukamOfferId", "agreedDeliveryMethod", "deliveryExceptionRequested",
      "deliveryExceptionAcceptedAt", "deliveryExceptionAcceptedById") ORDER BY id) FROM "Booking"`));
    assert.deepEqual(bookings, [["booking-a", null, null, false, null, null], ["booking-b", null, null, false, null, null]]);
  }

  function checkNewTables(phase, expected = [0, 0, 0]) {
    const counts = JSON.parse(query(phase, `SELECT json_build_array(
      (SELECT count(*) FROM "MarketplaceReport"), (SELECT count(*) FROM "SzukamRequest"),
      (SELECT count(*) FROM "SzukamOffer"))`));
    assert.deepEqual(counts, expected);
  }
  console.log("Evidence directory:", temp);
  try {
    pg("init", "initdb", ["-D", pgData, "-U", "rehearsal", "--auth=trust", "--locale=C", "--encoding=UTF8", "--no-sync"]);
    pg("start", "pg_ctl", ["start", "-D", pgData, "-l", pgLog, "-w", "-o", "-h 127.0.0.1 -p " + port]);
    pg("create-synthetic-db", "createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "rehearsal", database]);
    assert.equal(query("identity", "SELECT current_database() || ':' || host(inet_server_addr()) || ':' || inet_server_port()"),
      `${database}:127.0.0.1:${port}`);
    const baseline = manifest.baseline;
    const first = [...baseline, ...manifest.batches[0]];
    const all = [...first, ...manifest.batches[1]];
    const baselineSchema = stage(path.join(temp, "baseline"), baseline, files);
    const firstSchema = stage(path.join(temp, "batch-1"), first, files);
    const beforeNationwide = all.slice(0, -1);
    const previousSchema = stage(path.join(temp, "batch-2-before-location"), beforeNationwide, files);
    const fullSchema = stage(path.join(temp, "full"), all, files);
    prisma("baseline", ["migrate", "deploy", "--schema", baselineSchema]);
    journal(baseline, "baseline-journal");
    psql("insert-fixtures", ["-f", path.join(__dirname, "fixtures.sql")]);
    const before = query("fixtures-before", snapshot);
    const listingsBefore = JSON.parse(query("listings-before", listings));
    assert.deepEqual(listingsBefore.map(row => [row.id, row.available]), [["listing", true], ["listing-disabled", false]]);
    assert.match(before, /Preserve this synthetic message/);
    prisma("batch-1", ["migrate", "deploy", "--schema", firstSchema]);
    journal(first, "batch-1-journal");
    const bookings = `SELECT json_agg(json_build_array(id,"ownerId","shippingStatus","returnStatus") ORDER BY id) FROM "Booking"`;
    const expectedBookings = [["booking-a", "owner", "DELIVERED", "PENDING"], ["booking-b", "owner", "PENDING", "DELIVERED"]];
    assert.deepEqual(JSON.parse(query("booking-backfill", bookings)), expectedBookings);
    assert.deepEqual(JSON.parse(query("fixtures-after-batch-1", snapshot)), JSON.parse(before));
    // Complete the first 51 entries of the second lot, then seed a legacy
    // request and offer before applying its final entry in the same order.
    prisma("batch-2-first-51", ["migrate", "deploy", "--schema", previousSchema]);
    journal(beforeNationwide, "before-location-journal");
    checkNewTables("before-location-no-requests");
    query("legacy-location-fixtures", `INSERT INTO "SzukamRequest" (id,"renterId",title,category,district,"startDate","endDate") VALUES
      ('legacy-request','renter','Synthetic legacy request','FASHION','Krzyki','2026-12-27','2026-12-29');
      INSERT INTO "SzukamOffer" (id,"requestId","listingId","pickupFrom","pickupTo","rentAmountCents")
      VALUES ('legacy-offer','legacy-request','listing','10:00','12:00',36000)`);
    const requestBefore = JSON.parse(query("legacy-request-before", 'SELECT to_jsonb(r) FROM "SzukamRequest" r'));
    const offerBefore = JSON.parse(query("legacy-offer-before", 'SELECT to_jsonb(o) FROM "SzukamOffer" o'));
    prisma("batch-2-final-location", ["migrate", "deploy", "--schema", fullSchema]);
    function checkLocations(phase) {
      const requestAfter = JSON.parse(query(phase + "-request", 'SELECT to_jsonb(r) FROM "SzukamRequest" r'));
      assert.deepEqual(Object.fromEntries(Object.keys(requestBefore).map(key => [key, requestAfter[key]])), requestBefore);
      assert.equal(requestAfter.city, "Wrocław");
      assert.equal(requestAfter.lat, null);
      assert.equal(requestAfter.lng, null);
      assert.deepEqual(JSON.parse(query(phase + "-offer", 'SELECT to_jsonb(o) FROM "SzukamOffer" o')), offerBefore);
      const users = JSON.parse(query(phase + "-users", `SELECT json_agg(json_build_array(id,"homeCity","homeLat","homeLng") ORDER BY id) FROM "User"`));
      assert.deepEqual(users, [["owner",null,null,null],["renter",null,null,null]]);
    }
    checkLocations("location-after-migration");
    const legacyWrite = query("legacy-writer-compatibility", `BEGIN;
      INSERT INTO "SzukamRequest" (id,"renterId",title,category,district,"startDate","endDate") VALUES
      ('legacy-writer','renter','Synthetic older app request','HOME','Krzyki','2026-12-27','2026-12-29');
      SELECT city FROM "SzukamRequest" WHERE id='legacy-writer'; ROLLBACK;`);
    assert.equal(legacyWrite,"Wrocław");
    journal(all, "full-journal");
    checkListings(listingsBefore, "listings-after-batch-2");
    checkAccountModeration("account-moderation-after-batch-2");
    checkNewBookingFields("new-booking-fields-after-batch-2");
    checkNewTables("new-tables-after-batch-2", [0, 1, 1]);
    assert.deepEqual(JSON.parse(query("fixtures-after-batch-2", snapshot)), JSON.parse(before));
    assert.deepEqual(JSON.parse(query("bookings-after-batch-2", bookings)), expectedBookings);
    const emails = query("email-conversion", `SELECT json_agg(json_build_array(id, "emailVerified" IS NOT NULL) ORDER BY id) FROM "User"`);
    assert.deepEqual(JSON.parse(emails), [["owner", true], ["renter", false]]);
    const diff = prisma("schema-diff", ["migrate", "diff", "--from-url", url, "--to-schema-datamodel", fullSchema, "--script", "--exit-code"]);
    assert.match(diff, /^-- This is an empty migration\.$/);
    const second = prisma("second-pass", ["migrate", "deploy", "--schema", fullSchema]);
    assert.match(second, /No pending migrations to apply/);
    journal(all, "second-pass-journal");
    checkListings(listingsBefore, "listings-after-second-pass");
    checkAccountModeration("account-moderation-after-second-pass");
    checkNewBookingFields("new-booking-fields-after-second-pass");
    checkNewTables("new-tables-after-second-pass", [0, 1, 1]);
    checkLocations("location-after-second-pass");
    console.log("PASS: 8 + 52 applied, all journal SHA-256 verified, existing listings undeclared and unblocked, existing accounts unsuspended, no retroactive terms or delivery agreements, untagged legacy categories FASHION, legacy request/offer preserved and Wrocław backfilled, profile locations NULL, empty schema diff, zero pending.");
  } finally {
    if (fs.existsSync(path.join(pgData, "postmaster.pid"))) {
      pg("stop", "pg_ctl", ["stop", "-D", pgData, "-m", "fast", "-w"]);
    }
  }
}

(async () => {
  const files = verifyPackage();
  if (process.argv[2] === "--verify") {
    console.log("PASS: baseline + 60 exact SHA-256, with LF and CRLF checkouts simulated.");
    return;
  }
  assert.ok(path.isAbsolute(process.argv[2] ?? ""), "Pass the absolute path to the local PostgreSQL bin directory, or --verify.");
  await rehearse(files, process.argv[2]);
})().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
