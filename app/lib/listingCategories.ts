export const CATEGORIES = [{value:"FASHION",label:"Moda i dodatki"},{value:"HOME",label:"Dom i ogród"},{value:"SPORT",label:"Sport i rekreacja"}] as const;
export type ListingCategory = typeof CATEGORIES[number]["value"];
export function isListingCategory(value: unknown): value is ListingCategory { return CATEGORIES.some(c=>c.value===value); }
export function categoryLabel(value: string) { return CATEGORIES.find(c=>c.value===value)?.label ?? "Moda i dodatki"; }
export const HOME_TYPES = ["Narzędzia", "Sprzątanie", "Ogród", "Wyposażenie domu", "Inne"];
// The previously stored item types remain selectable in their original disciplines.
const SPORT_CLOTHING = ['Odzież sportowa', 'Buty sportowe', 'Akcesoria sportowe'];
const SPORT_ITEMS: Record<string, readonly string[]> = {
  BIEGANIE: ['Zegarek sportowy', 'Plecak biegowy', 'Pas biegowy'],
  FITNESS: ['Sprzęt fitness', 'Hantle', 'Kettlebell', 'Ławka treningowa', 'Gumy oporowe', 'Mata treningowa'],
  JOGA: ['Sprzęt fitness', 'Mata do jogi', 'Klocki do jogi', 'Pasek do jogi'],
  PILATES: ['Sprzęt fitness', 'Mata do pilatesu', 'Piłka do pilatesu', 'Koło do pilatesu'],
  ROWER: ['Rower', 'Kask rowerowy', 'Fotelik rowerowy', 'Sakwy rowerowe', 'Pompka rowerowa'],
  PILKA_NOZNA: ['Piłka nożna', 'Bramka piłkarska', 'Pachołki treningowe'],
  KOSZYKOWKA: ['Piłka do koszykówki', 'Kosz do koszykówki'],
  TENIS: ['Rakieta tenisowa', 'Torba tenisowa', 'Piłki tenisowe'],
  PLYWANIE: ['Deska do pływania', 'Płetwy', 'Okulary pływackie'],
  NARCIARSTWO: ['Narty', 'Buty narciarskie', 'Kijki narciarskie', 'Kask narciarski', 'Gogle narciarskie', 'Kurtka narciarska', 'Spodnie narciarskie', 'Kombinezon narciarski'],
  SNOWBOARD: ['Snowboard', 'Buty snowboardowe', 'Wiązania snowboardowe', 'Kask snowboardowy', 'Gogle snowboardowe', 'Kurtka snowboardowa', 'Spodnie snowboardowe', 'Kombinezon snowboardowy'],
  TURYSTYKA: ['Sprzęt turystyczny', 'Namiot', 'Plecak turystyczny', 'Śpiwór', 'Kijki trekkingowe'],
  WSPINACZKA: ['Sprzęt turystyczny', 'Kask wspinaczkowy', 'Buty wspinaczkowe', 'Plecak wspinaczkowy'],
  TANIEC: ['Buty do tańca', 'Akcesoria treningowe'],
  SPORTY_WALKI: ['Rękawice treningowe', 'Tarcze treningowe', 'Worek treningowy'],
  INNY: [],
};

export const SPORT_TYPES = [...new Set(Object.values(SPORT_ITEMS).flat()), ...SPORT_CLOTHING, 'Inne'];

export function sportItemTypes(sport: string): readonly string[] {
  const items = Object.hasOwn(SPORT_ITEMS, sport) ? SPORT_ITEMS[sport] : undefined;
  return items ? [...items, ...SPORT_CLOTHING, 'Inne'] : [];
}

export function isEquipmentSportCompatible(itemType: string, sport: string) {
  return !itemType || sportItemTypes(sport).includes(itemType);
}

export function sportCatalogFilters(itemType: string, sport: string) {
  const selectedSport = sportItemTypes(sport).length ? sport : '';
  // Preserve item-only links created before discipline-first selection was introduced.
  const selectedType = SPORT_TYPES.includes(itemType) &&
    (!selectedSport || isEquipmentSportCompatible(itemType, selectedSport)) ? itemType : '';
  return { itemType: selectedType, sport: selectedSport };
}

export function categoryFields(category: ListingCategory, input: { itemType?: unknown; model?: unknown; specifications?: unknown; dimensions?: unknown; sport?: unknown }) {
 const clean = (v: unknown) => typeof v === "string" ? v.trim() : "";
 if(category === "FASHION" && clean(input.sport)) return {error:"Odzież sportową dodaj w kategorii Sport i rekreacja.",field:"category"} as const;
 if(category === "HOME" && clean(input.sport)) return {error:"Dyscyplina jest dostępna tylko w kategorii Sport i rekreacja.",field:"category"} as const;
 const itemType=clean(input.itemType), model=clean(input.model), specifications=clean(input.specifications), dimensions=clean(input.dimensions);
 if(category!=="FASHION" && !(category==="HOME"?HOME_TYPES:SPORT_TYPES).includes(itemType)) return {error:"Wybierz rodzaj przedmiotu.",field:"itemType"} as const;
 if(category==='SPORT' && !sportItemTypes(clean(input.sport)).length) return {error:'Wybierz dyscyplinę sportu.',field:'sport'} as const;
 if(category==='SPORT' && !isEquipmentSportCompatible(itemType,clean(input.sport))) return {error:'Wybierz rodzaj przedmiotu pasujący do dyscypliny.',field:'itemType'} as const;
 if(model.length>120||specifications.length>500||dimensions.length>120) return {error:"Opis parametrów jest za długi.",field:"specifications"} as const;
 return {values:{category,itemType:category==="FASHION"?null:itemType,model:category==="HOME"?model||null:null,specifications:category==="HOME"?specifications||null:null,dimensions:category==="SPORT"?dimensions||null:null}};
}
