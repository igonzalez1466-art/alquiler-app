const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');const ts=require('typescript');const assert=require('node:assert/strict');const{test}=require('node:test');
const root=path.resolve(__dirname,'..');function load(file){const exports={};const code=ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;vm.runInNewContext(code,{exports,require:id=>id.startsWith('@/')?load(id.slice(2)+'.ts'):require(id)});return exports;}
const {categoryFields,isListingCategory,sportItemTypes,sportCatalogFilters}=load('app/lib/listingCategories.ts');
test('legacy fashion does not retain irrelevant equipment attributes',()=>{const r=categoryFields('FASHION',{model:'X',itemType:'Narzędzia',dimensions:'M'}).values;assert.equal(r.category,'FASHION');assert.equal(r.itemType,null);assert.equal(r.model,null);assert.equal(r.dimensions,null)});
test('home and sport have independent permitted types and normalized details',()=>{assert.equal(categoryFields('HOME',{itemType:'Narzędzia',model:'  Bosch '}).values.model,'Bosch');assert.equal(categoryFields('HOME',{itemType:'Narty'}).field,'itemType');assert.equal(categoryFields('SPORT',{itemType:'Narty',sport:'NARCIARSTWO',dimensions:'170 cm',model:'ignored'}).values.dimensions,'170 cm');assert.equal(categoryFields('SPORT',{itemType:'Ogród'}).field,'itemType');assert(!isListingCategory('OTHER'))});
test('migration preserves all existing listings with fashion default',()=>{const sql=fs.readFileSync(path.join(root,'prisma/migrations/20261220190000_listing_categories/migration.sql'),'utf8');assert.match(sql,/ADD COLUMN "category" TEXT NOT NULL DEFAULT 'FASHION'/);assert.doesNotMatch(sql,/DROP|DELETE|TRUNCATE/i);});

test('sports equipment rejects a different discipline',()=>{assert.equal(categoryFields('SPORT',{itemType:'Snowboard',sport:'TENIS'}).field,'itemType');assert.equal(categoryFields('SPORT',{itemType:'Snowboard',sport:'SNOWBOARD'}).values.itemType,'Snowboard');assert.equal(categoryFields('SPORT',{itemType:'Inne',sport:'TENIS'}).values.category,'SPORT')});


test('all supported disciplines expose only their related items and the generic fallback',()=>{
 const {SPORT_OPTIONS}=load('app/lib/listingAttributes.ts');
 for(const sport of SPORT_OPTIONS){const types=sportItemTypes(sport.value);assert(types.length>0,sport.value);assert(types.includes('Inne'));for(const itemType of types)assert.equal(categoryFields('SPORT',{sport:sport.value,itemType}).values.itemType,itemType);}
 assert.equal(sportItemTypes('').length,0);assert.equal(sportItemTypes('constructor').length,0);
 assert(sportItemTypes('NARCIARSTWO').includes('Buty narciarskie'));assert(!sportItemTypes('NARCIARSTWO').includes('Rakieta tenisowa'));
 assert(sportItemTypes('TENIS').includes('Rakieta tenisowa'));assert(!sportItemTypes('TENIS').includes('Snowboard'));
});
test('changing discipline clears an incompatible article without clearing the discipline',()=>{
 let filtered=sportCatalogFilters('Snowboard','TENIS');assert.equal(filtered.sport,'TENIS');assert.equal(filtered.itemType,'');
 filtered=sportCatalogFilters('Rakieta tenisowa','TENIS');assert.equal(filtered.itemType,'Rakieta tenisowa');
 filtered=sportCatalogFilters('Narty','');assert.equal(filtered.itemType,'Narty');assert.equal(filtered.sport,'');
 assert.equal(categoryFields('SPORT',{itemType:'Narty',sport:''}).field,'sport');
});
test('legacy equipment categories are preserved without renaming stored values',()=>{
 for(const [itemType,sport] of [['Narty','NARCIARSTWO'],['Snowboard','SNOWBOARD'],['Rower','ROWER'],['Sprzęt fitness','JOGA'],['Sprzęt turystyczny','WSPINACZKA'],['Inne','TENIS']])assert.equal(categoryFields('SPORT',{itemType,sport}).values.itemType,itemType);
});

test('fashion rejects sport and sports disciplines offer apparel independently',()=>{
 assert.equal(categoryFields('FASHION',{sport:'NARCIARSTWO'}).field,'category');
 assert.equal(categoryFields('HOME',{itemType:'Narzędzia',sport:'TENIS'}).field,'category');
 assert.equal(categoryFields('SPORT',{sport:'NARCIARSTWO',itemType:'Kurtka narciarska'}).values.itemType,'Kurtka narciarska');
 assert.equal(categoryFields('SPORT',{sport:'TENIS',itemType:'Kurtka narciarska'}).field,'itemType');
 const {readRequestAttributes}=load('app/lib/szukamAttributes.ts');
 const read=(category,values)=>readRequestAttributes(category,{get:key=>values[key]});
 assert.equal(read('FASHION',{garmentType:'CHAQUETA',gender:'WOMAN',size:'M',sport:'NARCIARSTWO'}),null);
 assert.equal(read('SPORT',{sport:'NARCIARSTWO',itemType:'Kurtka narciarska',gender:'WOMAN',size:'M'}).size,'M');
 const {matchesExistingSzukamOfferCategory,matchesSzukamCategory}=load('app/lib/szukam.ts');
 assert.equal(matchesExistingSzukamOfferCategory('FASHION','SPORT','CHAQUETA'),true);
 assert.equal(matchesExistingSzukamOfferCategory('FASHION','SPORT',null),false);
 assert.equal(matchesSzukamCategory('FASHION','SPORT'),false);
});
