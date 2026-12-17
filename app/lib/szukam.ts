import { effectiveMinimumRentalDays } from "@/app/lib/minimumRentalDays";
import { hasPrivateListerDeclaration, privateListerDeclarationSelect } from "@/app/lib/privateListerDeclaration";

export const SZUKAM_CITY = "Wrocław";
export const SZUKAM_DISTRICTS = ["Krzyki", "Śródmieście", "Stare Miasto", "Fabryczna", "Psie Pole"] as const;
export const PERSONAL_PICKUP = "Odbiór osobisty";

export function isSzukamEnabled() {
  return process.env.NODE_ENV === "development" && !process.env.VERCEL;
}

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
  userId: true, city: true, available: true, isDraft: true, moderationBlockedAt: true,
  pricePerDay: true, minimumRentalDays: true,
  ...privateListerDeclarationSelect,
} as const;

export function isSzukamListing(listing: {
  city: string | null; available: boolean; isDraft: boolean; moderationBlockedAt?: Date | null;
} & Parameters<typeof hasPrivateListerDeclaration>[0]) {
  return listing.available && !listing.isDraft && !listing.moderationBlockedAt &&
    listing.city?.trim().toLocaleLowerCase("pl-PL") === "wrocław" && hasPrivateListerDeclaration(listing);
}
