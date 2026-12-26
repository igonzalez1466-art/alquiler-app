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
  vm.runInNewContext(compiled, { exports, process:{cwd:()=>root}, require: localRequire, URLSearchParams, Date, Intl, Number, Math });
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
const filters=nearbyFilters({city:"Kraków",lat:"50.06",lng:"19.94",category:"SPORT",when:"today",q:" narty "},today);
assert.equal(filters.category,"SPORT");
const link=new URL(nearbySzukamUrl(filters),"https://example.invalid");
assert.equal(link.searchParams.get("draftCity"),"Kraków");
assert.equal(link.searchParams.get("draftLat"),"50.06");
assert.equal(link.searchParams.get("draftTitle"),"narty");
assert.equal(link.searchParams.get("draftCategory"),"SPORT");
assert.equal(link.searchParams.get("draftFrom"),today);
assert.equal(link.searchParams.get("draftTo"),"2026-12-25");
assert(!nearbySzukamUrl(nearbyFilters({city:"Wrocław",lat:"51.11",lng:"17.03"},today)).includes("draftDistrict"));
console.log("PASS nearby radius, location privacy, dates and Szukam prefill");
let query;
const pageMocks = {
  "@/app/lib/auth": {getSession:async()=>null},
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
  const tree=await page.default({searchParams:Promise.resolve({city:"Wrocław",lat:"51.11",lng:"17.03",radius:"1",category:"HOME",when:"today"})});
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
const location=load("app/lib/polandLocation.ts");
const base=location.profilePlace({homeCity:"Kraków",homeLat:50.061,homeLng:19.937});
assert.equal(nearbyFilters({},today,base).place.city,"Kraków");
assert.equal(nearbyFilters({city:"Gdańsk",lat:"54.35",lng:"18.65"},today,base).place.city,"Gdańsk");
assert.equal(nearbyFilters({},today).place,null);
assert.equal(nearbyFilters({city:"Berlin",lat:"52.52",lng:"13.4"},today,base).place,null);
assert(location.samePolandCity({city:"  KRAKÓW "},{city:"Kraków"}));
assert(!location.samePolandCity({city:"Kraków"},{city:"Wrocław"}));
assert(!location.samePolandCity({city:"Nowa Wieś",lat:50,lng:19},{city:"Nowa Wieś",lat:54,lng:19}));
assert.equal(location.validDistrict(""),"");
assert.equal(location.validDistrict("Mokotów"),"Mokotów");
assert.equal(location.validDistrict("x@y.pl"),null);
console.log("PASS Poland profile default, alternate city, boundaries and city compatibility");
(async()=>{
  const apiCode=ts.transpileModule(fs.readFileSync(path.join(root,"app/api/places/route.ts"),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const api={};let requests=0,lastUrl;
  let country="pl"; let forwardRows=[];
  vm.runInNewContext(apiCode,{exports:api,require:id=>id==="@/app/lib/polandLocation"?location:require(id),URL,URLSearchParams,Response,AbortSignal,
    fetch:async url=>{requests++;lastUrl=new URL(url);if(lastUrl.pathname==="/search")return Response.json(forwardRows);return Response.json({address:{city:"Warszawa",country_code:country}});}});
  const r=await api.GET(new Request("https://example.invalid/api/places?lat=52.22977&lng=21.01178"));
  assert.equal(r.status,200);assert.equal((await r.json()).city,"Warszawa");assert.equal(lastUrl.searchParams.get("lat"),"52.23");assert.equal(lastUrl.searchParams.get("lon"),"21.01");
  country="de";assert.equal((await api.GET(new Request("https://example.invalid/api/places?lat=52.23&lng=21.01"))).status,400);
  assert.equal((await api.GET(new Request("https://example.invalid/api/places?lat=90&lng=21"))).status,400);
  assert.equal(requests,2);
  forwardRows=[{place_id:1,address:{country_code:"pl"},lat:"51.12",lon:"16.97"},
    {place_id:2,address:{country_code:"pl",city:"Wrocław",postcode:"50-001"},lat:"51.101147",lon:"17.0373948"}];
  for(const term of ["50-001","50001","50 001"]){
    const hits=await (await api.GET(new Request("https://example.invalid/api/places?q="+encodeURIComponent(term)))).json();
    assert.equal(lastUrl.searchParams.get("q"),"50-001");
    assert.equal(hits.length,1);assert.equal(hits[0].city,"Wrocław");
    assert.equal(location.locationResults(hits,term)[0].lng,17.04);
  }
  assert.equal(location.locationResults([{city:"Wrocław",postalCode:"50-002",lat:51,lng:17}],"50-001").length,0);
  assert.equal(location.locationResults([{city:"Nowa Wieś",lat:52,lng:19},{city:"Nowa Wieś",lat:54,lng:18}],"Nowa Wieś").length,2);
  console.log("PASS city and postcode lookup, filtering invalid matches and keeping ambiguous towns");
  const actionCode=ts.transpileModule(fs.readFileSync(path.join(root,"app/account/locationActions.ts"),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const action={};let update;let session=null;
  vm.runInNewContext(actionCode,{exports:action,require:id=>({
    "@/app/lib/auth":{getSession:async()=>session},"@/app/lib/prisma":{prisma:{user:{update:async data=>{update=data}}}},
    "@/app/lib/polandLocation":location,"next/navigation":{redirect:target=>{throw Error(target)}},"next/cache":{revalidatePath:()=>{}}
  })[id]});
  const form=new FormData();for(const [k,v] of Object.entries({city:"Kraków",lat:"50.061",lng:"19.936",userId:"other"}))form.set(k,v);
  await assert.rejects(action.saveHomeLocation(form),/login/);assert.equal(update,undefined);
  session={user:{id:"owner"}};await assert.rejects(action.saveHomeLocation(form),/account#lokalizacja/);
  assert.equal(update.where.id,"owner");assert.equal(update.data.homeCity,"Kraków");assert.equal(update.data.homeLat,50.06);
  form.set("intent","clear");await assert.rejects(action.saveHomeLocation(form),/account#lokalizacja/);assert.equal(update.data.homeCity,null);
  console.log("PASS reverse geocoding country/rounding and profile ownership");
})().catch(error=>{console.error(error);process.exitCode=1;});
const {suggestPlaces}=load("app/lib/placeSuggestions.ts");
assert.equal(suggestPlaces("wro")[0].city,"Wrocław");
assert.equal(suggestPlaces("WROCLAW")[0].city,"Wrocław");
assert.equal(suggestPlaces("lodz")[0].city,"Łódź");
assert.equal(suggestPlaces("w").length,0);
assert.equal(suggestPlaces("500001").length,0);
for (const term of ["500","50-0","50 0","50001","50-001"]) {
  const hints=location.locationResults(suggestPlaces(term),term);
  assert.equal(hints[0].city,"Wrocław");
  assert.equal(hints[0].postalCode,"50-001");
  assert(hints.every(x=>x.postalCode.replace("-","").startsWith(term.replace(/[- ]/,""))));
  if (term==="500") assert(new Set(hints.map(x=>x.postalCode)).size>1);
}
assert(suggestPlaces("Nowa Wieś").length>1);
console.log("PASS Polish suggestions, accents, postal prefixes and ambiguous cities");
