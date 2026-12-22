export const CATEGORIES = [{value:"FASHION",label:"Moda i dodatki"},{value:"HOME",label:"Dom i ogród"},{value:"SPORT",label:"Sport i rekreacja"}] as const;
export type ListingCategory = typeof CATEGORIES[number]["value"];
export function isListingCategory(value: unknown): value is ListingCategory { return CATEGORIES.some(c=>c.value===value); }
export function categoryLabel(value: string) { return CATEGORIES.find(c=>c.value===value)?.label ?? "Moda i dodatki"; }
export const HOME_TYPES = ["Narzędzia", "Sprzątanie", "Ogród", "Wyposażenie domu", "Inne"];
export const SPORT_TYPES = ["Narty", "Snowboard", "Rower", "Sprzęt fitness", "Sprzęt turystyczny", "Inne"];
const sportDisciplines: Record<string, readonly string[]> = {
  Narty: ['NARCIARSTWO'], Snowboard: ['SNOWBOARD'], Rower: ['ROWER'],
  'Sprzęt fitness': ['FITNESS','JOGA','PILATES'], 'Sprzęt turystyczny': ['TURYSTYKA','WSPINACZKA'],
};
export function isEquipmentSportCompatible(itemType: string, sport: string) {
  return !itemType || itemType === 'Inne' || (sportDisciplines[itemType]?.includes(sport) ?? false);
}
export function categoryFields(category: ListingCategory, input: { itemType?: unknown; model?: unknown; specifications?: unknown; dimensions?: unknown; sport?: unknown }) {
 const clean = (v: unknown) => typeof v === "string" ? v.trim() : "";
 const itemType=clean(input.itemType), model=clean(input.model), specifications=clean(input.specifications), dimensions=clean(input.dimensions);
 if(category!=="FASHION" && !(category==="HOME"?HOME_TYPES:SPORT_TYPES).includes(itemType)) return {error:"Wybierz rodzaj przedmiotu.",field:"itemType"} as const;
 if(category==='SPORT' && !isEquipmentSportCompatible(itemType,clean(input.sport))) return {error:'Wybierz dyscyplinę pasującą do przedmiotu.',field:'sport'} as const;
 if(model.length>120||specifications.length>500||dimensions.length>120) return {error:"Opis parametrów jest za długi.",field:"specifications"} as const;
 return {values:{category,itemType:category==="FASHION"?null:itemType,model:category==="HOME"?model||null:null,specifications:category==="HOME"?specifications||null:null,dimensions:category==="SPORT"?dimensions||null:null}};
}
