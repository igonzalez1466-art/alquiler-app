import { isListingCategory } from "@/app/lib/listingCategories";
import { effectiveMinimumRentalDays } from "@/app/lib/minimumRentalDays";
import { hasPrivateListerDeclaration, privateListerDeclarationSelect } from "@/app/lib/privateListerDeclaration";

import { samePolandCity, validDistrict, validCity } from "@/app/lib/polandLocation";

export const PERSONAL_PICKUP = "Odbiór osobisty";


export function szukamDate(value: string) {
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

export function szukamRentCents(pricePerDay: number, minimumDays: number, start: Date, end: Date) {
  const days = (end.getTime() - start.getTime()) / 86_400_000 + 1;
  const cents = days * Math.round(pricePerDay * 100);
  return Number.isInteger(days) && days >= effectiveMinimumRentalDays(minimumDays) &&
    cents > 0 && cents <= 2_147_483_647 ? cents : null;
}

export const szukamListingSelect = {
  userId: true, city: true, lat: true, lng: true, available: true, isDraft: true, moderationBlockedAt: true,
  pricePerDay: true, minimumRentalDays: true, metodoEnvio: true, category: true,
  garmentType:true, accessoryType:true, otherGarmentType:true, otherAccessoryType:true, gender:true, size:true, color:true, materials:true, sport:true, otherSport:true, itemType:true, dimensions:true, marca:true, model:true, specifications:true, pregnancy:true,
  ...privateListerDeclarationSelect,
} as const;

export function isSzukamListing(listing: {
  city: string | null; lat?: number | null; lng?: number | null; available: boolean; isDraft: boolean; moderationBlockedAt?: Date | null;
} & Parameters<typeof hasPrivateListerDeclaration>[0], request: {city?: string | null; lat?: number | null; lng?: number | null}) {
  return listing.available && !listing.isDraft && !listing.moderationBlockedAt &&
    samePolandCity(listing,request) && hasPrivateListerDeclaration(listing);
}

export function matchesSzukamCategory(category: unknown, listingCategory: unknown) {
  return isListingCategory(category) && category === listingCategory;
}

// Existing, uncategorized offers remain usable. New offers require a categorized request.
export function matchesExistingSzukamOfferCategory(category: string | null, listingCategory: unknown, legacyGarmentType?: unknown) {
  return category === null || matchesSzukamCategory(category, listingCategory) || (category === "FASHION" && listingCategory === "SPORT" && !!legacyGarmentType);
}

export function szukamRequestFilters(category: unknown, district: unknown, city?: unknown) {
  const validCategory = isListingCategory(category) ? category : undefined;
  const selectedDistrict = validDistrict(district) || undefined;
  const selectedCity=validCity(city) || undefined;
  return { category: validCategory, district: selectedDistrict ? {equals:selectedDistrict,mode:"insensitive" as const} : undefined, city: selectedCity ? {equals:selectedCity,mode:"insensitive" as const} : undefined };
}
export function isSzukamListingRequest(request: {renterId:string; category:unknown; startDate:Date; endDate:Date} | null, userId:string, today:string) {
  return !!request && request.renterId!==userId && isListingCategory(request.category) && request.startDate.toISOString().slice(0,10)>=today && request.endDate>=request.startDate;
}
export function szukamNewListingUrl(requestId:string) { return '/listing/new?szukamRequest='+encodeURIComponent(requestId); }
export function szukamReturnUrl(requestId:string, listingId?:string) { return '/szukam?request='+encodeURIComponent(requestId)+(listingId?'&listing='+encodeURIComponent(listingId):'')+'#szukam-'+encodeURIComponent(requestId); }
