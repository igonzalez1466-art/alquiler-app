const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('node:assert/strict'),ts=require('typescript');
const root=path.resolve(__dirname,'..');
const env={APP_URL:'https://stagingmojaszafa.eu',STRIPE_IDENTITY_MODE:'test',STRIPE_IDENTITY_ENABLED:'true',STRIPE_IDENTITY_SECRET_KEY:'sk_test_fake',STRIPE_SECRET_KEY:'sk_test_fake',STRIPE_WEBHOOK_SECRET:'whsec_fake'};
const verified=()=>({identityStatus:'verified',identityLivemode:false,identityVerifiedAt:new Date(),phoneVerifiedAt:new Date(),phone:"+48123456789",email:null});
const users={owner:verified(),renter:verified()};let current='renter',created=0,uploads=0,intents=0,mail=0,listingData;
const listings={item:{id:'item',title:'Test',userId:'owner',metodoEnvio:'RECOGIDA_LOCAL',pricePerDay:10,minimumRentalDays:3,fianza:null,available:true,isDraft:false,images:[{},{},{}],createdAt:new Date(),_count:{images:3}}};
const booking={id:'booking',ownerId:'owner',renterId:'renter',listingId:'item',status:'AWAITING_PAYMENT',paymentStatus:'PENDING',paidAt:null,paymentDueAt:new Date(Date.now()+600000),rentAmountCents:3000,depositCents:0};
const matchesState=(row,key,filter)=>filter===undefined || (filter===null ? !row[key] : filter.not===null ? !!row[key] : row[key]===filter);
function matchesListing(row,where) {
 return row && matchesState(row,'moderationBlockedAt',where.moderationBlockedAt) &&
  (!where.user || matchesState(users[row.userId],'marketplaceSuspendedAt',where.user.marketplaceSuspendedAt));
}
const prisma={
 user:{findUnique:async({where})=>users[where.id]??null,findFirst:async()=>null,
  updateMany:async({where,data})=>{const row=users[where.id];if(row?.role===where.role && matchesState(row,'marketplaceSuspendedAt',where.marketplaceSuspendedAt))Object.assign(row,data);},
  updateManyAndReturn:async({where,data})=>{const row=users[where.id];if(row?.role===where.role && matchesState(row,'marketplaceSuspendedAt',where.marketplaceSuspendedAt)){Object.assign(row,data);return [{email:row.email}];}return [];}},
 listing:{findUnique:async({where})=>matchesListing(listings[where.id],where)?{...listings[where.id],user:users.owner}:null,create:async({data})=>{created++;listingData=data;return {id:'new',title:data.title};},update:async({where,data})=>Object.assign(listings[where.id],data),
  updateMany:async({where,data})=>{if(matchesListing(listings[where.id],where))Object.assign(listings[where.id],data);},
  findMany:async({where})=>Object.values(listings).filter(l=>matchesListing(l,where)&&(where.userId===undefined||l.userId===where.userId)&&(where.isDraft===undefined||l.isDraft===where.isDraft)&&(where.available===undefined||l.available===where.available))},
 booking:{findUnique:async()=>booking,findFirst:async()=>null,findMany:async()=>[],update:async({data})=>Object.assign(booking,data),create:async()=>{throw Error('Unexpected booking write');}},
 review:{aggregate:async()=>({_avg:{rating:0},_count:{rating:0}})},
 conversation:{findUnique:async()=>null,create:async()=>{throw Error('Unexpected chat write');}},
 $queryRaw:async(parts,ids)=>parts.join('').includes('FOR SHARE') ? ids.values.map(id=>users[id]).filter(Boolean) : [],
};prisma.$transaction=async fn=>fn(prisma);
const mockIntent={id:'pi_test',livemode:false,client_secret:'test',amount:3000,currency:'pln',metadata:{bookingId:'booking'},status:'requires_payment_method'};
let retrieved=0;
class Stripe {constructor(){this.accounts={retrieve:async()=>({id:'acct_fake'})};this.paymentIntents={create:async()=>{intents++;return mockIntent;},retrieve:async id=>{retrieved++;assert.equal(id,mockIntent.id);return mockIntent;}};}}
function redirect(url){throw Object.assign(new Error('Redirect'),{redirect:url});}
const jsx=(type,props)=>({type,props});const cache={};
function load(file){if(cache[file])return cache[file];const exports={};const code=ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 const req=id=>{
  if(id==='@/app/lib/prisma')return {prisma};
  if(id==='@/app/lib/identityVerification')return {publicIdentityVerified:u=>u.identityStatus==='verified'&&u.identityLivemode===true&&!!u.identityVerifiedAt};
  if(id==='@/app/lib/auth')return {getSession:async()=>current?{user:{id:current}}:null};
  if(id==='next-auth/next'||id==='next-auth')return {getServerSession:async()=>current?{user:{id:current}}:null};
  if(id==='@/auth.config')return {authConfig:{}};
  if(id==='next/navigation')return {redirect,notFound:()=>{throw Object.assign(new Error('Not found'),{notFound:true});}};
  if(id==='next/cache')return {revalidatePath:()=>{}};
  if(id==='next/server')return require(id);
  if(id==='react/jsx-runtime')return {jsx,jsxs:jsx};
  if(id==='stripe')return Stripe;
  if(id==='@vercel/blob')return {put:async()=>{uploads++;return {url:'https://example.test/photo.jpg'};}};
  if(id==='@/app/lib/mailer')return {sendMail:async()=>{mail++;}};
  if(id==='@/app/lib/features')return {DEPOSITS_ENABLED:false};
  if(id==='@/app/lib/bookingRestrictions')return {assertBookingAccountsAvailable:async()=>{}};
  if(id.startsWith('@/app/lib/'))return load(id.slice(2)+'.ts');
  if(id==='@/app/listing/actions')return load('app/listing/actions.ts');
  if(id==='../_lib/requireAdmin') return { withAdminWrite: async fn => {
    if (current !== 'admin') redirect('/');
    return fn(prisma, 'admin');
  } };
  if(id==='./locationValidation')return load('app/listing/new/locationValidation.ts');
  if(id==='./listingValidation'||id==='./uploadListingPhotos')return load('app/listing/new/'+id.slice(2)+'.ts');
  if(id==='./_components/BookingForm'||id==='./PublishForm')return Object.assign(()=>{}, {PublishButton:()=>{}});
  if(id.startsWith('.')||id.startsWith('@/app/components/')||id==='next/link'||id==='next/image')return Object.assign(()=>{}, {ListingFieldError:()=>{},toggleListingAvailable:()=>{}});
  return require(id);
 };vm.runInNewContext(code,{exports,require:req,process:{env},console,Date,URL,URLSearchParams,Response,Request,File,FormData,Set,Number,Promise});return cache[file]=exports;
}
function findAction(node){if(!node||typeof node!=='object')return null;if(typeof node.props?.action==='function')return node.props.action;for(const n of [node.props?.children].flat(Infinity)){const result=findAction(n);if(result)return result;}return null;}
function findProps(node,key){if(!node||typeof node!=='object')return null;if(node.props&&key in node.props)return node.props[key];for(const n of [node.props?.children].flat(Infinity)){const found=findProps(n,key);if(found)return found;}return null;}
function hasText(node,value){return node===value||(Array.isArray(node)?node.some(child=>hasText(child,value)):!!node&&typeof node==='object'&&hasText(node.props?.children,value));}
function descendants(node) {
 if (Array.isArray(node)) return node.flatMap(descendants);
 if (node && typeof node === 'object') return [node, ...descendants(node.props?.children)];
 return [];
}
async function redirected(task,target){await assert.rejects(task,error=>error.redirect===target);}
function form(intent='publish'){const f=new FormData();for(const[k,v]of Object.entries({intent,title:'Test',description:'Opis',pricePerDay:'10',minimumRentalDays:'3',city:'Kraków',lat:'50',lng:'20',gender:'WOMAN',garmentType:'VESTIDO',size:'M',color:'CZARNY',material:'BAWELNA',estado:'NUEVO',metodoEnvio:'RECOGIDA_LOCAL'}))f.set(k,v);for(let i=0;i<3;i++)f.append('photos',new File(['photo'],'photo.jpg',{type:'image/jpeg'}));return f;}
(async()=>{
 const gate=load('app/lib/identityRequirement.ts');
 const declaration=load('app/lib/privateListerDeclaration.ts');
 const terms=load('app/lib/listingTerms.ts');
 const termsField=terms.LISTING_TERMS_FIELD;
 const termsVersion=terms.LISTING_TERMS_VERSION;
 const declarationField=declaration.PRIVATE_LISTER_DECLARATION_FIELD;
 const declarationVersion=declaration.PRIVATE_LISTER_DECLARATION_VERSION;
 assert.equal(gate.hasRequiredIdentity(users.owner),true);
 for(const status of ['unverified','requires_input','processing','canceled','redacted'])assert.equal(gate.hasRequiredIdentity({...verified(),identityStatus:status}),false);
 assert.equal(gate.hasRequiredIdentity({...verified(),identityVerifiedAt:null}),false);
 for(const url of ['https://mojaszafa.eu','https://stagingmojaszafa.eu.evil.test','http://stagingmojaszafa.eu','invalid']){env.APP_URL=url;assert.equal(gate.hasRequiredIdentity(verified()),false);}
 env.APP_URL='https://stagingmojaszafa.eu';env.STRIPE_IDENTITY_MODE='live';assert.equal(gate.hasRequiredIdentity(verified()),false);assert.equal(gate.hasRequiredIdentity({...verified(),identityLivemode:true}),true);env.STRIPE_IDENTITY_MODE='test';
 for(const url of ['//evil.test','https://evil.test','/\\evil.test','/admin','/listing/new?next=https://evil.test'])assert.equal(gate.safeIdentityReturn(url),null);
 assert.equal(gate.safeIdentityReturn('/bookings/booking/pay'),'/bookings/booking/pay');
 current='owner';users.owner.identityStatus='unverified';
 const newPage=load('app/listing/new/page.tsx').default;const publish=findAction(await newPage({searchParams:Promise.resolve({})}));assert.ok(publish);
 const denied=await publish(form());assert.ok(denied.error);assert.match(denied.verifyUrl,/#tozsamosc/);assert.equal(created,0);assert.equal(uploads,0);
 users.owner.phoneVerifiedAt=null;
 await redirected(()=>publish(form('draft')),'/listing/new');assert.equal(created,1);assert.equal(listingData.isDraft,true);assert.equal(listingData.available,false);assert.equal(uploads,3);assert.equal(mail,0);
 assert.equal(listingData.privateListerDeclaredAt,undefined);
 assert.equal(listingData.listingTermsAcceptedAt,undefined);
 const api=load('app/api/listings/route.ts');const response=await api.POST(new Request('https://app/api/listings',{method:'POST',body:JSON.stringify({title:'Test',pricePerDay:10,isDraft:false})}));assert.equal(response.status,403);assert.equal((await response.json()).code,'IDENTITY_REQUIRED');assert.equal(created,1);
 const actions=load('app/listing/actions.ts');const toggle=new FormData();toggle.set('listingId','item');toggle.set('availabilityIntent','activate');listings.item.available=false;
 await redirected(()=>actions.toggleListingAvailable(toggle),gate.accountIdentityUrl('/listing/item'));assert.equal(listings.item.available,false);
 users.owner=verified();listings.item.isDraft=true;
 await redirected(()=>actions.toggleListingAvailable(toggle),'/listing/item?availability=declaration-required');
 assert.equal(listings.item.available,false);assert.equal(listings.item.privateListerDeclaredAt,undefined);
 toggle.set(declarationField,declarationVersion);
 await redirected(()=>actions.toggleListingAvailable(toggle),'/listing/item?availability=terms-required');
 toggle.set(termsField,'superseded');
 await redirected(()=>actions.toggleListingAvailable(toggle),'/listing/item?availability=terms-required');
 assert.equal(listings.item.available,false);
 toggle.set(termsField,termsVersion);
 current='renter';await assert.rejects(()=>actions.toggleListingAvailable(toggle),/Brak uprawnień/);
 current='owner';users.owner.phoneVerifiedAt=null;
 await redirected(()=>actions.toggleListingAvailable(toggle),'/account?returnTo=%2Flisting%2Fitem#telefon');
 assert.equal(listings.item.isDraft,true);assert.equal(listings.item.available,false);
 assert.equal(listings.item.listingTermsAcceptedAt,undefined);
 users.owner=verified();
 listings.item.description='qa at example dot invalid';
 await redirected(()=>actions.toggleListingAvailable(toggle),'/listing/item?availability=contact-required');
 assert.equal(listings.item.available,false);
 listings.item.description='Opis';
 await redirected(()=>actions.toggleListingAvailable(toggle),'/listing/item?availability=active');
 assert.equal(listings.item.isDraft,false);assert.equal(listings.item.available,true);
 assert.equal(listings.item.privateListerDeclaredById,'owner');assert.equal(listings.item.privateListerDeclarationVersion,declarationVersion);
 assert.equal(listings.item.listingTermsAcceptedById,'owner');
 assert.equal(listings.item.listingTermsAcceptedVersion,termsVersion);
 const firstTermsAcceptedAt=listings.item.listingTermsAcceptedAt;
 const firstAcceptedAt=listings.item.privateListerDeclaredAt;
 const adminToggle=load('app/admin/listings/actions.ts').adminToggleListingAvailable;
 const adminForm=new FormData();adminForm.set('listingId','item');adminForm.set('next','true');
 current='admin';
 await assert.rejects(()=>adminToggle(adminForm),e=>e.message===declaration.PRIVATE_LISTER_DECLARATION_REQUIRED);
 current='owner';
 assert.equal(listings.item.privateListerDeclaredAt,firstAcceptedAt);
 users.owner.identityStatus='unverified';toggle.set('availabilityIntent','deactivate');toggle.delete(declarationField);
 await redirected(()=>actions.toggleListingAvailable(toggle),'/listing/item?availability=inactive');assert.equal(listings.item.available,false);
 const ownerDetail=load('app/listing/[id]/page.tsx').default;
 const detail=availability=>ownerDetail({params:Promise.resolve({id:'item'}),searchParams:Promise.resolve({availability})});
 assert.ok(hasText(await detail('inactive'),'Ogłoszenie zostało dezaktywowane.'));
 assert.ok(!hasText(await detail('active'),'Ogłoszenie zostało aktywowane.'));
 users.owner=verified();
 toggle.set('availabilityIntent','activate');
 await redirected(()=>actions.toggleListingAvailable(toggle),'/listing/item?availability=declaration-required');
 assert.equal(listings.item.available,false);
 assert.equal(listings.item.privateListerDeclaredAt,firstAcceptedAt);
 toggle.set(declarationField,declarationVersion);
 users.owner.phone='123456789';
 await redirected(()=>actions.toggleListingAvailable(toggle),'/account?returnTo=%2Flisting%2Fitem#telefon');
 assert.equal(listings.item.available,false);assert.equal(listings.item.listingTermsAcceptedAt,firstTermsAcceptedAt);
 users.owner=verified();
 listings.item.description='qa at example dot invalid';
 await redirected(()=>actions.toggleListingAvailable(toggle),'/listing/item?availability=contact-required');
 assert.equal(listings.item.available,false);
 listings.item.description='Opis';
 await redirected(()=>actions.toggleListingAvailable(toggle),'/listing/item?availability=active');
 assert.ok(listings.item.privateListerDeclaredAt instanceof Date);
 assert.notEqual(listings.item.privateListerDeclaredAt,firstAcceptedAt);
 assert.notEqual(listings.item.listingTermsAcceptedAt,firstTermsAcceptedAt);
 users.owner.identityStatus='unverified';
 listings.item.available=true;listings.item.isDraft=true;current='renter';
 const search=load('app/listing/page.tsx').default;
 for(const tab of ['all','invalid','my']){const ui=await search({searchParams:Promise.resolve({tab})});assert.equal(findProps(ui,'listings').length,0);assert.equal(findProps(ui,'markers').length,0);}
 current='owner';assert.equal(findProps(await search({searchParams:Promise.resolve({tab:'my'})}),'listings').length,1);current='renter';
 const page=load('app/listing/[id]/page.tsx');await assert.rejects(()=>page.default({params:Promise.resolve({id:'item'})}),e=>e.notFound===true);const meta=await page.generateMetadata({params:Promise.resolve({id:'item'})});assert.equal(meta.title,'Ogłoszenie');assert.equal(meta.description,undefined);
 listings.item.isDraft=false;
 const bookingActions=load('app/listing/[id]/actions.ts');const requestForm=new FormData();requestForm.set('listingId','item');requestForm.set('startDate','2099-12-01');requestForm.set('endDate','2099-12-03');
 users.renter.identityStatus='unverified';await redirected(()=>bookingActions.createBookingAction(requestForm),gate.accountIdentityUrl('/listing/item'));
 users.renter=verified();await redirected(()=>bookingActions.createBookingAction(requestForm),'/listing/item?blad=tozsamosc-wlasciciela');
 const legacy=load('app/bookings/actions.ts');await assert.rejects(()=>legacy.createBookingAction({listingId:'item',startDate:'2099-12-01',endDate:'2099-12-03'}),e=>e.message===gate.OWNER_IDENTITY_REQUIRED_MESSAGE);
 const legacyInput={listingId:'item',startDate:'2099-12-01',endDate:'2099-12-03'};
 Object.assign(listings.item,{privateListerDeclaredAt:null,privateListerDeclaredById:null,privateListerDeclarationVersion:null});
 const payment=load('app/api/stripe/create-intents/route.ts');const pay=()=>payment.POST(new Request('https://app/api/stripe/create-intents',{method:'POST',body:JSON.stringify({bookingId:'booking',identityStatus:'verified'})}));
 users.renter.identityStatus='unverified';let res=await pay();assert.equal(res.status,403);assert.equal((await res.json()).code,'IDENTITY_REQUIRED');assert.equal(intents,0);
 users.renter=verified();res=await pay();assert.equal(res.status,403);assert.equal((await res.json()).code,'OWNER_IDENTITY_REQUIRED');assert.equal(intents,0);
 users.owner=verified();
 users.owner.phone=null;users.renter.phone=null;
 res=await pay();assert.equal(res.status,200,'An existing booking can pay with both phones pending');assert.equal(intents,1);
 await redirected(()=>bookingActions.createBookingAction(requestForm),'/account?returnTo=%2Flisting%2Fitem#telefon');
 await assert.rejects(()=>legacy.createBookingAction({listingId:'item',startDate:'2099-12-01',endDate:'2099-12-03'}),/zweryfikuj numer telefonu/);
 users.owner=verified();users.renter=verified();
 await redirected(()=>bookingActions.createBookingAction(requestForm),'/listing/item?blad=oswiadczenie-wlasciciela');
 await assert.rejects(()=>legacy.createBookingAction(legacyInput),e=>e.message===declaration.PRIVATE_LISTER_BOOKING_BLOCKED);
 const ownerLabel='Właściciel: osoba prywatna — na podstawie oświadczenia';
 assert.equal(hasText(await detail(undefined),ownerLabel),false);
 current='owner';toggle.set('availabilityIntent','declare');toggle.delete(declarationField);
 await redirected(()=>actions.toggleListingAvailable(toggle),'/listing/item?availability=declaration-required');
 toggle.set(declarationField,declarationVersion);
 await redirected(()=>actions.toggleListingAvailable(toggle),'/listing/item?availability=declared');
 assert.equal(listings.item.available,true);assert.equal(listings.item.privateListerDeclaredById,'owner');
 current='renter';
 const renterDetail=await detail(undefined);
 assert.equal(hasText(renterDetail,ownerLabel),true);
 const anchor='czyszczenie-zwykle-zuzycie-i-uszkodzenia';
 const renterNodes=descendants(renterDetail);
 const noticeLink=renterNodes.findIndex(node=>node.props?.href===`/regulamin#${anchor}`);
 const bookingForm=renterNodes.findIndex(node=>node.props?.occupiedRanges);
 assert.ok(noticeLink>=0 && bookingForm>noticeLink);
 assert.equal(renterNodes[noticeLink].props.children,'Zasady czyszczenia i zwrotu');
 current='owner';
 assert.ok(!descendants(await detail(undefined)).some(node=>node.props?.href===`/regulamin#${anchor}`));
 const regulaminPage=load('app/regulamin/page.tsx').default();
 const heading=descendants(regulaminPage).find(node=>node.props?.id===anchor);
 assert.equal(heading?.type,'h3');
 assert.equal(heading.props.children,'Czyszczenie, zwykłe zużycie i uszkodzenia');
 current='renter';
 const findListing=prisma.listing.findUnique;
 let lockedReads=0;
 prisma.$transaction=async fn=>fn({...prisma,$queryRaw:async parts=>{assert.match(parts.join(''),/FOR UPDATE/);lockedReads++;},
   listing:{...prisma.listing,findUnique:async query=>({...await findListing(query),privateListerDeclaredById:'other'})}});
 await redirected(()=>bookingActions.createBookingAction(requestForm),'/listing/item?blad=oswiadczenie-wlasciciela');
 await assert.rejects(()=>legacy.createBookingAction(legacyInput),e=>e.message===declaration.PRIVATE_LISTER_BOOKING_BLOCKED);
 assert.equal(lockedReads,2);
 prisma.$transaction=async fn=>fn(prisma);
 prisma.listing.findUnique=async query=>{
   const found=await findListing(query);
   return query.select?.pricePerDay && !query.select?.title ? {...found,pricePerDay:20} : found;
 };
 await redirected(()=>bookingActions.createBookingAction(requestForm),'/listing/item?blad=ogloszenie-zmienione');
 await assert.rejects(()=>legacy.createBookingAction({listingId:'item',startDate:'2099-12-01',endDate:'2099-12-03'}),/Warunki ogłoszenia się zmieniły/);
 prisma.listing.findUnique=findListing;
 listings.item.pricePerDay=20;
 listings.item.minimumRentalDays=5;
 await redirected(()=>bookingActions.createBookingAction(requestForm),'/listing/item?blad=zbyt-krotki-okres');
 requestForm.set('endDate','2099-12-05');
 let newBooking;
 prisma.booking.create=async({data})=>{newBooking=data;return {...data,id:'new-booking',bookingNumber:42,listing:{user:users.owner},renter:users.renter};};
 prisma.conversation.create=async()=>{};
 await redirected(()=>bookingActions.createBookingAction(requestForm),'/bookings/new-booking');
 assert.equal(newBooking.pricePerDayCents,2000);
 assert.equal(newBooking.rentAmountCents,10000);
 assert.equal((await legacy.createBookingAction({...legacyInput,endDate:'2099-12-05'})).bookingId,'new-booking');
 const datesPolicy=load('app/lib/bookingShippingBuffer.ts');
 const today=load('app/lib/rentalCalendarDate.ts').warsawCalendarDate(new Date());
 const date=offset=>datesPolicy.shiftBookingDay(today,offset);
 const send=(startOffset, method, exception=false)=>{
   const form=new FormData();
   for(const [key,value] of Object.entries({listingId:'item',startDate:date(startOffset),endDate:date(startOffset+4),agreedDeliveryMethod:method,deliveryExceptionRequested:String(exception)}))form.set(key,value);
   return form;
 };
 const input=(startOffset,method,exception=false)=>({listingId:'item',startDate:date(startOffset),endDate:date(startOffset+4),agreedDeliveryMethod:method,deliveryExceptionRequested:exception});
 for(const [policy,method,exception,first] of [
   ['RECOGIDA_LOCAL','PERSONAL',false,0],['RECOGIDA_LOCAL','INPOST',true,2],
   ['MENSAJERIA','INPOST',false,2],['MENSAJERIA','PERSONAL',true,0],
   ['BOTH','PERSONAL',false,0],['BOTH','INPOST',false,2]
 ]){
   listings.item.metodoEnvio=policy;
   for(let offset=-1;offset<first;offset++){
     newBooking=null;
     await redirected(()=>bookingActions.createBookingAction(send(offset,method,exception)),'/listing/item?blad=termin-za-wczesny');
     await assert.rejects(()=>legacy.createBookingAction(input(offset,method,exception)),/Wybierz termin zgodny/);
     assert.equal(newBooking,null);
   }
   await redirected(()=>bookingActions.createBookingAction(send(first,method,exception)),'/bookings/new-booking');
   assert.equal(newBooking.agreedDeliveryMethod,method);
   assert.equal(newBooking.deliveryExceptionRequested,exception);
   assert.equal((await legacy.createBookingAction(input(first,method,exception))).bookingId,'new-booking');
   assert.equal(newBooking.agreedDeliveryMethod,method);
 }
 listings.item.metodoEnvio='RECOGIDA_LOCAL';
 current='owner';
 const post=body=>api.POST(new Request('https://app/api/listings',{method:'POST',body:JSON.stringify(body)}));
 const apiListing={title:'Test',pricePerDay:10,estado:'USADO',metodoEnvio:'RECOGIDA_LOCAL'};
 for(const version of [undefined,'2025-01-01']){
   res=await post({...apiListing,privateListerDeclarationVersion:version,privateListerDeclaredById:'owner'});
   assert.equal(res.status,400);assert.equal((await res.json()).code,'PRIVATE_LISTER_DECLARATION_REQUIRED');
 }
 for(const value of [undefined,'superseded']){
   res=await post({...apiListing,[declarationField]:declarationVersion,[termsField]:value});
   assert.equal(res.status,400);assert.equal((await res.json()).code,'LISTING_TERMS_REQUIRED');
 }
 const writesBeforePhoneCheck=created;
 for(const invalidPhone of [{phone:null},{phoneVerifiedAt:null},{phone:'123456789'}]){
   users.owner={...verified(),...invalidPhone};
   res=await post({...apiListing,[declarationField]:declarationVersion,[termsField]:termsVersion,phoneVerifiedAt:new Date()});
   assert.equal(res.status,403);
   assert.equal((await res.json()).code,'PHONE_VERIFICATION_REQUIRED');
   assert.equal(created,writesBeforePhoneCheck);
 }
 users.owner=verified();
 res=await post({...apiListing,[declarationField]:declarationVersion,[termsField]:termsVersion,privateListerDeclaredById:'other',privateListerDeclaredAt:'2020-01-01',listingTermsAcceptedById:'other',listingTermsAcceptedAt:'2020-01-01'});
 assert.equal(listingData.listingTermsAcceptedById,'owner');
 assert.equal(listingData.listingTermsAcceptedVersion,termsVersion);
 assert.notEqual(listingData.listingTermsAcceptedAt.toISOString().slice(0,10),'2020-01-01');
 assert.equal(res.status,200);assert.equal(listingData.privateListerDeclaredById,'owner');assert.notEqual(listingData.privateListerDeclaredAt.toISOString().slice(0,10),'2020-01-01');
 users.owner.phoneVerifiedAt=null;
 res=await post({...apiListing,isDraft:true,available:true,[declarationField]:declarationVersion});
 assert.equal(res.status,200);assert.equal(listingData.available,false);assert.equal(listingData.privateListerDeclaredAt,undefined);
 const legacyPublish=form();await assert.rejects(()=>actions.createListing(legacyPublish),e=>e.message===declaration.PRIVATE_LISTER_DECLARATION_REQUIRED);
 legacyPublish.set(declarationField,declarationVersion);
 await assert.rejects(()=>actions.createListing(legacyPublish),e=>e.message===terms.LISTING_TERMS_REQUIRED);
 legacyPublish.set(termsField,termsVersion);
 await redirected(()=>actions.createListing(legacyPublish),'/account?returnTo=%2Flisting%2Fnew#telefon');
 users.owner=verified();
 await redirected(()=>actions.createListing(legacyPublish),'/listing');assert.equal(listingData.privateListerDeclaredById,'owner');

 // Verified users retain their verification when an invitation is withdrawn.
 toggle.set('availabilityIntent','activate');
 const pilot=load('app/lib/verificationPilot.ts');
 const originalEnv={...env}, originalBooking={...booking}, originalListing={...listings.item};
 const db='postgresql://test.invalid/pilot';
 Object.assign(env,{VERCEL_ENV:'production',APP_URL:'https://mojaszafa.com',STRIPE_IDENTITY_MODE:'live',
   VERCEL_GIT_COMMIT_REF:'main',DATABASE_URL:db,STRIPE_LIVE_EVENTS_ENABLED:'true',STRIPE_SECRET_KEY:'sk_live_fake',
   STRIPE_LIVE_PLATFORM_ACCOUNT_ID:'acct_fake',STRIPE_LIVE_DATABASE_URL_SHA256:require('node:crypto').createHash('sha256').update(db).digest('hex')});
 mockIntent.livemode=true;
 users.owner.identityLivemode=true;
 users.renter.identityLivemode=true;
 assert(gate.hasRequiredIdentity(users.owner)&&gate.hasRequiredIdentity(users.renter));
 const pilotPublish=findAction(await newPage({searchParams:Promise.resolve({})}));
 const cases=[
   [' owner, renter ',true,true], ['owner',true,false], ['renter',false,true],
   ['other',false,false], [' , ',false,false], [undefined,false,false],
 ];
 for(const [ids,ownerInvited,renterInvited] of cases){
   if(ids===undefined) delete env.PROD_VERIFICATION_PILOT_USER_IDS;
   else env.PROD_VERIFICATION_PILOT_USER_IDS=ids;
   const both=ownerInvited&&renterInvited;
   assert.equal(pilot.canStartVerification('owner'),ownerInvited);
   assert.equal(pilot.canStartVerification('renter'),renterInvited);
   current='owner';
   const before=created;
   listings.item.available=false;
   await redirected(()=>actions.toggleListingAvailable(toggle),'/listing/item?availability='+(ownerInvited?'active':'pilot'));
   assert.equal(listings.item.available,ownerInvited);
   const apiResponse=await post({...apiListing,[declarationField]:declarationVersion,[termsField]:termsVersion});
   assert.equal(apiResponse.status,ownerInvited?200:403);
   if(ownerInvited){
     await redirected(()=>actions.createListing(legacyPublish),'/listing');
     await redirected(()=>pilotPublish(legacyPublish),'/listing?ok=1');
   }else{
     assert.equal((await apiResponse.json()).code,'PILOT_INVITATION_REQUIRED');
     await redirected(()=>actions.createListing(legacyPublish),'/listing/new?error=pilot');
     const priorUploads=uploads;
     assert.equal((await pilotPublish(legacyPublish)).error,pilot.pilotListingMessage);
     assert.equal(uploads,priorUploads);
   }
   assert.equal(created,before+(ownerInvited?3:0));
   // Pre-existing active listing, even if its owner is outside the pilot.
   Object.assign(listings.item,originalListing);
   current='renter';
   newBooking=null;
   const notices=mail;
   await redirected(()=>bookingActions.createBookingAction(requestForm),both?'/bookings/new-booking':'/listing/item?blad=pilot');
   assert.equal(!!newBooking,both);
   const reserve=()=>legacy.createBookingAction({...legacyInput,endDate:'2099-12-05'});
   newBooking=null;
   if(both) assert.equal((await reserve()).bookingId,'new-booking');
   else await assert.rejects(reserve,e=>e.message===pilot.pilotBookingMessage);
   assert.equal(!!newBooking,both);
   if(!both) assert.equal(mail,notices);
   for(const ref of [null,mockIntent.id]){
     booking.paymentRef=ref;
     const saved={...booking},creations=intents,reads=retrieved;
     const result=await pay();
     assert.equal(result.status,both?200:403);
     assert.equal(intents-creations,Number(both&&!ref));
     assert.equal(retrieved-reads,Number(both&&!!ref));
     if(!both){
       assert.equal((await result.json()).code,'PILOT_INVITATION_REQUIRED');
       assert.deepEqual(booking,saved);
     }
   }
   console.log('Pilot',JSON.stringify({ids:ids??'missing',publish:ownerInvited,booking:both,paymentHttp:both?200:403}));
 }
 current='owner';
 // Losing access must not prevent a participant documenting a return.
 const {canUploadBookingEvidence}=load('app/lib/bookingEvidence.ts');
 const paid={...booking,status:'CONFIRMED',paymentStatus:'PAID',deliveryConfirmationStatus:'CONFIRMED',
   returnStatus:'READY',returnConfirmationStatus:'NOT_REQUESTED',returnIssue:null};
 assert.equal(canUploadBookingEvidence(paid,'RETURN','renter'),true);
 assert.equal(canUploadBookingEvidence(paid,'RETURN','other'),false);
 const deactivate=new FormData();deactivate.set('listingId','item');deactivate.set('availabilityIntent','deactivate');
 await redirected(()=>actions.toggleListingAvailable(deactivate),'/listing/item?availability=inactive');
 await redirected(()=>pilotPublish(form('draft')),'/listing/new');
 assert(listingData.isDraft&&!listingData.available);
 listings.item.isDraft=true;
 await redirected(()=>actions.toggleListingAvailable(toggle),'/listing/item?availability=pilot');
 assert(listings.item.isDraft&&!listings.item.available);
 Object.assign(listings.item,originalListing);
 Object.assign(booking,originalBooking);
 for(const key of Object.keys(env)) if(!(key in originalEnv)) delete env[key];
 mockIntent.livemode=false;
 Object.assign(env,originalEnv);
 users.owner=verified();users.renter=verified();
 console.log('PASS closed pilot: six invitation configurations, new and existing payment intents, draft and deactivation.');
 const { moderateListing }=load('app/admin/listings/actions.ts');
 const { moderateMarketplaceAccount }=load('app/admin/users/actions.ts');
 const moderation=load('app/lib/marketplaceModeration.ts');
 const blockForm=new FormData();
 blockForm.set('listingId','item');blockForm.set('operation','block');blockForm.set('reason','QA reason');
 await redirected(()=>moderateListing(blockForm),'/'); // owner cannot moderate
 current='admin';
 await moderateListing(blockForm);
 assert.ok(listings.item.moderationBlockedAt instanceof Date);
 assert.equal(listings.item.moderationBlockedById,'admin');
 assert.equal(listings.item.available,false);
 const directParams={params:Promise.resolve({id:'item'})};
 for (current of [null,'renter','owner']) {
   await assert.rejects(()=>page.default(directParams), e=>e.notFound===true);
   assert.equal((await page.generateMetadata(directParams)).title,'Ogłoszenie');
 }
 current='owner';
 toggle.set('availabilityIntent','activate');
 await assert.rejects(()=>actions.toggleListingAvailable(toggle), e=>e.message===moderation.MODERATED_LISTING);
 assert.equal(listings.item.available,false);
 current='renter';
 assert.equal(findProps(await search({searchParams:Promise.resolve({tab:'all'})}),'listings').length,0);
 current='admin';
 blockForm.set('operation','unblock');
 await moderateListing(blockForm);
 assert.equal(listings.item.moderationBlockedAt,null);
 assert.equal(listings.item.available,false); // lifting the block cannot publish the listing
 current='owner';
 await redirected(()=>actions.toggleListingAvailable(toggle),'/listing/item?availability=active');
 const suspendForm=new FormData();
 suspendForm.set('userId','renter');suspendForm.set('operation','suspend');suspendForm.set('reason','QA reason');suspendForm.set('userReason','QA public reason');
 users.renter.role='USER';
 await redirected(()=>moderateMarketplaceAccount(suspendForm),'/');
 current='admin';
 await moderateMarketplaceAccount(suspendForm);
 assert.ok(users.renter.marketplaceSuspendedAt instanceof Date);
 assert.equal(users.renter.marketplaceSuspendedById,'admin');
 current='renter';
 const detailWhileSuspended=await detail(undefined);
 assert.ok(hasText(detailWhileSuspended,moderation.MARKETPLACE_SUSPENDED));
 assert.equal(findProps(detailWhileSuspended,'occupiedRanges'),null);
 await assert.rejects(()=>bookingActions.createBookingAction(requestForm),e=>e.message===moderation.MARKETPLACE_SUSPENDED);
 await assert.rejects(()=>legacy.createBookingAction({...legacyInput,endDate:'2099-12-05'}),e=>e.message===moderation.MARKETPLACE_SUSPENDED);
 res=await post({...apiListing,[declarationField]:declarationVersion,[termsField]:termsVersion});
 assert.equal(res.status,403);assert.equal((await res.json()).code,'MARKETPLACE_SUSPENDED');
 res=await post({...apiListing,isDraft:true});
 assert.equal(res.status,200);assert.equal(listingData.available,false);

 // Marketplace suspension does not change the existing booking payment workflow.
 const priorIntents=intents;assert.equal(booking.paymentRef,mockIntent.id);
 res=await pay();assert.equal(res.status,200);assert.equal(intents,priorIntents);
 current='admin';
 suspendForm.set('operation','restore');
 await moderateMarketplaceAccount(suspendForm);
 assert.equal(users.renter.marketplaceSuspendedAt,null);
 console.log('PASS moderation: authorization, direct 404, metadata, owner reactivation blocked, suspension without disabling existing bookings.');
 console.log('PASS identity requirements: unverified owner/renter blocked before writes/uploads/payments; private draft saved without email and inaccessible to other users; verified publication and payment allowed; deactivation allowed; production rejects simulated identity; unsafe return URLs rejected. No network or database writes.');
})().catch(e=>{console.error(e);process.exitCode=1;});
