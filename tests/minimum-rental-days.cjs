const fs=require('fs'),path=require('path'),vm=require('vm'),ts=require('typescript'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),cache={};let states=[],cursor=0,saved=null;
const jsx=(type,props)=>({type,props});
function load(file){if(cache[file])return cache[file];const exports={};function req(id){
 if(id==='react/jsx-runtime')return{jsx,jsxs:jsx}; if(id==='react')return{useState:initial=>{const i=cursor++;if(!(i in states))states[i]=initial;return[states[i],value=>{states[i]=typeof value==='function'?value(states[i]):value}]},useMemo:fn=>fn(),useCallback:fn=>fn};
 if(id==='react-dom')return{useFormStatus:()=>({pending:false})};if(id==='next/navigation')return{useRouter:()=>({push(){}})};if(id==='next/link')return{default:'Link'};
 if(id==='./ListingFieldErrors')return{ListingFieldError:'ListingFieldError'};if(id==='./BookingCalendar')return{default:'BookingCalendar'};if(id==='../actions')return{createBookingAction(){}};
 if(id==='@/app/lib/identityRequirement')return{getRequiredIdentity:async()=>true};
 if(id==='@/app/lib/prisma'){
  const db={user:{findUnique:async()=>({phone:'+48123456789',phoneVerifiedAt:new Date()})},listing:{create:async({data})=>{saved=data;return data}},$queryRaw:async()=>[{marketplaceSuspendedAt:null}]};
  return{prisma:{...db,$transaction:async fn=>fn(db)}};
 }
 if(id==='next-auth/next')return{getServerSession:async()=>({user:{id:'owner'}})};if(id==='@/auth.config')return{authConfig:{}};if(id==='@/app/lib/features')return{DEPOSITS_ENABLED:false};
 if(id.startsWith('@/'))return load(id.slice(2)+'.ts');return require(id);
 }vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,require:req,process:{env:{}},Date,Intl,console,Number});return cache[file]=exports;}
