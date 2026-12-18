const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function load(file, imports) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, "..", file), "utf8"), {
    compilerOptions: {module: ts.ModuleKind.CommonJS},
  }).outputText;
  vm.runInNewContext(code, {exports, Date, Intl, URL, console, process: {env: {SZUKAM_OFFER_EMAIL_ENABLED: "true"}},
    require: name => {
      assert.ok(Object.hasOwn(imports, name), "Unexpected import " + name);
      return imports[name];
    }});
  return exports;
}

const policy = load("app/lib/szukam.ts", {
  "@/app/lib/minimumRentalDays": load("app/lib/minimumRentalDays.ts", {}),
  "@/app/lib/privateListerDeclaration": load("app/lib/privateListerDeclaration.ts", {}),
});

function setup({listingOverride = {}, requestOverride = {}, overlap = false, previous = null, user = "owner"} = {}) {
  const listing = {userId: "owner", available: true, isDraft: false, moderationBlockedAt: null, city: "Wrocław",
    metodoEnvio: "MENSAJERIA", title: "Kurtka <QA>", pricePerDay: 45, minimumRentalDays: 3,
    privateListerDeclaredAt: new Date(), privateListerDeclaredById: "owner", privateListerDeclarationVersion: "2026-12-08", ...listingOverride};
  const request = {id: "request", renterId: "renter", renter: {email: "renter@example.invalid"}, district: "Krzyki",
    startDate: new Date("2099-12-18"), endDate: new Date("2099-12-20"), ...requestOverride};
  const saved = [];
  const notices = [];
  const tx = {
    $queryRaw: async () => [],
    listing: {findUnique: async () => listing},
    szukamRequest: {findUnique: async () => request, create: async ({data}) => {saved.push(data);}},
    szukamOffer: {
      findUnique: async () => previous ?? saved[0] ?? null,
      create: async ({data}) => {saved.push({id: "new-offer", ...data}); return saved[0];},
    },
    booking: {findFirst: async () => overlap ? {id: "existing"} : null},
  };
  const actions = load("app/szukam/actions.ts", {
    "@/app/lib/szukamEnvironment": {isSzukamEnabled: () => true},
    "next-auth/next": {getServerSession: async () => user ? {user: {id: user}} : null},
    "next/navigation": {redirect: target => {throw Error(target);}, notFound: () => {throw Error("404");}},
    "@/auth.config": {},
    "@/app/lib/marketplaceModeration": {assertMarketplaceAccountsActive: async () => {}},
    "@/app/lib/bookingRestrictions": {assertBookingAccountsAvailable: async () => {}},
    "@/app/lib/approvalExpiry": {blockingBookingDates: () => ({})},
    "@/app/lib/bookingShippingBuffer": {shippingOverlapWhere: () => ({})},
    "@/app/lib/prisma": {prisma: {$transaction: callback => callback(tx)}},
    "@/app/lib/rentalCalendarDate": {warsawCalendarDate: () => "2026-12-18"},
    "@/app/lib/szukam": policy,
    "@/app/lib/szukamOfferEmail": {sendSzukamOfferNotice: async data => {notices.push(data);}},
  });
  const form = new FormData();
  for (const [key,value] of Object.entries({requestId:"request",listingId:"listing",personalPickup:"yes",pickupFrom:"19:00",pickupTo:"20:00"})) form.set(key,value);
  return {actions, form, saved, notices, listing};
}

test("offer accepts InPost preference, computes fixed amount and sends one notice across a repeat", async () => {
  const {actions, form, saved, notices, listing} = setup();
  await assert.rejects(actions.submitSzukamOffer(form), /^Error: \/szukam$/);
  await assert.rejects(actions.submitSzukamOffer(form), /^Error: \/szukam$/);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].rentAmountCents, 13500);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].to, "renter@example.invalid");
  assert.equal(notices[0].pickupFrom, "19:00");
  assert.equal(listing.metodoEnvio, "MENSAJERIA");
});

for (const [name, options] of [
  ["expired request", {requestOverride:{startDate:new Date("2026-12-17")}}],
  ["inactive listing", {listingOverride:{available:false}}],
  ["draft listing", {listingOverride:{isDraft:true}}],
  ["blocked listing", {listingOverride:{moderationBlockedAt:new Date()}}],
  ["outside Wrocław", {listingOverride:{city:"Poznań"}}],
  ["different owner", {listingOverride:{userId:"other"}}],
  ["overlapping reservation", {overlap:true}],
  ["minimum rental period", {listingOverride:{minimumRentalDays:4}}],
]) {
  test(name + " is rejected before recording an offer or sending a notice", async () => {
    const {actions,form,saved,notices} = setup(options);
    await assert.rejects(actions.submitSzukamOffer(form), /\/szukam\?error=offer/);
    assert.equal(saved.length,0);
    assert.equal(notices.length,0);
  });
}

test("confirmation of in-person pickup is required", async () => {
  const {actions,form,saved} = setup();
  form.delete("personalPickup");
  await assert.rejects(actions.submitSzukamOffer(form), /error=pickup/);
  assert.equal(saved.length,0);
});

test("expired request creation is blocked", async () => {
  const {actions,saved} = setup();
  const form = new FormData();
  for (const [key,value] of Object.entries({title:"Kurtka",district:"Krzyki",startDate:"2026-12-17",endDate:"2026-12-20"})) form.set(key,value);
  await assert.rejects(actions.publishSzukamRequest(form), /error=request/);
  assert.equal(saved.length,0);
});

test("offer email renders matching HTML and text with safe canonical link", async () => {
  const sent = [];
  const notice = {to:"renter@example.invalid", listingId:"listing", offerId:"offer", title:"Kurtka <QA>",
    startDate:new Date("2099-12-18"),endDate:new Date("2099-12-20"),rentAmountCents:13500,district:"Krzyki",pickupFrom:"19:00",pickupTo:"20:00"};
  const imports = {"@/app/lib/authEmailLinks": {authEmailOrigin: () => "https://stagingmojaszafa.eu"},
    "@/app/lib/mailer": {sendMail: async data => sent.push(data)},
    "@/app/lib/szukamEnvironment": {isSzukamStagingEnabled: () => true}};
  await load("app/lib/szukamOfferEmail.ts", imports).sendSzukamOfferNotice(notice);
  assert.equal(sent.length,1);
  assert.equal(sent[0].to,notice.to);
  for (const body of [sent[0].html,sent[0].text]) {
    assert.match(body,/135,00/);
    assert.match(body,/Krzyki, Wrocław · 19:00–20:00/);
    assert.match(body,/https:\/\/stagingmojaszafa\.eu\/listing\/listing\?szukam=offer/);
    assert.match(body,/Zobacz ofertę/);
  }
  assert.match(sent[0].html,/Kurtka &lt;QA&gt;/);
  assert.match(sent[0].text,/Kurtka <QA>/);
  imports["@/app/lib/szukamEnvironment"] = {isSzukamStagingEnabled: () => false};
  await load("app/lib/szukamOfferEmail.ts", imports).sendSzukamOfferNotice(notice);
  assert.equal(sent.length,1);
});
