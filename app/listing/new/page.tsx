import { pilotAllows, pilotListingMessage } from "@/app/lib/verificationPilot";
import { accountIdentityUrl, getRequiredIdentity, IDENTITY_REQUIRED_MESSAGE } from "@/app/lib/identityRequirement";
import Link from "next/link";
import { prisma } from "@/app/lib/prisma";
import { getSession } from "@/app/lib/auth";
import { redirect } from "next/navigation";
import { sendMail } from "@/app/lib/mailer";
import { DEPOSITS_ENABLED } from "@/app/lib/features";
import { PRIVATE_LISTER_DECLARATION_FIELD, PRIVATE_LISTER_DECLARATION_REQUIRED, privateListerDeclaration } from "@/app/lib/privateListerDeclaration";
import { LISTING_TERMS_FIELD, LISTING_TERMS_REQUIRED, listingTermsAcceptance } from "@/app/lib/listingTerms";
import {
  createMarketplaceListing, hasVerifiedListingPhone, LISTING_PHONE_REQUIRED, PilotListingDeniedError, ListingPhoneRequiredError,
  listingPhoneVerificationUrl, MARKETPLACE_SUSPENDED, MarketplaceSuspendedError,
} from "@/app/lib/marketplaceModeration";
import { matchesRequestAttributes } from "@/app/lib/szukamAttributes";
import { isSzukamEnabled } from '@/app/lib/szukamEnvironment';
import { samePolandCity, localityLabel } from '@/app/lib/polandLocation';
import { isSzukamListingRequest, szukamReturnUrl, szukamNewListingUrl } from '@/app/lib/szukam';
import { isListingCategory } from '@/app/lib/listingCategories';
import { warsawCalendarDate } from '@/app/lib/rentalCalendarDate';
import ListingForm from "./ListingForm";
import { readListingFields, readListingPhotos } from "./listingValidation";
import { uploadListingPhotos } from "./uploadListingPhotos";

function emailSignature() {
  return `
    <hr style="border:none;border-top:1px solid #eee;margin:18px 0;" />
    <p style="margin:0; font-size:13px; color:#555;">
      Pozdrawiamy,<br/>
      <strong>Zespół MojaSzafa</strong>
    </p>
    <p style="margin-top:6px; font-size:11px; color:#888;">
      Ta wiadomość została wysłana automatycznie — prosimy na nią nie odpowiadać.
    </p>
  `;
}

type SearchParams = { error?: string; szukamRequest?: string };

