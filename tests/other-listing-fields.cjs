const fs=require('fs'),path=require('path'),vm=require('vm'),ts=require('typescript'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');let states=[],cursor=0,saved=null,user='owner';
const jsx=(type,props)=>({type,props});
function load(file){const exports={};function req(id){
 if(id==='react/jsx-runtime')return{jsx,jsxs:jsx};if(id==='react')return{useRef:initial=>({current:initial}),useEffect:()=>{},useState:initial=>{const i=cursor++;if(!(i in states))states[i]=initial;return[states[i],value=>{states[i]=typeof value==='function'?value(states[i]):value}]}};
 if(id==='@/app/lib/identityRequirement')return{getRequiredIdentity:async()=>true};
 if(id==='@/app/lib/prisma'){
  const db={user:{findUnique:async()=>({phone:'+48123456789',phoneVerifiedAt:new Date()})},listing:{create:async({data})=>{saved=data;return data}},$queryRaw:async()=>[{marketplaceSuspendedAt:null}]};
  return{prisma:{...db,$transaction:async fn=>fn(db)}};
 }
 if(id==='next-auth/next')return{getServerSession:async()=>user?{user:{id:user}}:null};if(id==='@/auth.config')return{authConfig:{}};
 if(id==='@/app/components/GarmentTypeFields')return load('app/components/GarmentTypeFields.tsx');if(id.startsWith('@/'))return load(id.slice(2)+'.ts');return require(id);
 }vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,require:req,process:{env:{}},Date,Intl,console:{error(){}},Number});return exports;}