const nodes=n=>Array.isArray(n)?n.flatMap(nodes):n&&typeof n==='object'?[n,...nodes(n.props?.children)]:[];
const text=n=>Array.isArray(n)?n.map(text).join(' '):n&&typeof n==='object'?text(n.props?.children):n==null?'':String(n);
(async()=>{
 const policy=load('app/lib/minimumRentalDays.ts');for(const n of [0,1,2,2.5,NaN,Infinity,2147483648])assert(!policy.isValidMinimumRentalDays(n));for(const n of [3,7,10])assert(policy.isValidMinimumRentalDays(n));assert.equal(policy.effectiveMinimumRentalDays(1),3);assert.equal(policy.effectiveMinimumRentalDays(7),7);
 const Selector=load('app/listing/new/MinimumRentalDaysField.tsx').default;const render=()=>{cursor=0;return nodes(Selector())};
 let tree=render();assert.equal(tree.find(n=>n.props?.name==='minimumRentalDays').props.value,'3');
 tree.find(n=>n.props?.type==='radio'&&n.props.value==='5').props.onChange();tree=render();assert.equal(tree.find(n=>n.props?.name==='minimumRentalDays').props.value,'5');
 tree.find(n=>n.props?.type==='radio'&&n.props.value==='7').props.onChange();tree=render();assert.equal(tree.find(n=>n.props?.name==='minimumRentalDays').props.value,'7');
 tree.find(n=>n.props?.type==='radio'&&n.props.value==='custom').props.onChange();tree=render();let input=tree.find(n=>n.props?.name==='minimumRentalDays');assert.equal(input.props.min,3);assert(input.props.required);let validationMessage='';
 for(const [validity,message] of [[{rangeUnderflow:true},'Minimalny okres wynajmu to 3 dni.'],[{valueMissing:true},'Wpisz liczbę dni (minimum 3).'],[{stepMismatch:true},'Wpisz pełną liczbę dni (minimum 3).'],[{rangeOverflow:true},'Maksymalna liczba dni to 2147483647.']]){
  input.props.onInvalid({currentTarget:{validity,setCustomValidity:message=>{validationMessage=message}}});assert.equal(validationMessage,message);
 }
 input.props.onChange({target:{value:'10',setCustomValidity:message=>{validationMessage=message}}});assert.equal(validationMessage,'');
 tree=render();assert.equal(tree.find(n=>n.props?.name==='minimumRentalDays').props.value,'10');
 const Booking=load('app/listing/[id]/_components/BookingForm.tsx').default;
 for(const [minimum,end,blocked] of [[1,'2099-11-02',true],[3,'2099-11-03',false],[7,'2099-11-06',true],[7,'2099-11-07',false]]){
  states=['2099-11-01',end,true];cursor=0;const ui=Booking({listingId:'x',deliveryPolicy:'RECOGIDA_LOCAL',isLoggedIn:true,pricePerDay:50,minimumRentalDays:minimum,fianza:0,phoneVerified:true,identityVerified:true,ownerIdentityVerified:true,occupiedRanges:[]});
  assert.equal(nodes(ui).find(n=>n.type?.name==='BookingSubmitButton').props.disabled,blocked);if(blocked)assert(text(ui).includes('Minimalny okres wynajmu'));
 }
 const today=load('app/lib/rentalCalendarDate.ts').warsawCalendarDate(new Date());
 const date=offset=>load('app/lib/bookingShippingBuffer.ts').shiftBookingDay(today,offset);
 const props={listingId:'x',deliveryPolicy:'BOTH',isLoggedIn:true,pricePerDay:50,minimumRentalDays:3,fianza:0,phoneVerified:true,identityVerified:true,ownerIdentityVerified:true,occupiedRanges:[]};
 states=[today,date(2),true,'PERSONAL',false];cursor=0;
 let form=Booking(props);
 assert(!nodes(form).find(n=>n.type?.name==='BookingSubmitButton').props.disabled);
 nodes(form).find(n=>n.props?.name==='agreedDeliveryMethod').props.onChange({target:{value:'INPOST'}});
 cursor=0;form=Booking(props);
 assert.equal(nodes(form).find(n=>n.props?.name==='startDate').props.value,'');
 assert(nodes(form).find(n=>n.type?.name==='BookingSubmitButton').props.disabled);
 states=[date(2),date(4),true,'INPOST',false];cursor=0;form=Booking(props);
 assert(!nodes(form).find(n=>n.type?.name==='BookingSubmitButton').props.disabled);
 nodes(form).find(n=>n.props?.name==='agreedDeliveryMethod').props.onChange({target:{value:'PERSONAL'}});
 cursor=0;form=Booking(props);
 assert.equal(nodes(form).find(n=>n.props?.name==='startDate').props.value,date(2));
 assert(!nodes(form).find(n=>n.type?.name==='BookingSubmitButton').props.disabled);
 states=[today,date(2),true,'PERSONAL',false];cursor=0;form=Booking({...props,deliveryPolicy:'RECOGIDA_LOCAL'});
 nodes(form).find(n=>n.props?.type==='checkbox'&&n.props?.checked===false).props.onChange({target:{checked:true}});
 cursor=0;form=Booking({...props,deliveryPolicy:'RECOGIDA_LOCAL'});
 assert.equal(nodes(form).find(n=>n.props?.name==='agreedDeliveryMethod').props.value,'INPOST');
 assert.equal(nodes(form).find(n=>n.props?.name==='startDate').props.value,'');
 assert(nodes(form).find(n=>n.type?.name==='BookingSubmitButton').props.disabled);
 const cancellationNotice='Termin bezpłatnego anulowania rezerwacji już upłynął.';
 for(const [deliveryPolicy,method,exception] of [
   ['RECOGIDA_LOCAL','PERSONAL',false],
   ['MENSAJERIA','INPOST',false],
   ['BOTH','PERSONAL',false],
   ['BOTH','INPOST',false],
   ['RECOGIDA_LOCAL','INPOST',true],
   ['MENSAJERIA','PERSONAL',true]
 ]){
   for(const [offset,expected] of [[6,true],[8,false]]){
     states=[date(offset),date(offset+2),true,method,exception];cursor=0;
     const view=Booking({...props,deliveryPolicy});
     assert.equal(text(view).includes(cancellationNotice),expected);
     assert(!nodes(view).find(n=>n.type?.name==='BookingSubmitButton').props.disabled);
   }
 }
 states=[];cursor=0;assert(!text(Booking(props)).includes(cancellationNotice));
 for(const [offset,expected] of [[6,true],[8,false]]){
   states=[];cursor=0;
   const offer=Booking({...props,deliveryPolicy:'MENSAJERIA',localPickup:{offerId:'offer',city:'Wrocław',district:'Krzyki',pickupFrom:'10:00',pickupTo:'12:00',startDate:date(offset),endDate:date(offset+2)}});
   assert.equal(text(offer).includes(cancellationNotice),expected);
   assert.equal(nodes(offer).find(n=>n.props?.name==='agreedDeliveryMethod').props.value,'PERSONAL');
 }
 const szukam=load('app/lib/szukam.ts');
 const start=szukam.szukamDate('2099-12-18'), end=szukam.szukamDate('2099-12-20');
 assert.equal(szukam.szukamDate('2099-02-29'),null);
 assert.equal(szukam.szukamRentCents(45,3,start,end),13500);
 assert.equal(szukam.szukamRentCents(45,4,start,end),null);
 const localListing={city:'Wrocław',metodoEnvio:'RECOGIDA_LOCAL',available:true,isDraft:false,userId:'owner',privateListerDeclaredAt:new Date(),privateListerDeclaredById:'owner',privateListerDeclarationVersion:'2026-12-08'};
 assert(szukam.isSzukamListing(localListing,{city:"Wrocław"}));
 assert(!szukam.isSzukamListing({...localListing,city:'Poznań'},{city:'Wrocław'}));
 const inpostListing={...localListing,metodoEnvio:'MENSAJERIA'};
 assert(szukam.isSzukamListing(inpostListing,{city:"Wrocław"}));
 assert.equal(inpostListing.metodoEnvio,'MENSAJERIA');
 assert(!szukam.isSzukamListing({...localListing,privateListerDeclaredAt:null},{city:"Wrocław"}));
 states=[];cursor=0;
 const localForm=Booking({listingId:'x',deliveryPolicy:'RECOGIDA_LOCAL',isLoggedIn:true,pricePerDay:45,minimumRentalDays:3,fianza:0,phoneVerified:true,identityVerified:true,ownerIdentityVerified:true,occupiedRanges:[],localPickup:{offerId:'offer',city:'Wrocław',district:'Krzyki',pickupFrom:'19:00',pickupTo:'20:00',startDate:'2099-12-18',endDate:'2099-12-20'}});
 assert.equal(nodes(localForm).find(n=>n.props?.name==='szukamOfferId').props.value,'offer');
 assert(!nodes(localForm).some(n=>n.type==='BookingCalendar'));
 assert.match(text(localForm),/135\s+zł/);
 assert.match(text(localForm),/Krzyki\s*,\s*Wrocław\s*·\s*19:00\s*–\s*20:00/);
 assert.doesNotMatch(text(localForm),/InPost/);
 const POST=load('app/api/listings/route.ts').POST;const body={title:'Sukienka',pricePerDay:50,estado:'USADO',metodoEnvio:'RECOGIDA_LOCAL',listingTermsVersion:load('app/lib/listingTerms.ts').LISTING_TERMS_VERSION,privateListerDeclarationVersion:load('app/lib/privateListerDeclaration.ts').PRIVATE_LISTER_DECLARATION_VERSION};
 for(const value of [1,2,2.5,'',2147483648]){saved=null;const response=await POST({json:async()=>({...body,minimumRentalDays:value})});assert.equal(response.status,400);assert.equal(saved,null);}
 for(const value of [undefined,3,7,10]){const response=await POST({json:async()=>({...body,...(value===undefined?{}:{minimumRentalDays:value})})});assert.equal(response.status,200);assert.equal(saved.minimumRentalDays,value??3);}
 console.log('Minimum rental checks passed: choices, custom minimum, existing listing floor, booking duration validation and API enforcement.');
})().catch(e=>{console.error(e);process.exitCode=1});
