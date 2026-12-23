const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('node:assert/strict'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),cache={};let b,user,updates,mails;
function matches(record,where){return Object.entries(where).every(([key,value])=>{
 if(key==='OR')return value.some(q=>matches(record,q)); if(key==='AND')return value.every(q=>matches(record,q));
 if(key==='incidents')return value.none ? !record.incidents.some(i=>matches(i,value.none)) : record.incidents.some(i=>matches(i,value.some));
 if(value&&typeof value==='object'&&!(value instanceof Date))return 'in'in value?value.in.includes(record[key]):'notIn'in value?!value.notIn.includes(record[key]):'not'in value?record[key]!=value.not:'gt'in value?record[key]>value.gt:false;
 return record[key]===value;
});}
const prisma={booking:{findUnique:async()=>structuredClone(b),updateMany:async({where,data})=>{if(!matches(b,where))return{count:0};updates.push(data);Object.assign(b,data);return{count:1};}},bookingEvidencePhoto:{findMany:async()=>[]}};
function load(file){if(cache[file])return cache[file];const exports={};const req=id=>{
 if(id==='react/jsx-runtime')return{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})}; if(id==='react')return{Suspense:'Suspense'};
 if(id==='next/link')return{default:'Link'}; if(id==='next/navigation')return{notFound(){throw Error('Not found')},redirect(){throw Error('Redirect')}};
 if(id==='./renterCancellationDeadline')return load('app/lib/renterCancellationDeadline.ts');
 if(id.startsWith('./')||id.startsWith('../')||id.startsWith('@/app/bookings/'))return{default:id.split('/').at(-1),ApproveButton:'ApproveButton',openChatFromBookingAction(){}};
 if(id==='@/app/lib/auth')return{getSession:async()=>({user:{id:user}})};
 if(id==='@/app/lib/prisma')return{prisma}; if(id==='next-auth'||id==='next-auth/next')return{getServerSession:async()=>({user:{id:user}})};
 if(id==='@/auth.config')return{authConfig:{}}; if(id==='next/cache')return{revalidatePath(){}};
 if(id==='@/app/lib/mailer')return{sendMail:async m=>mails.push(m)};
 if(id==='@/app/lib/rentOnlySettlement')return{trySettleRentOnlyBooking:async()=>{assert(b.settlementCompletedAt)}};
 if(id==='@/app/lib/reviewInvitations')return{tryInviteBookingReview:async()=>{}};
 if(id==='@/app/components/IdentityBadge')return{default:'IdentityBadge'};
 if(id==='@prisma/client')return{Prisma:{AnyNull:Symbol.for('Prisma.AnyNull')}}; if(id.startsWith('@/'))return load(id.slice(2)+'.ts');throw Error(id);
 };vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,require:req,Date,FormData,console,process:{env:{APP_URL:'https://example.test'}}});return cache[file]=exports;}