const nodes=n=>Array.isArray(n)?n.flatMap(nodes):n&&typeof n==='object'?[n,...nodes(n.props?.children)]:[];
(async()=>{
 const Garment=load('app/components/GarmentTypeFields.tsx').default;
 states=[];cursor=0;let tree=nodes(Garment({garmentType:'OTRO',required:true}));let input=tree.find(n=>n.props?.name==='otherGarmentType');assert(input.props.required);assert.equal(input.props.maxLength,120);assert(!new RegExp(input.props.pattern).test('   '));assert(new RegExp(input.props.pattern).test('Kamizelka łódzka'));
 states=[];cursor=0;tree=nodes(Garment({garmentType:'OTRO',required:false}));assert(!tree.some(n=>n.props?.name==='otherGarmentType'),'Search filters must not require custom text');
 states=[];cursor=0;tree=nodes(Garment({garmentType:'ACCESORIO',accessoryType:'INNE',required:true}));assert(tree.find(n=>n.props?.name==='otherAccessoryType').props.required);
 states=[];cursor=0;tree=nodes(Garment({garmentType:'VESTIDO',required:true}));assert(!tree.some(n=>n.props?.name==='otherGarmentType'));
 const Fashion=load('app/listing/new/ListingAttributesFields.tsx').default;states=['WOMAN',false];cursor=0;tree=nodes(Fashion({inputClassName:'input',labelClassName:'label'}));assert(!tree.some(n=>['sport','isSport','otherSport'].includes(n.props?.name)));
 const Filters=load('app/listing/ListingFilters.tsx').default;
 const props={marketplaceCategory:'FASHION',itemType:'',model:'',specifications:'',dimensions:'',tab:'all',status:'',sort:'',min:'',max:'',q:'',city:'',marca:'',sport:'',pregnancy:false,size:'',color:'',materials:''};
 const render=()=>{cursor=0;return nodes(Filters(props))};
 const field=(tree,name)=>tree.find(n=>n.props?.name===name);
 states=[];tree=render();assert(!field(tree,'pregnancy'));
 field(tree,'gender').props.onChange({target:{value:'WOMAN'}});tree=render();assert(field(tree,'pregnancy'));
 field(tree,'pregnancy').props.onChange({target:{checked:true}});tree=render();assert.equal(field(tree,'pregnancy').props.checked,true);
 for(const gender of ['MAN','UNISEX','KIDS','']){
  field(tree,'gender').props.onChange({target:{value:gender}});tree=render();assert(!field(tree,'pregnancy'));
  field(tree,'gender').props.onChange({target:{value:'WOMAN'}});tree=render();assert.equal(field(tree,'pregnancy').props.checked,false);
 }
 field(tree,'pregnancy').props.onChange({target:{checked:true}});tree=render();
 field(tree,'marketplaceCategory').props.onChange({target:{value:'SPORT'}});tree=render();assert(!field(tree,'pregnancy'));
 field(tree,'marketplaceCategory').props.onChange({target:{value:'FASHION'}});tree=render();assert.equal(field(tree,'pregnancy').props.checked,false);
 console.log('Pregnancy catalog filter: visible only for WOMAN; cleared when gender or marketplace category changes.');
 const POST=load('app/api/listings/route.ts').POST;const body={title:'Przedmiot',pricePerDay:50,estado:'USADO',metodoEnvio:'RECOGIDA_LOCAL',listingTermsVersion:load('app/lib/listingTerms.ts').LISTING_TERMS_VERSION,privateListerDeclarationVersion:load('app/lib/privateListerDeclaration.ts').PRIVATE_LISTER_DECLARATION_VERSION};
 for(const [selection,field]of [[{garmentType:'OTRO'},'otherGarmentType'],[{garmentType:'ACCESORIO',accessoryType:'INNE'},'otherAccessoryType'],[{category:'SPORT',itemType:'Inne',sport:'INNY'},'otherSport']]){
  for(const value of [undefined,'','  ','x'.repeat(121)]){saved=null;const response=await POST({json:async()=>({...body,...selection,[field]:value})});assert.equal(response.status,400);assert.equal(saved,null);}
  const response=await POST({json:async()=>({...body,...selection,[field]:'  Łyżwiarstwo / własny rodzaj  '})});assert.equal(response.status,200);assert.equal(saved[field],'Łyżwiarstwo / własny rodzaj');assert.equal(saved.userId,'owner');
 }
 saved=null;assert.equal((await POST({json:async()=>({...body,garmentType:'VESTIDO',sport:'TENIS'})})).status,400);assert.equal(saved,null);await POST({json:async()=>({...body,garmentType:'VESTIDO',otherGarmentType:'stale',otherAccessoryType:'stale',otherSport:'stale'})});for(const field of ['otherGarmentType','otherAccessoryType','otherSport'])assert.equal(saved[field],null);
 let categoryResponse=await POST({json:async()=>({...body,category:'HOME',itemType:'Narzędzia',marca:'Bosch',model:' GSR ',specifications:'18 V'})});assert.equal(categoryResponse.status,200);assert.equal(saved.category,'HOME');assert.equal(saved.model,'GSR');assert.equal(saved.marca,'Bosch');
 categoryResponse=await POST({json:async()=>({...body,category:'SPORT',itemType:'Narty',sport:'NARCIARSTWO',dimensions:'170 cm'})});assert.equal(categoryResponse.status,200);assert.equal(saved.dimensions,'170 cm');
 assert.equal((await POST({json:async()=>({...body,category:'HOME',itemType:'Narty'})})).status,400);assert.equal((await POST({json:async()=>({...body,category:'SPORT',itemType:'Narty'})})).status,400);
 saved=null;assert.equal((await POST({json:async()=>({...body,description:"tel. 123/456/789"})})).status,400);assert.equal(saved,null);
 assert.equal((await POST({json:async()=>({...body,isDraft:true,description:"tel. 123/456/789"})})).status,200);assert.equal(saved.isDraft,true);
 user=null;saved=null;assert.equal((await POST({json:async()=>body})).status,401);assert.equal(saved,null);
 console.log('Other listing checks passed: conditional required fields, Polish Unicode and whitespace rules, unrestricted search filters, sport toggle, API enforcement, trimmed storage, irrelevant values cleared and authorization. No database writes.');
})().catch(e=>{console.error(e);process.exitCode=1});
