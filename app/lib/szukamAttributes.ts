import { HOME_TYPES, isListingCategory, sportItemTypes } from "@/app/lib/listingCategories";
import { ACCESSORY_OPTIONS, COLORS, GARMENT_OPTIONS, GENDER_OPTIONS, LISTING_SIZES, MATERIALS, SPORT_OPTIONS, validateOtherListingFields } from "@/app/lib/listingAttributes";

export const requestAttributeKeys = ['garmentType','accessoryType','otherGarmentType','otherAccessoryType','gender','size','color','material','sport','otherSport','itemType','dimensions','marca','model','specifications'] as const;
export type RequestAttributes = Partial<Record<typeof requestAttributeKeys[number], string | null>> & { pregnancy?: boolean | null };


export function readRequestAttributes(category: string, input: {get(name:string): unknown}, required = true): RequestAttributes | null {
  if (!isListingCategory(category)) return null;
  const read = (key:string) => String(input.get(key) ?? '').trim();
  const values: RequestAttributes = {};
  const pick = (key: typeof requestAttributeKeys[number], allowed: readonly string[], mandatory = false) => {
    const value = read(key);
    if (!value) return !mandatory || !required;
    if (!allowed.includes(value)) return false;
    values[key] = value;
    return true;
  };
  const free = (key: typeof requestAttributeKeys[number], max = 120) => {
    const value = read(key);
    if (value.length > max) return false;
    if (value) values[key] = value;
    return true;
  };
  const codes = (options:readonly {value:string}[]) => options.map(option => option.value);
  if (!free('marca')) return null;
  if (category === 'FASHION') {
    if (!pick('garmentType',codes(GARMENT_OPTIONS),true) || !pick('gender',codes(GENDER_OPTIONS),true) || !pick('size',LISTING_SIZES,true) || !pick('color',codes(COLORS)) || !pick('material',codes(MATERIALS))) return null;
    if (values.garmentType === 'ACCESORIO' && !pick('accessoryType',codes(ACCESSORY_OPTIONS),true)) return null;
    if (read('sport') || read('isSport') === 'yes') return null;
    if (read('pregnancy') === 'yes') {
      if (values.gender !== 'WOMAN') return null;
      values.pregnancy = true;
    }
  } else if (category === 'HOME') {
    if (read('sport') || !pick('itemType',HOME_TYPES,true) || !free('model') || !free('specifications',500)) return null;
  } else {
    if (!pick('sport',codes(SPORT_OPTIONS),true) || !pick('itemType',sportItemTypes(values.sport ?? ''),true) || !free('dimensions') || !pick('gender',codes(GENDER_OPTIONS)) || !pick('size',LISTING_SIZES) || !pick('color',codes(COLORS)) || !pick('material',codes(MATERIALS))) return null;

  }
  const other = validateOtherListingFields({...values, otherGarmentType:read('otherGarmentType'),otherAccessoryType:read('otherAccessoryType'),otherSport:read('otherSport')});
  if ('error' in other) { if (required) return null; }
  else Object.assign(values,Object.fromEntries(Object.entries(other.values).filter(([,value])=>value)));
  return values;
}

export function matchesRequestAttributes(request: RequestAttributes, listing: Omit<RequestAttributes,'material'> & {materials?: unknown}) {
  const normalized = (value:string | null | undefined) => value?.trim().toLocaleLowerCase('pl-PL');
  return requestAttributeKeys.every(key => {
    const expected = normalized(request[key]);
    if (!expected) return true;
    if (key === 'material') return Array.isArray(listing.materials) && listing.materials.some(value=>typeof value === 'string' && normalized(value)===expected);
    return normalized(listing[key]) === expected;
  }) && (!request.pregnancy || listing.pregnancy === true);
}

export function requestAttributeLabels(request: RequestAttributes) {
  const label = (options:readonly {value:string;label:string}[], value?:string|null) => options.find(option=>option.value===value)?.label;
  return [label(GARMENT_OPTIONS,request.garmentType),label(ACCESSORY_OPTIONS,request.accessoryType),request.otherGarmentType,request.otherAccessoryType,
    label(GENDER_OPTIONS,request.gender),request.size,label(COLORS,request.color),label(MATERIALS,request.material),label(SPORT_OPTIONS,request.sport),request.otherSport,
    request.itemType,request.dimensions,request.marca,request.model,request.specifications,request.pregnancy?'Odzież ciążowa':null].filter(Boolean);
}
