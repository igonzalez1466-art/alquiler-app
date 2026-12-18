const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../app/lib/szukamEnvironment.ts"), "utf8");
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const digest = value => createHash("sha256").update(value).digest("hex");
const db = "postgresql://qa.preview.invalid/szukam";
const direct = "postgresql://direct.preview.invalid/szukam";
const preview = {
  NODE_ENV: "production",
  VERCEL: "1",
  VERCEL_ENV: "preview",
  SZUKAM_ISOLATED_PREVIEW: "true",
  DATABASE_URL: db,
  DIRECT_URL: direct,
  SZUKAM_DATABASE_URL_SHA256: digest(db),
  SZUKAM_DIRECT_URL_SHA256: digest(direct),
};

function enabled(env) {
  const exports = {};
  vm.runInNewContext(code, { exports, process: { env }, require });
  return exports.isSzukamEnabled();
}

test("Szukam remains available in local development", () => {
  assert.equal(enabled({ NODE_ENV: "development" }), true);
});

test("the dedicated Preview requires both pinned connections", () => {
  assert.equal(enabled(preview), true);
  assert.equal(enabled({ ...preview, DATABASE_URL: direct }), false);
  assert.equal(enabled({ ...preview, DIRECT_URL: db }), false);
});

test("ordinary Preview and Production are denied", () => {
  assert.equal(enabled({ ...preview, SZUKAM_ISOLATED_PREVIEW: undefined }), false);
  assert.equal(enabled({ ...preview, VERCEL_ENV: "production" }), false);
});

test("general STAGING requires explicit opt-in, exact identity and both pinned connections", () => {
  const staging = {...preview, SZUKAM_ISOLATED_PREVIEW: undefined,
    SZUKAM_STAGING_ENABLED: "true", VERCEL_GIT_COMMIT_REF: "staging", APP_URL: "https://stagingmojaszafa.eu"};
  assert.equal(enabled(staging), true);
  assert.equal(enabled({...staging, VERCEL_GIT_COMMIT_REF: "main"}), false);
  assert.equal(enabled({...staging, APP_URL: "https://mojaszafa.com"}), false);
  assert.equal(enabled({...staging, SZUKAM_STAGING_ENABLED: undefined}), false);
  assert.equal(enabled({...staging, DIRECT_URL: db}), false);
  assert.equal(enabled({...staging, VERCEL_ENV: "production"}), false);
});
