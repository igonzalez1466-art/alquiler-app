const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('node:assert/strict');const root=path.resolve(__dirname,'..'),staged=root,ts=require(root+'/node_modules/typescript');let user='owner',lastWhere;const now=new Date('2026-09-21T12:00:00Z');let rows=[];let identity={identityStatus:'verified',identityLivemode:true,identityVerifiedAt:now};const env={};const prisma={user:{findUnique:async()=>({...identity,phone:"+48123456789",phoneVerifiedAt:now,preferredInpostPointCode:"WAW01"})},booking:{findMany:async q=>{lastWhere=q.where;return rows;}}};
function load(f){const file=fs.existsSync(path.join(staged,f))?path.join(staged,f):root+'/'+f;const exports={};function req(id){if(id==='@/app/lib/prisma')return {prisma};if(id==='@/app/lib/auth')return {getSession:async()=>user?{user:{id:user}}:null};if(id==='stripe')return {};if(id==='next/server')return {NextResponse:{json:(body,init)=>({body,...init})}};if(id.startsWith('@/'))return load(id.slice(2)+'.ts');if(id.startsWith('./'))return load(path.join(path.dirname(f),id+'.ts'));throw Error(id);}vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:req,Date,Intl,encodeURIComponent,URL,process:{env}});return exports;}
const {bookingTask:task,pendingTasks}=load('app/lib/pendingBookingTasks.ts');const base={id:'b',bookingNumber:10075,ownerId:'owner',renterId:'renter',status:'CONFIRMED',paymentStatus:'PAID',createdAt:new Date(now-3600000),startDate:now,endDate:new Date(now-1000),paymentDueAt:new Date(+now+3600000),cancelledAt:null,shippingStatus:'PENDING',deliveryConfirmationStatus:'NOT_REQUESTED',returnStatus:'PENDING',returnConfirmationStatus:'NOT_REQUESTED',returnConfirmedAt:null,depositStatus:'PAID',depositCents:0,depositClaim:null,settlementDecision:null,settlementCompletedAt:null,deliveryIssue:null,returnIssue:null,settlementLegacyReview:false,depositDecisionAt:null,listing:{title:'Test'}};let n=0;function check(b,who,kind){const t=task({...base,...b},who,now);assert.equal(t?.id.split(':')[1]??null,kind);n++;}
check({},'stranger',null);check({},'owner','ship');check({startDate:new Date(+now+7*86400000)},'owner',null);check({startDate:new Date(+now+7*86400000-1)},'owner','ship');check({},'renter',null);check({status:'CANCELLED'},'owner',null);check({settlementCompletedAt:now,depositCents:2000},'owner',null);check({status:'PENDING'},'owner','approve');check({status:'PENDING'},'renter',null);check({status:'PENDING',createdAt:new Date(now-13*3600000)},'owner',null);check({status:'AWAITING_PAYMENT',paymentStatus:'PENDING'},'renter','pay');check({status:'AWAITING_PAYMENT',paymentStatus:'PENDING',paymentDueAt:new Date(now-1000)},'renter',null);check({status:'AWAITING_PAYMENT',paymentStatus:'PENDING'},'owner',null);check({shippingStatus:'SHIPPED',deliveryConfirmationStatus:'AWAITING_CONFIRMATION'},'renter','receive');check({shippingStatus:'SHIPPED'},'owner',null);
check({status:'AWAITING_PAYMENT',paymentStatus:'PENDING',paymentDueAt:null},'renter',null);check({status:'AWAITING_PAYMENT',paymentStatus:'PENDING',paymentDueAt:now},'renter',null);
const delivered={shippingStatus:'DELIVERED',deliveryConfirmationStatus:'CONFIRMED'};check(delivered,'renter','return');check({...delivered,endDate:new Date(+now+86400000)},'renter',null);check({...delivered,returnStatus:'SHIPPED',returnConfirmationStatus:'AWAITING_CONFIRMATION'},'owner','receiveReturn');check({...delivered,returnStatus:'SHIPPED'},'renter',null);check({...delivered,depositCents:2000,returnConfirmationStatus:'CONFIRMED',returnStatus:'DELIVERED',returnConfirmedAt:now},'owner','deposit');check({...delivered,returnConfirmationStatus:'CONFIRMED',returnStatus:'DELIVERED',returnConfirmedAt:new Date(now-49*3600000)},'owner',null);
check({deliveryConfirmationStatus:'DISPUTED'},'renter','deliveryIssue');check({returnConfirmationStatus:'DISPUTED'},'owner','returnIssue');check({returnConfirmationStatus:'DISPUTED'},'renter','returnIssueRenter');
const claim={id:'c',status:'PENDING',proposedById:'owner',proposedAt:now.toISOString(),retainedCents:500,reasonCode:'DAMAGE',reason:'damage'};check({depositCents:2000,depositClaim:claim},'renter','claim');check({depositClaim:claim},'owner',null);check({depositClaim:{...claim,status:'DISPUTED'}},'owner',null);check({depositClaim:{...claim,status:'DISPUTED'}},'renter',null);const approved={...claim,status:'APPROVED',approvedRetainedCents:500,approvedById:'renter',approvedAt:now.toISOString(),resolutionSource:'RENTER'};check({depositClaim:approved},'owner','settle');check({depositClaim:approved},'renter','settle');check({depositClaim:{invalid:true}},'owner',null);check({settlementDecision:{kind:'full'}},'owner','retry');check({settlementDecision:{kind:'full'}},'renter',null);assert.equal(pendingTasks([{...base,status:'PENDING'},{...base,id:'c'}],'owner',now)[0].id,'b:approve');n++;
for (const [stage, status, who] of [
  ['DELIVERY','ESCALATED','owner'], ['RETURN','ESCALATED','renter'],
  ['DELIVERY','OPEN','owner'], ['RETURN','OPEN','renter'],
  ['DELIVERY','AWAITING_OWNER','owner'], ['DELIVERY','AWAITING_RENTER','renter']
]) {
  const b = { incidents: [{ stage, status }] };
  check(b, who, 'deliveryIssue'); check(b, who === 'owner' ? 'renter' : 'owner', null);
  assert.equal(task({...base,...b}, who, now).href, '/account/incidents/b');
}
const ownerDeliveryTask=task({...base,incidents:[{stage:'DELIVERY',status:'OPEN'}]},'owner',now);
assert.equal(ownerDeliveryTask.title,'Najemca zgłosił problem z dostawą');assert.match(ownerDeliveryTask.description,/odpowiedz najemcy/);assert.equal(ownerDeliveryTask.badge,'Twoja kolej');assert.equal(ownerDeliveryTask.actionLabel,'Zobacz zgłoszenie');
const renterDeliveryTask=task({...base,incidents:[{stage:'DELIVERY',status:'AWAITING_RENTER'}]},'renter',now);assert.match(renterDeliveryTask.description,/odpowiedź właściciela/);
const agreedTask=task({...base,incidents:[{stage:'DELIVERY',status:'AGREEMENT_REACHED'}]},'owner',now);assert.match(agreedTask.description,/Obie strony zaakceptowały/);assert(!agreedTask.description.includes('do uzgodnienia'));
const returnTask=task({...base,incidents:[{stage:'RETURN',status:'OPEN'}]},'renter',now);assert.match(returnTask.title,/Właściciel/);assert.match(returnTask.description,/Należny najem pozostaje bez zmian/);
const incidentCase = load('app/lib/incidentCase.ts');
for (const stage of ['DELIVERY','RETURN']) {
  const who = stage === 'DELIVERY' ? 'owner' : 'renter';
  const b = {...base, incidents:[{stage,status:'ESCALATED'}]};
  assert.equal(incidentCase.incidentBucket(b,who), 'action');
  assert.equal(incidentCase.incidentBucket(b,who === 'owner' ? 'renter' : 'owner'), 'waiting');
  assert.equal(incidentCase.incidentState(b,'stranger').needsAction, false);
}
(async()=>{const {GET}=load('app/api/bookings/pending-tasks/route.ts');user=null;let res=await GET();assert.equal(res.status,401);assert.equal(lastWhere,undefined);user='owner';rows=[{...base,incidents:[{stage:'DELIVERY',status:'ESCALATED'}]},{...base,id:'other',ownerId:'other',renterId:'other'}];res=await GET();assert.equal(res.body.total,1);assert.equal(res.body.tasks[0].href,'/account/incidents/b');assert.equal(lastWhere.OR[0].ownerId,'owner');assert.equal(lastWhere.OR[1].renterId,'owner');assert.match(res.headers['Cache-Control'],/no-store/);n+=6;
rows=[];
for (const identityStatus of ['unverified','processing']) {
  identity={identityStatus,identityLivemode:null,identityVerifiedAt:null};
  res=await GET();
  assert.equal(res.body.total,1);
  assert.equal(res.body.tasks[0].id,'profile:identity');
  assert.equal(res.body.tasks[0].href,'/account#tozsamosc');
  n+=3;
}
identity={identityStatus:'verified',identityLivemode:false,identityVerifiedAt:now};
res=await GET();
assert.equal(res.body.total,1);
env.APP_URL='https://stagingmojaszafa.eu';
env.STRIPE_IDENTITY_MODE='test';
res=await GET();
assert.equal(res.body.total,0);
n+=2;
console.log(n+' checks passed: task states, roles, deadlines, completed/disputed exclusions, API isolation and cache policy.');})().catch(e=>{console.error(e);process.exitCode=1;});

const missingDispatch={...base,deliveryConfirmationStatus:'DISPUTED',incidents:[{stage:'DELIVERY',status:'AWAITING_OWNER',reason:'NOT_SHIPPED',acceptedAt:null,reportedDeliveryDate:null}]};
assert.equal(pendingTasks([missingDispatch],'owner',now).length,2);
assert(pendingTasks([missingDispatch],'owner',now).some(t=>t.id==='b:ship'));
for(const patch of [{shippingStatus:'SHIPPED'},{status:'CANCELLED'},{startDate:new Date(+now+8*86400000)},{incidents:[{...missingDispatch.incidents[0],reportedDeliveryDate:now}]},{incidents:[{...missingDispatch.incidents[0],status:'AGREEMENT_REACHED'}]}])assert(!pendingTasks([{...missingDispatch,...patch}],'owner',now).some(t=>t.id==='b:ship'));
assert(!pendingTasks([missingDispatch],'renter',now).some(t=>t.id==='b:ship'));
console.log('PASS late dispatch task stays alongside incident, and disappears after dispatch, arrival or agreement.');
