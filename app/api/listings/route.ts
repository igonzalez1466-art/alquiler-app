import { publicTextViolation } from "@/app/lib/chatSafety";
import { accountIdentityUrl, getRequiredIdentity, IDENTITY_REQUIRED_MESSAGE } from "@/app/lib/identityRequirement";
import { MINIMUM_RENTAL_DAYS, MAXIMUM_RENTAL_DAYS } from "@/app/lib/minimumRentalDays";
import { NextResponse } from "next/server";
import {
  createMarketplaceListing, LISTING_PHONE_REQUIRED, PilotListingDeniedError, ListingPhoneRequiredError,
  listingPhoneVerificationUrl, MarketplaceSuspendedError,
} from "@/app/lib/marketplaceModeration";
import { Estado, Gender, GarmentType } from "@prisma/client";
import { isSportCode, isAccessoryCode, validateOtherListingFields } from "@/app/lib/listingAttributes";
import { CATEGORIES, categoryFields } from "@/app/lib/listingCategories";
import { z } from "zod";
import { getServerSession } from "next-auth/next";
import type { Session } from "next-auth";
import { authConfig } from "@/auth.config";
import { DEPOSITS_ENABLED } from "@/app/lib/features";
import { LISTING_TERMS_REQUIRED, listingTermsAcceptance } from "@/app/lib/listingTerms";
import { PRIVATE_LISTER_DECLARATION_REQUIRED, privateListerDeclaration } from "@/app/lib/privateListerDeclaration";

export const dynamic = "force-dynamic";

// ✅ Validación del body con Zod
const listingSchema = z.object({
  category: z.enum([CATEGORIES[0].value,CATEGORIES[1].value,CATEGORIES[2].value]).default("FASHION"),
  itemType:z.string().optional(), model:z.string().optional(), specifications:z.string().optional(), dimensions:z.string().optional(),
  title: z.string().min(3),
  description: z.string().optional(),
  pricePerDay: z.coerce.number().int().positive(),
  minimumRentalDays: z.coerce.number().int().min(MINIMUM_RENTAL_DAYS).max(MAXIMUM_RENTAL_DAYS).default(MINIMUM_RENTAL_DAYS),
  city: z.string().optional(),
  marca: z.string().trim().max(120).optional(),
  estado: z.nativeEnum(Estado),
  fianza: z.coerce.number().int().min(0).optional(),
  metodoEnvio: z.enum(["RECOGIDA_LOCAL", "ENVIO_CORREOS", "BOTH"]),
  gender: z.nativeEnum(Gender).optional(),
  garmentType: z.nativeEnum(GarmentType).optional(),
  accessoryType: z.string().refine(isAccessoryCode, "Wybierz rodzaj akcesorium").optional(),
  sport: z.string().refine(isSportCode, "Wybierz sport").optional(),
  otherGarmentType: z.string().optional(),
  otherAccessoryType: z.string().optional(),
  otherSport: z.string().optional(),
  pregnancy: z.boolean().optional().default(false),
  isDraft: z.boolean().default(false),
  listingTermsVersion: z.string().optional(),
  privateListerDeclarationVersion: z.string().optional(),
}).superRefine((data, context) => {
  const otherFields = validateOtherListingFields(data);
  if ("error" in otherFields) context.addIssue({ code: "custom", path: [otherFields.field], message: otherFields.error });
  if (data.garmentType === "ACCESORIO" && !data.accessoryType) context.addIssue({ code: "custom", path: ["accessoryType"], message: "Wybierz rodzaj akcesorium." });
  if (data.garmentType !== "ACCESORIO" && data.accessoryType) context.addIssue({ code: "custom", path: ["accessoryType"], message: "Rodzaj akcesorium wymaga kategorii Akcesoria." });
  if (data.pregnancy && data.gender !== "WOMAN") {
    context.addIssue({ code: "custom", path: ["pregnancy"], message: "Odzież ciążowa jest dostępna tylko dla kategorii Kobieta." });
  }
});

export async function POST(req: Request) {
  try {
    const session = (await getServerSession(authConfig)) as Session | null;
    const userId = session?.user?.id;

    if (!userId) {
      return NextResponse.json({ error: "Brak uprawnień." }, { status: 401 });
    }

    const body = await req.json();
    if (body?.isDraft !== true && !await getRequiredIdentity(userId)) {
      return NextResponse.json({ error: IDENTITY_REQUIRED_MESSAGE, code: "IDENTITY_REQUIRED", verifyUrl: accountIdentityUrl("/listing/new") }, { status: 403 });
    }

    // 👉 valida el body
    const { privateListerDeclarationVersion, listingTermsVersion, isDraft, ...data } = listingSchema.parse(body);
    const declaration = isDraft ? null : privateListerDeclaration(privateListerDeclarationVersion, userId);
    if (!isDraft && !declaration) return NextResponse.json({ error: PRIVATE_LISTER_DECLARATION_REQUIRED, code: "PRIVATE_LISTER_DECLARATION_REQUIRED" }, { status: 400 });
    const terms = isDraft ? null : listingTermsAcceptance(listingTermsVersion, userId);
    if (!isDraft && !terms) return NextResponse.json({ error: LISTING_TERMS_REQUIRED, code: "LISTING_TERMS_REQUIRED" }, { status: 400 });
    const otherFields = validateOtherListingFields(data);
    if ("error" in otherFields) return NextResponse.json({ error: otherFields.error }, { status: 400 });

    const extra=categoryFields(data.category,data);
    if ("error" in extra) return NextResponse.json({error:extra.error},{status:400});
    if(data.category==="SPORT" && !data.sport) return NextResponse.json({error:"Wybierz dyscyplinę sportu."},{status:400});
    if(data.category!=="FASHION" && (data.garmentType || data.accessoryType || data.pregnancy || (data.category==="HOME" && (data.gender || data.sport)))) return NextResponse.json({error:"Pola nie pasują do kategorii."},{status:400});
    const violation = !isDraft ? publicTextViolation({...data,...extra.values,...otherFields.values}) : null;
    if (violation) return NextResponse.json(violation,{status:400});
    const listing = await createMarketplaceListing({
      ...data, ...extra.values, ...otherFields.values, fianza: DEPOSITS_ENABLED ? data.fianza : null, userId, ...declaration, ...terms,
    }, isDraft);

    return NextResponse.json(listing);
  } catch (err) {
    if (err instanceof PilotListingDeniedError) {
      return NextResponse.json({ error: err.message, code: "PILOT_INVITATION_REQUIRED" }, { status: 403 });
    }
    if (err instanceof ListingPhoneRequiredError) {
      return NextResponse.json({ error: LISTING_PHONE_REQUIRED, code: "PHONE_VERIFICATION_REQUIRED",
        verifyUrl: listingPhoneVerificationUrl("/listing/new") }, { status: 403 });
    }
    if (err instanceof MarketplaceSuspendedError) {
      return NextResponse.json({ error: err.message, code: "MARKETPLACE_SUSPENDED" }, { status: 403 });
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Nieprawidłowe dane.", issues: err.issues.map(issue => ({ ...issue, message: issue.code === "custom" ? issue.message : "Sprawdź wartość w tym polu." })) },
        { status: 400 }
      );
    }

    console.error(err);
    return NextResponse.json(
      { error: "Nie udało się utworzyć ogłoszenia." },
      { status: 500 }
    );
  }
}