export default async function NewListingPage({
  searchParams,
}: {
  searchParams?: Promise<SearchParams>;
}) {
  const sp = (await searchParams) ?? {};
  const requestId = typeof sp.szukamRequest === "string" ? sp.szukamRequest : undefined;
  const returnPath = requestId ? szukamNewListingUrl(requestId) : "/listing/new";
  const session = await getSession();
  if (!session?.user?.id) redirect("/login?callbackUrl="+encodeURIComponent(returnPath));

  const identityVerified = await getRequiredIdentity(session.user.id);
  const request = requestId && isSzukamEnabled() ? await prisma.szukamRequest.findUnique({where:{id:requestId}}):null;
  if (requestId && (!request || !isSzukamListingRequest(request,session.user.id,warsawCalendarDate(new Date())))) redirect('/szukam?error=request');
  const szukamCategory = request && isListingCategory(request.category) ? request.category : undefined;
  const errorMsg = sp.error === "pilot" ? pilotListingMessage : sp.error;

  /* ===================== SERVER ACTION ===================== */

  async function createListingAction(formData: FormData) {
    "use server";

    const session = await getSession();
    const userId = session?.user?.id;
    if (!userId) redirect("/login?callbackUrl=/listing/new");

    const isDraft = formData.get("intent") === "draft";
    if (!isDraft && !pilotAllows(userId)) return { error: pilotListingMessage };
    if (!isDraft && !await getRequiredIdentity(userId)) return { error: IDENTITY_REQUIRED_MESSAGE, verifyUrl: accountIdentityUrl("/listing/new") };
    if (!isDraft && !await hasVerifiedListingPhone(userId)) {
      return { error: LISTING_PHONE_REQUIRED, verifyUrl: listingPhoneVerificationUrl("/listing/new") };
    }
    const declaration = isDraft ? null : privateListerDeclaration(formData.get(PRIVATE_LISTER_DECLARATION_FIELD), userId);
    if (!isDraft && !declaration) return { error: PRIVATE_LISTER_DECLARATION_REQUIRED, field: PRIVATE_LISTER_DECLARATION_FIELD };
    const terms = isDraft ? null : listingTermsAcceptance(formData.get(LISTING_TERMS_FIELD), userId);
    if (!isDraft && !terms) return { error: LISTING_TERMS_REQUIRED, field: LISTING_TERMS_FIELD };
    if (!isDraft && (await prisma.user.findUnique({
      where: { id: userId }, select: { marketplaceSuspendedAt: true },
    }))?.marketplaceSuspendedAt) return { error: MARKETPLACE_SUSPENDED };

    const fields = readListingFields(formData);
    if (fields.error !== undefined) return fields;
    if (requestId) {
      const current = isSzukamEnabled() ? await prisma.szukamRequest.findUnique({where:{id:requestId}}):null;
      if (!current || !isSzukamListingRequest(current,userId,warsawCalendarDate(new Date())) || fields.values.category!==current.category || !matchesRequestAttributes(current,fields.values) || !samePolandCity(fields.values,current)) return {error:'Prośba jest niedostępna lub ogłoszenie nie pasuje do jej kategorii i miasta.'};
    }
    const photos = readListingPhotos(formData);
    if (photos.error !== undefined) return photos;
    const uploadedImages = await uploadListingPhotos(photos.files);
    const { pricePerDay, marca, size, city, fianza } = fields.values;

    /* ===== CREAR LISTING ===== */

    const listing = await createMarketplaceListing({
      ...fields.values, ...declaration, ...terms, userId, images: { create: uploadedImages },
    }, isDraft).catch(error => {
      if (error instanceof PilotListingDeniedError || error instanceof MarketplaceSuspendedError || error instanceof ListingPhoneRequiredError) return error;
      throw error;
    });
    if (listing instanceof PilotListingDeniedError) return { error: listing.message };
    if (listing instanceof MarketplaceSuspendedError) return { error: MARKETPLACE_SUSPENDED };
    if (listing instanceof ListingPhoneRequiredError) {
      return { error: LISTING_PHONE_REQUIRED, verifyUrl: listingPhoneVerificationUrl("/listing/new") };
    }

    if (isDraft) redirect(`/listing/${listing.id}`);

    /* ===== EMAIL (opcional) ===== */
    const owner = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, name: true },
    });

    if (owner?.email) {
      // Stable app address for email links, matching the booking emails.
      const baseUrl = (process.env.APP_URL || "http://localhost:3000")
        .replace(/\/+$/, "");
      try {

        const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({
          "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
        }[char]!));
        const moneyPLN = (value: number) =>
          new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN" }).format(value);
        // Same rate and rounding as the supplied booking email; estimate for one day.
        const platformFeeRate = 1500;
        const dailyPriceCents = pricePerDay * 100;
        const dailyFeeCents = Math.round((dailyPriceCents * platformFeeRate) / 10_000);
        const dailyOwnerCents = dailyPriceCents - dailyFeeCents;

        await sendMail({
          to: owner.email,
          subject: `Ogłoszenie opublikowane: ${listing.title}`,
          html: `
<div style="font-family:Arial,Helvetica,sans-serif; font-size:14px; color:#111; line-height:1.5;">
  <p>Cześć ${escapeHtml(owner.name || "")},</p>
  <p>Twoje ogłoszenie zostało <strong>opublikowane</strong> i jest już widoczne w serwisie.</p>

  <div style="margin:16px 0; padding:16px; border:1px solid #e5e7eb; border-radius:8px; background:#fafafa;">
    <p style="margin:0 0 8px 0; font-size:16px; font-weight:600;">${escapeHtml(listing.title)}</p>
    ${marca ? '<p style="margin:4px 0;"><strong>Marka:</strong> ' + escapeHtml(marca) + '</p>' : ''}
    <p style="margin:4px 0;"><strong>Rozmiar:</strong> ${escapeHtml(size ?? "—")}</p>
    <p style="margin:4px 0;"><strong>Lokalizacja:</strong> ${escapeHtml(city)}</p>
    <p style="margin:12px 0 4px 0;"><strong>Cena za dzień:</strong> ${moneyPLN(pricePerDay)}</p>
    <p style="margin:4px 0;"><strong>Prowizja MojaSzafa (${platformFeeRate / 100}%) za dzień:</strong> −${moneyPLN(dailyFeeCents / 100)}</p>
    <p style="margin:8px 0 4px 0; padding-top:8px; border-top:1px solid #e5e7eb;">
      <strong>Szacowane wynagrodzenie za dzień:</strong>
      <span style="font-weight:700; color:#047857; font-size:15px;">${moneyPLN(dailyOwnerCents / 100)}</span>
    </p>
    ${DEPOSITS_ENABLED ? `<p style="margin:8px 0 4px 0;"><strong>Kaucja (zwrotna):</strong> ${(fianza ?? 0) > 0 ? moneyPLN(fianza ?? 0) : "Brak kaucji"}</p>` : ""}
    <p style="margin:8px 0 4px 0; font-size:12px; color:#6b7280;">
      Prowizja MojaSzafa jest naliczana wyłącznie od kosztu najmu.
      Podane wynagrodzenie jest szacunkowe — ostateczna kwota zależy od długości rezerwacji.
    </p>
  </div>

  <p style="margin-top:12px;">Status ogłoszenia: <strong>Opublikowane — dostępne do rezerwacji</strong></p>
  <p>Każda prośba o rezerwację wymaga Twojej akceptacji. Powiadomimy Cię o niej e-mailem — możesz ją zaakceptować lub odrzucić.</p>
  <p>Na stronie swojego ogłoszenia możesz je dezaktywować, aby przedmiot nie był dostępny do wynajęcia.</p>
  <p>
    <a href="${escapeHtml(baseUrl + '/listing/' + listing.id)}"
       style="display:inline-block; margin-top:10px; padding:10px 16px; background:#111827; color:#ffffff; text-decoration:none; border-radius:6px; font-weight:600;">
      Zobacz ogłoszenie
    </a>
  </p>
  <div style="margin-top:18px; padding:14px; background:#e0f2fe; border:1px solid #7dd3fc; border-radius:8px;">
    <strong>Wskazówka:</strong><br/>
    Sprawdź zdjęcia, opis i dostępność swojego przedmiotu — kompletne ogłoszenie ułatwia podjęcie decyzji o rezerwacji.
  </div>
  ${emailSignature()}
</div>
`,
});
      } catch (e) {
        console.error("sendMail failed (ignored):", e);
      }
    }

    redirect(requestId ? szukamReturnUrl(requestId,listing.id) : "/listing?ok=1");
  }

  /* ===================== JSX ===================== */

  return (
    <div className="max-w-3xl mx-auto px-4 py-10">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Nowe ogłoszenie</h1>
        <p className="text-sm text-gray-500">
          Uzupełnij dane ogłoszenia i dodaj zdjęcia.
        </p>
      </div>

      {!identityVerified && <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 space-y-3"><p>Możesz przygotować ogłoszenie i zapisać je jako prywatny szkic. Przed publikacją zweryfikuj tożsamość. Zapisz szkic, aby zachować dane i zdjęcia przed przejściem do weryfikacji.</p><Link href={accountIdentityUrl("/listing/new")} className="ui-btn ui-btn-primary">Zweryfikuj tożsamość</Link></div>}

      {errorMsg && (
        <div className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {errorMsg}
        </div>
      )}

      {request && <aside className="surface-card mb-5 p-4 space-y-2"><p className="font-semibold">Dodajesz ogłoszenie do prośby w Szukam</p><p>{request.title}</p><p>{localityLabel(request.city,request.district)} · {request.startDate.toISOString().slice(0,10)} – {request.endDate.toISOString().slice(0,10)}</p><p className="text-sm">Po publikacji wrócisz do prośby, aby potwierdzić ofertę i godziny odbioru.</p><Link className="underline" href={szukamReturnUrl(request.id)}>Wróć do prośby</Link></aside>}
      <ListingForm action={createListingAction} identityVerified={identityVerified} szukamCategory={szukamCategory} szukamAttributes={request ?? undefined} szukamLocation={request ? {city:request.city,lat:null,lng:null,postalCode:null} : undefined} />
    </div>
  );
}
