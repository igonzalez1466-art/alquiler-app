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

const categories = load("app/lib/listingCategories.ts", {});
const attributes = load("app/lib/szukamAttributes.ts", {"@/app/lib/listingCategories": categories, "@/app/lib/listingAttributes": load("app/lib/listingAttributes.ts", {})});
const policy = load("app/lib/szukam.ts", {
  "@/app/lib/listingCategories": categories,
  "@/app/lib/minimumRentalDays": load("app/lib/minimumRentalDays.ts", {}),
  "@/app/lib/privateListerDeclaration": load("app/lib/privateListerDeclaration.ts", {}),
});

function setup({listingOverride = {}, requestOverride = {}, overlap = false, previous = null, user = "owner"} = {}) {
  const listing = {category: "FASHION", userId: "owner", available: true, isDraft: false, moderationBlockedAt: null, city: "Wrocław",
    metodoEnvio: "MENSAJERIA", title: "Kurtka <QA>", pricePerDay: 45, minimumRentalDays: 3,
    privateListerDeclaredAt: new Date(), privateListerDeclaredById: "owner", privateListerDeclarationVersion: "2026-12-08", ...listingOverride};
  const request = {category: "FASHION", id: "request", renterId: "renter", title:"Potrzebuję kurtki", renter: {email: "renter@example.invalid"}, district: "Krzyki",
    startDate: new Date("2099-12-18"), endDate: new Date("2099-12-20"), ...requestOverride};
  const saved = [];
  const notices = [];
  const modes = [];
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
    "@/app/lib/bookingShippingBuffer": {shippingOverlapWhere: (_start,_end,method) => {modes.push(method);return {};}},
    "@/app/lib/prisma": {prisma: {$transaction: callback => callback(tx)}},
    "@/app/lib/rentalCalendarDate": {warsawCalendarDate: () => "2026-12-18"},
    "@/app/lib/listingCategories": categories,
    "@/app/lib/szukam": policy,
    "@/app/lib/szukamAttributes": attributes,
    "@/app/lib/chatSafety": load("app/lib/chatSafety.ts", {}),
    "@/app/lib/szukamOfferEmail": {sendSzukamOfferNotice: async data => {notices.push(data);}},
  });
  const form = new FormData();
  for (const [key,value] of Object.entries({requestId:"request",listingId:"listing",personalPickup:"yes",pickupFrom:"19:00",pickupTo:"20:00"})) form.set(key,value);
  return {actions, form, saved, notices, listing, modes};
}

