const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const path = require('node:path');
let captured;
let userId;
const code = ts.transpileModule(fs.readFileSync(path.join(__dirname,'../app/listing/page.tsx'),'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
const exportsObject={};
const req=id=>{
  if(id==='react/jsx-runtime')return {jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};
  if(id==='@/app/lib/prisma')return {prisma:{listing:{findMany:async query=>{captured=query;return [];}}}};
  if(id==='next-auth')return {getServerSession:async()=>userId ? {user:{id:userId}} : null};
  if(id==='@/auth.config')return {authConfig:{}};
  if(id==='next/navigation')return {redirect:url=>{throw Object.assign(new Error('redirect'),{url});}};
  if(id==='@/app/lib/listingCategories'){const e={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../app/lib/listingCategories.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:e});return e;}
  if(id==='@/app/lib/approvalExpiry'||id==='@/app/lib/bookingShippingBuffer'){const e={};const file=id.split('/').pop();vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../app/lib',file+'.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:e,require:req,Date});return e;}
  if(id==='@/app/lib/listingAttributes')return {isSportCode:value=>value==='BIEGANIE',isAccessoryCode:value=>value==='TOREBKA'};
  return ()=>null;
};
vm.runInNewContext(code,{exports:exportsObject,require:req,console,Number,Set,JSON,Object,String});
async function search(params){await exportsObject.default({searchParams:Promise.resolve(params)});return JSON.parse(JSON.stringify(captured));}
(async()=>{
  let query=await search({tab:'invalid',status:'drafts',drafts:'1',userId:'victim'});
  assert.equal(query.where.available,true);assert.equal(query.where.isDraft,false);assert.equal(query.where.userId,undefined);
  await assert.rejects(()=>search({tab:'my'}),error=>error.url.includes('/login'));
  userId='owner';
  query=await search({tab:'my',status:'drafts'});assert.equal(query.where.userId,'owner');assert.equal(query.where.isDraft,true);
  query=await search({tab:'my',status:'published'});assert.equal(query.where.isDraft,false);assert.equal(query.where.available,undefined);
  query=await search({tab:'my',drafts:'1'});assert.equal(query.where.isDraft,true);
  query=await search({sort:'price_asc',min:'0',max:'45',category:'sukienki',q:' gala '});
  assert.deepEqual(query.orderBy,[{pricePerDay:'asc'},{createdAt:'desc'},{id:'desc'}]);
  assert.ok(query.where.AND.some(filter=>filter.pricePerDay?.gte===0 && filter.pricePerDay.lte===45));
  assert.ok(query.where.AND.some(filter=>filter.garmentType==='VESTIDO'));
  assert.ok(query.where.AND.some(filter=>filter.OR?.[0]?.title?.contains==='gala'));
  query=await search({sort:'price_desc'});assert.equal(query.orderBy[0].pricePerDay,'desc');
  query=await search({sort:'invalid',gender:'invalid',garmentType:'MAN',color:'invalid',min:'-2',max:'NaN',accessoryType:'TOREBKA'});
  assert.equal(query.where.AND,undefined);assert.equal(query.orderBy[0].createdAt,'desc');
  query=await search({garmentType:'ACCESORIO',accessoryType:'TOREBKA'});assert.ok(query.where.AND.some(filter=>filter.accessoryType==='TOREBKA'));
  query=await search({marketplaceCategory:'HOME',itemType:'Narzędzia',model:'Bosch'});assert(query.where.AND.some(f=>f.category==='HOME'));assert(query.where.AND.some(f=>f.itemType==='Narzędzia'));assert(query.where.AND.some(f=>f.model?.contains==='Bosch'));
  query=await search({marketplaceCategory:'SPORT',dimensions:'170 cm',sport:'BIEGANIE'});assert(query.where.AND.some(f=>f.category==='SPORT'));assert(query.where.AND.some(f=>f.dimensions?.contains==='170 cm'));assert(query.where.AND.some(f=>f.sport==='BIEGANIE'));
  query=await search({pickup:'1',from:'2027-02-20',to:'2027-02-23'});
  assert.deepEqual(query.where.AND.find(f=>f.metodoEnvio).metodoEnvio.in,['RECOGIDA_LOCAL','BOTH','OTRO']);
  const dates=query.where.AND.find(f=>f.bookings).bookings.none;
  assert.equal(dates.startDate.lte,'2027-02-25T00:00:00.000Z');
  assert.equal(dates.endDate.gte,'2027-02-18T00:00:00.000Z');
  assert.ok(dates.OR.some(f=>f.status?.in?.includes('CONFIRMED')));
  assert.equal(query.where.AND.find(f=>f.minimumRentalDays).minimumRentalDays.lte,4);
  query=await search({from:'2027-02-30',to:'2027-03-04',pickup:'no'});
  assert.equal(query.where.AND,undefined);
  query=await search({from:'2027-03-04',to:'2027-03-01'});
  assert.equal(query.where.AND,undefined);
  console.log('PASS listing search: private/public scope, owner authentication, draft compatibility, category/search/price filters, enum validation and stable sorting. No network or database writes.');
})().catch(error=>{console.error(error);process.exitCode=1;});
