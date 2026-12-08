export const PRIVATE_LISTER_DECLARATION_VERSION = "2026-12-08";
export const PRIVATE_LISTER_DECLARATION_FIELD = "privateListerDeclarationVersion";
export const PRIVATE_LISTER_DECLARATION_TEXT =
  "Oświadczam, że wynajmuję ten przedmiot jako osoba prywatna, poza działalnością gospodarczą lub zawodową.";
export const PRIVATE_LISTER_DECLARATION_REQUIRED = "Potwierdź, że wynajmujesz przedmiot jako osoba prywatna.";
export const PRIVATE_LISTER_BOOKING_BLOCKED = "Właściciel musi złożyć oświadczenie, zanim będzie można zarezerwować ten przedmiot.";

export const privateListerDeclarationSelect = {
  privateListerDeclaredAt: true,
  privateListerDeclaredById: true,
  privateListerDeclarationVersion: true,
} as const;

export function privateListerDeclaration(value: unknown, ownerId: string) {
  if (value !== PRIVATE_LISTER_DECLARATION_VERSION) return null;
  return {
    privateListerDeclaredAt: new Date(),
    privateListerDeclaredById: ownerId,
    privateListerDeclarationVersion: PRIVATE_LISTER_DECLARATION_VERSION,
  };
}

export function hasPrivateListerDeclaration(listing: {
  userId: string;
  privateListerDeclaredAt: Date | null;
  privateListerDeclaredById: string | null;
  privateListerDeclarationVersion: string | null;
}) {
  return !!listing.privateListerDeclaredAt && listing.privateListerDeclaredById === listing.userId &&
    listing.privateListerDeclarationVersion === PRIVATE_LISTER_DECLARATION_VERSION;
}