test("offer accepts InPost preference, computes fixed amount and sends one notice across a repeat", async () => {
  const {actions, form, saved, notices, listing, modes} = setup();
  await assert.rejects(actions.submitSzukamOffer(form), /\/szukam\?request=request#szukam-request$/);
  await assert.rejects(actions.submitSzukamOffer(form), /\/szukam\?request=request#szukam-request$/);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].rentAmountCents, 13500);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].to, "renter@example.invalid");
  assert.equal(notices[0].pickupFrom, "19:00");
  assert.equal(notices[0].requestTitle,"Potrzebuję kurtki");
  assert.equal(listing.metodoEnvio, "MENSAJERIA");
  assert.deepEqual(modes,["PERSONAL"]);
});

for (const [name, options] of [
  ["category mismatch", {listingOverride:{category:"HOME"}}],
  ["legacy request without category", {requestOverride:{category:null}}],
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

test("same-day local offer is allowed without InPost margins", async () => {
  const {actions,form,saved,modes}=setup({requestOverride:{startDate:new Date("2026-12-18"),endDate:new Date("2026-12-20")}});
  await assert.rejects(actions.submitSzukamOffer(form),/request=request/);
  assert.equal(saved.length,1);
  assert.deepEqual(modes,["PERSONAL"]);
});

test("confirmation of in-person pickup is required", async () => {
  const {actions,form,saved} = setup();
  form.delete("personalPickup");
  await assert.rejects(actions.submitSzukamOffer(form), /error=pickup/);
  assert.equal(saved.length,0);
});

test("expired request creation is blocked", async () => {
  const {actions,saved} = setup();
  const form = new FormData();
  for (const [key,value] of Object.entries({title:"Kurtka",category:"FASHION",district:"Krzyki",startDate:"2026-12-17",endDate:"2026-12-20"})) form.set(key,value);
  await assert.rejects(actions.publishSzukamRequest(form), /error=request/);
  assert.equal(saved.length,0);
});

test("offer email renders matching HTML and text with safe canonical link", async () => {
  const sent = [];
  const notice = {to:"renter@example.invalid", listingId:"listing", offerId:"offer", title:"Kurtka <QA>", requestTitle:"Potrzebuję kurtki",
    startDate:new Date("2099-12-18"),endDate:new Date("2099-12-20"),rentAmountCents:13500,district:"Krzyki",pickupFrom:"19:00",pickupTo:"20:00"};
  const imports = {"@/app/lib/authEmailLinks": {authEmailOrigin: () => "https://stagingmojaszafa.eu"},
    "@/app/lib/mailer": {sendMail: async data => sent.push(data)},
    "@/app/lib/szukamEnvironment": {isSzukamStagingEnabled: () => true}};
  await load("app/lib/szukamOfferEmail.ts", imports).sendSzukamOfferNotice(notice);
  assert.equal(sent.length,1);
  assert.equal(sent[0].to,notice.to);
  for (const body of [sent[0].html,sent[0].text]) {
    assert.match(body,/135,00/);
    assert.match(body,/Potrzebuję kurtki/);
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

for (const category of ["FASHION", "HOME", "SPORT"]) {
  test("categorised request and matching offer: " + category, async () => {
    const {actions, saved} = setup({listingOverride:{category}, requestOverride:{category}});
    const request = new FormData();
    for (const [key,value] of Object.entries({title:"QA",category,district:"Krzyki",startDate:"2099-12-18",endDate:"2099-12-20"})) request.set(key,value);
    for (const [key,value] of Object.entries(category==="FASHION"?{garmentType:"VESTIDO",gender:"WOMAN",size:"M"}:category==="SPORT"?{sport:"TENIS",itemType:"Rakieta tenisowa"}:{itemType:"Narzędzia"})) request.set(key,value);
    await assert.rejects(actions.publishSzukamRequest(request), /\/szukam\?view=mine$/);
    assert.equal(saved[0].category,category);
    const offer = setup({listingOverride:{category}, requestOverride:{category}});
    await assert.rejects(offer.actions.submitSzukamOffer(offer.form), /\/szukam\?request=request#szukam-request$/);
    assert.equal(offer.saved.length,1);
    for (const other of ["FASHION", "HOME", "SPORT"].filter(value=>value!==category)) assert.equal(policy.matchesSzukamCategory(category,other),false);
  });
}

test("missing and invalid categories are rejected at publication", async () => {
  for (const category of [undefined, "UNKNOWN"]) {
    const {actions,saved} = setup(); const request = new FormData();
    for (const [key,value] of Object.entries({title:"QA",district:"Krzyki",startDate:"2099-12-18",endDate:"2099-12-20"})) request.set(key,value);
    if (category) request.set("category",category);
    await assert.rejects(actions.publishSzukamRequest(request), /error=request/);
    assert.equal(saved.length,0);
  }
});

test("category and district filters combine and ignore unsupported input", () => {
  assert.equal(policy.szukamRequestFilters("HOME", "Krzyki").category,"HOME");
  assert.equal(policy.szukamRequestFilters("HOME", "Krzyki").district,"Krzyki");
  assert.equal(policy.szukamRequestFilters("bad", "bad").category,undefined);
  assert.equal(policy.szukamRequestFilters("bad", "bad").district,undefined);
  assert.equal(policy.matchesSzukamCategory(null,"FASHION"),false);
  assert.equal(policy.matchesExistingSzukamOfferCategory(null,"FASHION"),true);
  assert.equal(policy.matchesExistingSzukamOfferCategory("SPORT","HOME"),false);
});
test("create from request rejects own, expired, and legacy requests",()=>{const req={category:'SPORT',renterId:'renter',startDate:new Date('2099-12-18'),endDate:new Date('2099-12-20')};assert.equal(policy.isSzukamListingRequest(req,'owner','2026-12-22'),true);assert.equal(policy.isSzukamListingRequest(req,'renter','2026-12-22'),false);assert.equal(policy.isSzukamListingRequest(req,'owner','2100-01-01'),false);assert.equal(policy.isSzukamListingRequest({...req,category:null},'owner','2026-12-22'),false);assert.equal(policy.szukamNewListingUrl('a&b'),'/listing/new?szukamRequest=a%26b');assert.equal(policy.szukamReturnUrl('req','new'),'/szukam?request=req&listing=new#szukam-req');});

test("request attributes reject incompatible sport and missing fashion size",()=>{
  const read=(category,values,required=true)=>attributes.readRequestAttributes(category,{get:key=>values[key]},required);
  assert.equal(read('SPORT',{sport:'TENIS',itemType:'Snowboard'}),null);
  assert.equal(read('FASHION',{garmentType:'VESTIDO',gender:'WOMAN'}),null);
  const fashion=read('FASHION',{garmentType:'VESTIDO',gender:'WOMAN',size:'M',color:'CZERWONY',material:'BAWELNA',itemType:'Narty'});
  assert.equal(fashion.itemType,undefined);
  assert.equal(attributes.matchesRequestAttributes(fashion,{...fashion,materials:['BAWELNA']}),true);
  assert.equal(attributes.matchesRequestAttributes(fashion,{...fashion,size:'L',materials:['BAWELNA']}),false);
  assert.equal(attributes.matchesRequestAttributes(fashion,{...fashion,materials:['WELNA']}),false);
  assert.equal(read('SPORT',{sport:'TENIS'},false).sport,'TENIS');
  assert.equal(attributes.matchesRequestAttributes({},{}),true);
});
test("offer rejects listing with wrong requested size and allows compatible listing",async()=>{
  const requestOverride={garmentType:'VESTIDO',gender:'WOMAN',size:'M'};
  const wrong=setup({requestOverride,listingOverride:{...requestOverride,size:'L'}});
  await assert.rejects(wrong.actions.submitSzukamOffer(wrong.form),/error=offer/);
  assert.equal(wrong.saved.length,0); assert.equal(wrong.notices.length,0);
  const right=setup({requestOverride,listingOverride:requestOverride});
  await assert.rejects(right.actions.submitSzukamOffer(right.form),/szukam\?request=request/);
  assert.equal(right.saved.length,1); assert.equal(right.notices.length,1);
});

test('public Szukam request blocks contact details before saving', async()=>{
  const {actions,saved}=setup();const request=new FormData();for(const [key,value] of Object.entries({title:'Szukam wiertarki — qa at example dot invalid',category:'HOME',itemType:'Narzędzia',district:'Krzyki',startDate:'2099-12-18',endDate:'2099-12-20'})) request.set(key,value);
  await assert.rejects(actions.publishSzukamRequest(request),/error=contact/);assert.equal(saved.length,0);
});