const policy=load('app/lib/cancelledIncidentReturn.ts'),ship=load('app/bookings/[id]/_actions/updateReturnAction.ts').updateReturnAction,receive=load('app/bookings/[id]/_actions/confirmReturnAction.ts').confirmReturnAction;
function reset(){b={id:'b',bookingNumber:1,createdAt:new Date(),status:'CANCELLED',paymentStatus:'REFUNDED',depositCents:0,settlementCompletedAt:new Date(),incidents:[{stage:'DELIVERY',status:'RESOLVED',acceptedAt:new Date(),refundCents:6000}],renterId:'renter',ownerId:'owner',shippingStatus:'SHIPPED',deliveryConfirmationStatus:'DISPUTED',returnStatus:'PENDING',returnConfirmationStatus:'NOT_REQUESTED',returnShippedAt:null,startDate:new Date(),endDate:new Date(),listing:{title:'Item'},owner:{email:'owner@example.test'},renter:{name:'Renter'},rentRefundedCents:6000};user='renter';updates=[];mails=[];}
function form(){const f=new FormData();f.set('bookingId','b');f.set('returnStatus','SHIPPED');f.set('deliveryMethod','PERSONAL');return f;}
(async()=>{
 for (const [depositCents, expected] of [
  [0, 'Potwierdzenie odbioru zwrotu nie zmienia wcześniejszego rozliczenia najmu.'],
  [100, 'Po potwierdzeniu zwrotu będzie można rozliczyć kaucję.'],
 ]) {
  reset();
  Object.assign(b,{status:'CONFIRMED',paymentStatus:'PAID',shippingStatus:'DELIVERED',deliveryConfirmationStatus:'CONFIRMED',depositCents,incidents:[]});
  await ship(form());
  assert.equal(mails.length,1);
  assert(mails[0].html.includes(expected));
  assert(!mails[0].html.includes('Po potwierdzeniu zwrotu będzie można rozliczyć najem.'));
 }
 reset();assert(policy.canReturnCancelledIncidentBooking(b));assert(matches(b,policy.cancelledIncidentReturnWhere()));
 for(const patch of [{incidents:[]},{paymentStatus:'PAID'},{depositCents:100},{settlementCompletedAt:null},{incidents:[{stage:'DELIVERY',status:'AGREEMENT_REACHED',acceptedAt:new Date(),refundCents:6000}]}]){reset();Object.assign(b,patch);assert(!policy.canReturnCancelledIncidentBooking(b));await assert.rejects(ship(form()));assert.equal(updates.length,0);}
 reset();user='owner';await assert.rejects(ship(form()));user='renter';await ship(form());assert.equal(b.returnStatus,'SHIPPED');assert.equal(b.returnCarrier,'Odbiór osobisty');assert.equal(b.returnConfirmationStatus,'AWAITING_CONFIRMATION');assert.equal(mails.length,1);
 await assert.rejects(ship(form()));await assert.rejects(receive(form()));user='owner';await receive(form());assert.equal(b.returnConfirmationStatus,'CONFIRMED');await assert.rejects(receive(form()));
 assert.equal(b.returnReceiptActorId,'owner');assert.equal(b.returnReceiptMethod,'MANUAL');
 assert.equal(b.paymentStatus,'REFUNDED');assert.equal(b.rentRefundedCents,6000);assert(updates.every(update=>Object.keys(update).every(key=>key.startsWith('return'))));
 const Page=load('app/bookings/[id]/page.tsx').default;
 const nodes=node=>Array.isArray(node)?node.flatMap(nodes):node&&typeof node==='object'?[node,...nodes(node.props?.children)]:[];
 reset();let tree=nodes(await Page({params:Promise.resolve({id:'b'})}));
 assert(tree.some(n=>n.type==='ReturnForm'));assert(tree.some(n=>n.type==='ReturnSection'&&n.props.defaultOpen));assert(!tree.some(n=>n.props?.id==='delivery-section'));
 b.incidents[0].reason='NOT_RECEIVED';b.incidents[0].reportedDeliveryDate=null;
 assert(!matches(b,policy.cancelledIncidentReturnWhere()));
 await assert.rejects(ship(form()));assert.equal(updates.length,0);
 tree=nodes(await Page({params:Promise.resolve({id:'b'})}));
 assert(!tree.some(n=>n.type==='ReturnForm'||n.type==='ReturnSection'));
 b.incidents[0].reportedDeliveryDate=new Date('2026-11-28T00:00:00Z');
 assert(matches(b,policy.cancelledIncidentReturnWhere()));
 tree=nodes(await Page({params:Promise.resolve({id:'b'})}));
 assert(tree.some(n=>n.type==='ReturnForm'));
 user='owner';b.returnStatus='SHIPPED';b.returnConfirmationStatus='AWAITING_CONFIRMATION';tree=nodes(await Page({params:Promise.resolve({id:'b'})}));
 assert(tree.some(n=>n.type==='ReceiptActions'&&n.props.stage==='RETURN'));assert(!tree.some(n=>n.type==='ReturnForm'));
 reset();b.incidents=[];b.rentAmountCents=6000;b.platformFeeCents=900;b.ownerPayoutCents=5100;
 tree=nodes(await Page({params:Promise.resolve({id:'b'})}));assert(!tree.some(n=>n.type==='ReturnSection'));
 const refundSummary=tree.find(n=>n.props?.id==='rent-settlement-section');
 const labels=nodes(refundSummary).filter(n=>n.type==='dt').map(n=>n.props.children);
 assert(labels.includes('Pierwotny koszt najmu'));assert(labels.includes('Koszt najmu po zwrocie'));
 assert(!labels.includes('Prowizja MojaSzafa po zwrocie'));
 user='owner';tree=nodes(await Page({params:Promise.resolve({id:'b'})}));
 const ownerRows=nodes(tree.find(n=>n.props?.id==='rent-settlement-section'));
 assert(ownerRows.some(n=>n.type==='dt'&&n.props.children==='Pierwotne wynagrodzenie właściciela'));
 assert(ownerRows.some(n=>n.type==='dt'&&n.props.children==='Wynagrodzenie właściciela po zwrocie'));
 reset();Object.assign(b,{status:'CONFIRMED',paymentStatus:'PAID',rentRefundedCents:0,settlementCompletedAt:null,
  deliveryConfirmationStatus:'AWAITING_CONFIRMATION',incidents:[]});
 tree=nodes(await Page({params:Promise.resolve({id:'b'})}));
 assert(tree.some(n=>n.type==='ReceiptActions'&&n.props.stage==='DELIVERY'));
 b.carrier='Odbiór osobisty';
 tree=nodes(await Page({params:Promise.resolve({id:'b'})}));
 assert(tree.some(n=>n.type==='PersonalHandoverPin'&&n.props.stage==='DELIVERY'&&n.props.role==='receiver'&&!('pin'in n.props)));
 user='owner';
 tree=nodes(await Page({params:Promise.resolve({id:'b'})}));
 assert(tree.some(n=>n.type==='PersonalHandoverPin'&&n.props.stage==='DELIVERY'&&n.props.role==='sender'&&!('pin'in n.props)));
 user='renter';
 b.incidents=[{stage:'DELIVERY',status:'AWAITING_OWNER',reason:'LATE_DELIVERY'}];
 tree=nodes(await Page({params:Promise.resolve({id:'b'})}));
 assert(!tree.some(n=>n.type==='PersonalHandoverPin'));
 assert(!tree.some(n=>n.type==='ReceiptActions'&&n.props.stage==='DELIVERY'));
 assert(tree.some(n=>n.props?.children==='Zgłoszenie dostawy w toku'));
 b.incidents[0].status='AGREEMENT_REACHED';b.deliveryConfirmationStatus='CONFIRMED';b.shippingStatus='DELIVERED';
 user='owner';tree=nodes(await Page({params:Promise.resolve({id:'b'})}));
 assert(!tree.some(n=>n.type==='RentOnlySettlementButton'));
 b.incidents[0].status='RESOLVED';b.returnConfirmationStatus='CONFIRMED';b.settlementCompletedAt=new Date();
 b.incidents[0].reportedDeliveryDate=new Date('2026-11-20T00:00:00Z');
 b.incidents[0].acceptedAt=b.deliveryConfirmedAt=new Date('2026-11-27T11:19:04Z');
 tree=nodes(await Page({params:Promise.resolve({id:'b'})}));
 assert(tree.some(n=>String(n.props?.children).includes('Data odbioru podana przez najemcę: ,20.11.2026')));
 assert(tree.some(n=>String(n.props?.children).includes('Data akceptacji porozumienia: ,27.11.2026')));
 assert(tree.some(n=>n.props?.children==='Zakończona'));
 b.incidents[0].status='AWAITING_OWNER';
 tree=nodes(await Page({params:Promise.resolve({id:'b'})}));
 assert(!tree.some(n=>n.props?.children==='Zakończona'));
 b.incidents=[{stage:'RETURN',status:'AWAITING_RENTER',reason:'RETURN_NOT_RECEIVED'}];
 b.returnStatus='SHIPPED';b.returnConfirmationStatus='AWAITING_CONFIRMATION';
 b.returnCarrier='Odbiór osobisty';
 tree=nodes(await Page({params:Promise.resolve({id:'b'})}));
 assert(!tree.some(n=>n.type==='ReceiptActions'&&n.props.stage==='RETURN'));
 assert(tree.some(n=>n.props?.href==='#incident-return'));
 await assert.rejects(receive(form()));
 b.incidents=[];
 tree=nodes(await Page({params:Promise.resolve({id:'b'})}));
 assert(tree.some(n=>n.type==='PersonalHandoverPin'&&n.props.stage==='RETURN'&&n.props.role==='receiver'));
 user='renter';
 b.owner.phoneVerifiedAt=new Date();
 for(const [phone,verified] of [[null,false],['123',false],['+48123456789',true]]){
  b.owner.phone=phone;
  tree=nodes(await Page({params:Promise.resolve({id:'b'})}));
  assert.equal(tree.find(n=>n.type==='BookingNextAction').props.ownerPhoneVerified,verified);
  assert.equal(tree.some(n=>n.props?.href==='tel:+48123456789'),verified);
  assert.equal(tree.some(n=>Array.isArray(n.props?.children)&&n.props.children.includes('brak zweryfikowanego numeru')),!verified);
 }
 console.log('Cancelled incident return checks passed: accepted-refunded gate, roles, record shipment, confirm receipt, no financial changes.');
})().catch(e=>{console.error(e);process.exitCode=1});
