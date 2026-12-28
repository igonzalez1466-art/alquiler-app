"use server";

import { pilotAllows } from "@/app/lib/verificationPilot";
import { publicTextFields, publicTextViolation } from "@/app/lib/chatSafety";
import { accountIdentityUrl, getRequiredIdentity } from "@/app/lib/identityRequirement";
import { prisma } from "@/app/lib/prisma";
import { getServerSession } from "next-auth/next";
import type { Session } from "next-auth";
import { authConfig } from "@/auth.config";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { LISTING_TERMS_FIELD, LISTING_TERMS_REQUIRED, listingTermsAcceptance } from "@/app/lib/listingTerms";
import { sendMail } from "@/app/lib/mailer";
import {
  assertMarketplaceAccountsActive, createMarketplaceListing, hasVerifiedListingPhone,
  PilotListingDeniedError, ListingPhoneRequiredError, listingPhoneVerificationUrl, MODERATED_LISTING,
} from "@/app/lib/marketplaceModeration";
import {
  hasPrivateListerDeclaration, PRIVATE_LISTER_DECLARATION_FIELD, PRIVATE_LISTER_DECLARATION_REQUIRED,
  privateListerDeclaration, privateListerDeclarationSelect,
} from "@/app/lib/privateListerDeclaration";

/* =====================================================
   CREATE LISTING (crear anuncio + email)
===================================================== */

export async function createListing(formData: FormData): Promise<void> {
  const session = (await getServerSession(authConfig)) as Session | null;
  const userId = session?.user?.id;
  if (!userId) redirect("/login");

  // ✅ Asegura tipo string (evita "any" y ayuda a Prisma)
  const uid: string = userId;
  if (!await getRequiredIdentity(uid)) redirect(accountIdentityUrl("/listing/new"));
  const declaration = privateListerDeclaration(formData.get(PRIVATE_LISTER_DECLARATION_FIELD), uid);
  if (!declaration) throw new Error(PRIVATE_LISTER_DECLARATION_REQUIRED);
  const terms = listingTermsAcceptance(formData.get(LISTING_TERMS_FIELD), uid);
  if (!terms) throw new Error(LISTING_TERMS_REQUIRED);

  if (formData.get("category") && formData.get("category") !== "FASHION") throw new Error("Użyj pełnego formularza ogłoszenia.");
  const title = String(formData.get("title") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();

  // ✅ REQUIRED en schema: pricePerDay Int
  const pricePerDayRaw = String(formData.get("pricePerDay") ?? "").trim();
  const pricePerDay = Number(pricePerDayRaw);

  if (!title) throw new Error("Podaj tytuł ogłoszenia.");
  if (!Number.isFinite(pricePerDay) || !Number.isInteger(pricePerDay) || pricePerDay <= 0) {
    throw new Error("Cena za dzień musi być dodatnią liczbą całkowitą.");
  }

  const violation = publicTextViolation({title,description});
  if (violation) throw new Error(violation.error);

  // Crear anuncio
  const listing = await createMarketplaceListing({ title, description: description || null, pricePerDay,
    userId: uid, ...declaration, ...terms }, false).catch(error => {
    if (error instanceof PilotListingDeniedError) redirect("/listing/new?error=pilot");
    if (error instanceof ListingPhoneRequiredError) redirect(listingPhoneVerificationUrl("/listing/new"));
    throw error;
  });

  // Email al propietario
  const owner = await prisma.user.findUnique({
    where: { id: uid },
    select: { email: true, name: true },
  });

  if (owner?.email) {
    const baseUrl = process.env.NEXTAUTH_URL || "http://localhost:3000";
    try {
      await sendMail({
        to: owner.email,
        subject: "Twoje ogłoszenie zostało opublikowane",
        html: `
          <p>Cześć ${owner.name ?? ""},</p>
          <p>Twoje ogłoszenie <strong>${listing.title}</strong> zostało utworzone.</p>
          <p>
            <a href="${baseUrl}/listing/${listing.id}">
              Zobacz ogłoszenie
            </a>
          </p>
        `,
      });
    } catch (e) {
      // No rompas el flujo si el email falla
      console.error("[createListing] Error enviando email:", e);
    }
  }

  redirect("/listing");
}

/* =====================================================
   TOGGLE AVAILABLE (activar / desactivar anuncio)
===================================================== */

export async function toggleListingAvailable(formData: FormData): Promise<void> {
  const session = (await getServerSession(authConfig)) as Session | null;
  const userId = session?.user?.id;
  if (!userId) redirect("/login");

  const uid: string = userId;

  const listingId = String(formData.get("listingId") ?? "").trim();
  if (!listingId) throw new Error("Brak numeru ogłoszenia.");
  const intent = formData.get("availabilityIntent");
  if (intent !== "activate" && intent !== "deactivate" && intent !== "declare") {
    throw new Error("Wybierz działanie dla ogłoszenia.");
  }
  const path = `/listing/${encodeURIComponent(listingId)}`;
  const declaration = intent === "deactivate" ? null : privateListerDeclaration(formData.get(PRIVATE_LISTER_DECLARATION_FIELD), uid);
  if (intent !== "deactivate" && !await getRequiredIdentity(uid)) redirect(accountIdentityUrl(path));
  if (intent !== "deactivate" && !declaration) redirect(`${path}?availability=declaration-required`);

  const terms = intent === "activate" ? listingTermsAcceptance(formData.get(LISTING_TERMS_FIELD), uid) : null;
  if (intent === "activate" && !terms) redirect(`${path}?availability=terms-required`);

  const availability = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Listing" WHERE id = ${listingId} FOR UPDATE`;
    const listing = await tx.listing.findUnique({
      where: { id: listingId },
      select: { userId: true, available: true, isDraft: true, moderationBlockedAt: true, ...privateListerDeclarationSelect, ...publicTextFields,
        _count: { select: { images: true } } },
    });
    if (!listing || listing.userId !== uid) throw new Error("Brak uprawnień do ogłoszenia.");
    if (listing.moderationBlockedAt) throw new Error(MODERATED_LISTING);
    if (intent !== "deactivate") await assertMarketplaceAccountsActive(tx, uid);
    if (intent === "declare") {
      if (listing.isDraft || !listing.available) redirect(path);
      if (!hasPrivateListerDeclaration(listing)) {
        await tx.listing.update({ where: { id: listingId }, data: { ...declaration } });
      }
      return "declared";
    }
    if (intent === "deactivate") {
      if (!listing.isDraft && listing.available) {
        await tx.listing.update({ where: { id: listingId }, data: { available: false } });
      }
      return "inactive";
    }
    if (listing.isDraft || !listing.available) {
      if (!pilotAllows(uid)) redirect(path + "?availability=pilot");
      const violation = publicTextViolation(listing);
      if (violation) redirect(`${path}?availability=contact-required`);
      if (!await hasVerifiedListingPhone(uid, tx)) redirect(listingPhoneVerificationUrl(path));
      if (listing.isDraft && listing._count.images < 3) throw new Error("Dodaj co najmniej 3 zdjęcia przed publikacją.");
      await tx.listing.update({
        where: { id: listingId },
        data: { available: true, isDraft: false, ...declaration, ...terms },
      });
    }
    return "active";
  });

  // Revalidar páginas afectadas
  revalidatePath("/listing");
  revalidatePath(`/listing/${listingId}`);

  if (formData.get("returnTo") === "my") redirect("/listing?tab=my");
  redirect(`${path}?availability=${availability}`);
}
