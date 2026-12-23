const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");
const modules = new Map();
function load(file) {
  if (modules.has(file)) return modules.get(file);
  const exports = {};
  modules.set(file, exports);
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root,file),"utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
  }).outputText;
  const localRequire = id => {
    if (id.startsWith("./")) return load(path.posix.join(path.posix.dirname(file), id + ".ts"));
    if (id.startsWith("@/app/lib/")) return load(id.slice(2) + ".ts");
    return require(id);
  };
  vm.runInNewContext(compiled, { exports, require: localRequire, URLSearchParams, Date, Intl, Number, Math });
  return exports;
}
const { nearbyFilters, approximatePoint, distanceKm, nearbySzukamUrl } = load("app/lib/nearby.ts");
const today = "2026-12-23";
assert.equal(nearbyFilters({},today).radius,5);
for(const radius of [1,3,5,10,25]) assert.equal(nearbyFilters({radius:String(radius)},today).radius,radius);
assert.equal(nearbyFilters({radius:"100"},today).radius,5);
assert.equal(approximatePoint(null,17),null);
assert.equal(approximatePoint(90,17),null);
assert.equal(approximatePoint(51.11284,17.03456).lat,51.11);
assert.equal(approximatePoint(51.11284,17.03456).lng,17.03);
assert.equal(distanceKm({lat:51.11,lng:17.03},{lat:51.11,lng:17.03}),0);
assert(distanceKm({lat:51.11,lng:17.03},{lat:51.12,lng:17.03})>1);
assert(distanceKm({lat:51.11,lng:17.03},{lat:51.12,lng:17.03})<1.2);
assert.equal(nearbyFilters({when:"today"},today).to,"2026-12-25");
assert.equal(nearbyFilters({when:"tomorrow"},today).from,"2026-12-24");
assert.equal(nearbyFilters({when:"weekend"},today).from,"2026-12-26");
assert(nearbyFilters({from:"2026-12-22",to:"2026-12-30"},today).invalidDates);
assert(nearbyFilters({from:"2026-12-23",to:"2026-12-22"},today).invalidDates);
const filters=nearbyFilters({area:"Krzyki",category:"SPORT",when:"today",q:" narty "},today);
assert.equal(filters.category,"SPORT");
const link=new URL(nearbySzukamUrl(filters),"https://example.invalid");
assert.equal(link.searchParams.get("draftDistrict"),"Krzyki");
assert.equal(link.searchParams.get("draftTitle"),"narty");
assert.equal(link.searchParams.get("draftCategory"),"SPORT");
assert.equal(link.searchParams.get("draftFrom"),today);
assert.equal(link.searchParams.get("draftTo"),"2026-12-25");
assert(!nearbySzukamUrl(nearbyFilters({area:"gps",lat:"51.11",lng:"17.03"},today)).includes("draftDistrict"));
console.log("PASS nearby radius, location privacy, dates and Szukam prefill");
let query;
const pageMocks = {
  "@/app/lib/prisma": { prisma: { listing: { findMany: async args => {
    query = args;
    const valid = { id:"qa", userId:"owner", title:"QA listing", city:"Wrocław", category:"HOME", pricePerDay:25,
      minimumRentalDays:3, lat:51.111234, lng:17.031234, privateListerDeclaredAt:new Date(),
      privateListerDeclaredById:"owner", privateListerDeclarationVersion:"2026-12-08", images:[] };
    return [valid, {...valid,id:"far",lat:52}, {...valid,id:"undeclared",privateListerDeclaredAt:null}];
  } } } },
  "@/app/lib/approvalExpiry": { blockingBookingDates:()=>({OR:[{status:"PAID"}]}) },
  "@/app/lib/szukamEnvironment": { isSzukamEnabled:()=>true },
  "next/link":{default:"Link"}, "./NearbyFilters":{default:"Filters"}, "@/app/listing/MapClient":{default:"Map"},
};
const source=ts.transpileModule(fs.readFileSync(path.join(root,"app/nearby/page.tsx"),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const page={};
vm.runInNewContext(source,{exports:page,require:id=>pageMocks[id]??(id.startsWith("@/app/lib/")?load(id.slice(2)+".ts"):require(id)),Date,Intl,Math,URLSearchParams});
const walk=node=>Array.isArray(node)?node.flatMap(walk):node&&typeof node==="object"?[node,...walk(node.props?.children)]:[];
(async()=>{
  const tree=await page.default({searchParams:Promise.resolve({radius:"1",category:"HOME",when:"today"})});
  assert.equal(query.where.available,true);
  assert.equal(query.where.isDraft,false);
  assert.equal(query.where.moderationBlockedAt,null);
  assert.equal(query.where.user.marketplaceSuspendedAt,null);
  assert.equal(query.where.category,"HOME");
  assert(query.where.metodoEnvio.in.includes("RECOGIDA_LOCAL"));
  assert(!query.where.metodoEnvio.in.includes("MENSAJERIA"));
  assert.equal(query.where.minimumRentalDays.lte,3);
  assert(query.where.bookings.none.AND);
  const marker=walk(tree).find(n=>n.type==="Map").props.markers;
  assert.equal(marker.length,1);
  assert.equal(marker[0].lat,51.11);
  assert.equal(marker[0].lng,17.03);
  console.log("PASS nearby query, eligibility, no exact coordinates, radius");
})().catch(error=>{console.error(error);process.exitCode=1;});
