// Advance this version when the text linked from the publication form changes.
export const LISTING_TERMS_VERSION = "2026-12-10";
export const LISTING_TERMS_FIELD = "listingTermsVersion";
export const LISTING_TERMS_REQUIRED = "Zaakceptuj Regulamin serwisu MojaSzafa.";

export function listingTermsAcceptance(value: unknown, ownerId: string) {
  if (value !== LISTING_TERMS_VERSION) return null;
  return {
    listingTermsAcceptedById: ownerId,
    listingTermsAcceptedAt: new Date(),
    listingTermsAcceptedVersion: LISTING_TERMS_VERSION,
  };
}
