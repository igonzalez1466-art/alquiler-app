"use client";
import { useState } from "react";
import { CATEGORIES, HOME_TYPES, sportItemTypes, isEquipmentSportCompatible, type ListingCategory } from "@/app/lib/listingCategories";
import type {RequestAttributes} from "@/app/lib/szukamAttributes";
import { SPORT_OPTIONS, LISTING_SIZES, GENDER_OPTIONS } from "@/app/lib/listingAttributes";
import type { Image, Listing } from "@prisma/client";
import { DEPOSITS_ENABLED } from "@/app/lib/features";
import GarmentTypeFields from "@/app/components/GarmentTypeFields";
import { COLORS, CONDITION_OPTIONS, DELIVERY_OPTIONS, MATERIALS } from "./listingValidation";
import ListingAttributesFields from "./ListingAttributesFields";
import { ListingFieldError } from "./ListingFieldErrors";
import LocationField from "./LocationField";
import MinimumRentalDaysField from "./MinimumRentalDaysField";
import PhotosField from "./PhotosField";
import PublishForm, { PublishButton, type PublishResult } from "./PublishForm";
import ListingTermsField from "../ListingTermsField";
import { LISTING_TERMS_FIELD } from "@/app/lib/listingTerms";
import PrivateListerDeclarationField from "../PrivateListerDeclarationField";
import { PRIVATE_LISTER_DECLARATION_FIELD } from "@/app/lib/privateListerDeclaration";

const inputBase =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none " +
  "placeholder:text-gray-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200";

const labelBase = "text-sm font-medium text-gray-800";

const sectionTitle = "text-sm font-semibold text-gray-900";
const sectionHint = "text-xs text-gray-500";

export default function ListingForm({ action, initial, identityVerified, szukamCategory, szukamAttributes, szukamLocation }: {
  action: (data: FormData) => Promise<PublishResult>;
  initial?: Listing & { images: Pick<Image, "id" | "url">[] };
  identityVerified?: boolean;
  szukamCategory?: ListingCategory;
  szukamAttributes?: RequestAttributes;
  szukamLocation?: {city:string;lat:number|null;lng:number|null;postalCode:null};
}) {
  const [category,setCategory]=useState<ListingCategory>((initial?.category as ListingCategory) || szukamCategory || "FASHION");
  const [equipmentSport, setEquipmentSport] = useState(initial?.sport ?? szukamAttributes?.sport ?? '');
  const [equipmentType, setEquipmentType] = useState(initial?.category === 'SPORT' &&
    !isEquipmentSportCompatible(initial.itemType ?? '', initial.sport ?? '') ? '' : initial?.itemType ?? szukamAttributes?.itemType ?? '');
  return (
    <>
      <nav aria-label="Sekcje ogłoszenia" className="mb-5 flex flex-wrap gap-2 text-sm">{[["listing-item", "1. Przedmiot"], ["listing-photos", "2. Zdjęcia"], ["listing-price", initial ? "3. Cena i lokalizacja" : "3. Cena i dostawa"]].map(([id, title]) => <a key={id} href={`#${id}`} className="rounded-full border bg-white px-4 py-2 hover:bg-indigo-50">{title}</a>)}</nav>
      <PublishForm
        action={action}
        editing={!!initial}
        className="space-y-5"
      >
<section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        {/* ===== Podstawowe ===== */}
        <div id="listing-item" className="scroll-mt-24 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className={sectionTitle}>1. Przedmiot</div>
              <div className={sectionHint}>Tytuł i opis ogłoszenia.</div>
            </div>
          </div>

          <div className="mt-4 space-y-4">
            <label className={labelBase}>Kategoria<select name="category" disabled={!!initial || !!szukamCategory} value={category} onChange={e=>{setCategory(e.target.value as ListingCategory);setEquipmentType('');setEquipmentSport('');}} className={`${inputBase} mt-1`}>{CATEGORIES.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select></label>{(initial||szukamCategory)&&<input type="hidden" name="category" value={category}/>}<ListingFieldError name="category" />
            <div>
              <label className={labelBase} htmlFor="title">
                Tytuł
              </label>
              <input
                id="title"
                name="title" defaultValue={initial?.title} readOnly={!!initial}
                placeholder={category==="HOME"?"Np. Wiertarko-wkrętarka Bosch":category==="SPORT"?"Np. Narty z wiązaniami":"Np. Kurtka Mango, rozmiar 46"}
                required
                className={`${inputBase} mt-1`}
              />
<ListingFieldError name="title" />
            </div>

            <div>
              <label className={labelBase} htmlFor="description">
                Opis
              </label>
              <textarea
                id="description"
                name="description" defaultValue={initial?.description ?? undefined}
                placeholder={category==="FASHION"?"Napisz kilka zdań: stan, krój, okazja, wymiary...":"Opisz stan, wyposażenie i zasady użytkowania..."}
                className={`${inputBase} mt-1 min-h-[120px] resize-y`}
              />
            </div>
          </div>
        </div>

        {/* ===== Szczegóły ===== */}
        <div className="p-5 sm:p-6 pt-0">
          <div className={sectionTitle}>Szczegóły produktu</div>
          <div className={sectionHint}>
            Ułatw użytkownikom znalezienie ogłoszenia.
          </div>

          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={labelBase} htmlFor="marca">
                Marka
              </label>
              <input
                id="marca"
                name="marca" defaultValue={initial?.marca ?? szukamAttributes?.marca ?? undefined}
                placeholder="Np. Mango"
                className={`${inputBase} mt-1`}
              />
            </div>

            {category === "FASHION" ? <><ListingAttributesFields initial={initial ?? (szukamAttributes ? {gender:szukamAttributes.gender??null,pregnancy:!!szukamAttributes.pregnancy}:undefined)} inputClassName={inputBase} labelClassName={labelBase} /><ListingFieldError name="gender" /><ListingFieldError name="pregnancy" />

            <div>
              <label className={labelBase} htmlFor="size">
                Rozmiar
              </label>
              <select
                id="size"
                name="size" defaultValue={initial?.size ?? szukamAttributes?.size ?? undefined}
                required
                className={`${inputBase} mt-1`}
              >
                <option value="">Wybierz</option>
                {LISTING_SIZES.map(size=><option key={size}>{size}</option>)}
              </select>
<ListingFieldError name="size" />
            </div>

            <div>
              <label className={labelBase} htmlFor="color">
                Kolor
              </label>
              <select
                id="color"
                name="color" defaultValue={initial?.color ?? szukamAttributes?.color ?? undefined}
                required
                className={`${inputBase} mt-1`}
              >
                <option value="">Wybierz</option>
                {COLORS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
<ListingFieldError name="color" />
            </div>

            <GarmentTypeFields garmentType={initial?.garmentType ?? szukamAttributes?.garmentType ?? undefined} accessoryType={initial?.accessoryType ?? szukamAttributes?.accessoryType ?? undefined} initialOtherGarment={initial?.otherGarmentType ?? szukamAttributes?.otherGarmentType ?? undefined} initialOtherAccessory={initial?.otherAccessoryType ?? szukamAttributes?.otherAccessoryType ?? undefined} required className="md:col-span-2" inputClassName={`${inputBase} mt-1`} /><ListingFieldError name="garmentType" /><ListingFieldError name="accessoryType" /><ListingFieldError name="otherGarmentType" /><ListingFieldError name="otherAccessoryType" />

            <div className="md:col-span-2">
              <label className={labelBase} htmlFor="material">
                Materiał główny
              </label>
              <select
                id="material"
                name="material" defaultValue={Array.isArray(initial?.materials) ? String(initial.materials[0] ?? "") : szukamAttributes?.material ?? ""}
                required
                className={`${inputBase} mt-1`}
              >
                <option value="">Wybierz</option>
                {MATERIALS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
<ListingFieldError name="material" />
            </div></> : <>
              {category === "SPORT" && <>
                <label className={labelBase}>Dyscyplina sportu
                  <select required name="sport" value={equipmentSport} onChange={event => {
                    const next = event.target.value;
                    setEquipmentSport(next);
                    if (!isEquipmentSportCompatible(equipmentType, next)) setEquipmentType('');
                  }} className={`${inputBase} mt-1`}>
                    <option value="">Wybierz dyscyplinę</option>
                    {SPORT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
                <ListingFieldError name="sport" />
                {equipmentSport === "INNY" && <label className={labelBase}>Jaki sport?<input name="otherSport" maxLength={120} required defaultValue={initial?.otherSport ?? szukamAttributes?.otherSport ?? ''} className={`${inputBase} mt-1`} /></label>}
              </>}
              <label className={labelBase}>Rodzaj przedmiotu
                <select key={category} name="itemType" required value={equipmentType} disabled={category === "SPORT" && !equipmentSport}
                  onChange={event => setEquipmentType(event.target.value)} className={`${inputBase} mt-1 disabled:bg-slate-100`}>
                  <option value="">{category === "SPORT" && !equipmentSport ? "Najpierw wybierz dyscyplinę" : "Wybierz przedmiot"}</option>
                  {(category === "HOME" ? HOME_TYPES : sportItemTypes(equipmentSport)).map(type => <option key={type}>{type}</option>)}
                </select>
              </label>
              <ListingFieldError name="itemType" />
              {category === "HOME" ? <>
                <label className={labelBase}>Model<input name="model" defaultValue={initial?.model ?? szukamAttributes?.model ?? ''} maxLength={120} className={`${inputBase} mt-1`} /></label>
                <label className={labelBase}>Parametry techniczne<textarea name="specifications" defaultValue={initial?.specifications ?? szukamAttributes?.specifications ?? ''} maxLength={500} className={`${inputBase} mt-1`} /></label>
                <ListingFieldError name="specifications" />
              </> : <><label className={labelBase}>Rozmiar / wymiary<input name="dimensions" defaultValue={initial?.dimensions ?? szukamAttributes?.dimensions ?? ''} maxLength={120} className={`${inputBase} mt-1`} /></label>
                <label className={labelBase}>Płeć (opcjonalnie)<select name="gender" defaultValue={initial?.gender ?? szukamAttributes?.gender ?? ''} className={`${inputBase} mt-1`}><option value="">Dowolna</option>{GENDER_OPTIONS.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
                <label className={labelBase}>Rozmiar odzieży / obuwia (opcjonalnie)<select name="size" defaultValue={initial?.size ?? szukamAttributes?.size ?? ''} className={`${inputBase} mt-1`}><option value="">Nie dotyczy</option>{LISTING_SIZES.map(o=><option key={o}>{o}</option>)}</select></label>
                <label className={labelBase}>Kolor (opcjonalnie)<select name="color" defaultValue={initial?.color ?? szukamAttributes?.color ?? ''} className={`${inputBase} mt-1`}><option value="">Dowolny</option>{COLORS.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
                <label className={labelBase}>Materiał (opcjonalnie)<select name="material" defaultValue={(Array.isArray(initial?.materials) ? String(initial.materials[0] ?? '') : '') || szukamAttributes?.material || ''} className={`${inputBase} mt-1`}><option value="">Nie dotyczy</option>{MATERIALS.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
                {(['garmentType','accessoryType','otherGarmentType','otherAccessoryType'] as const).map(key=>{const value=initial?.[key] ?? szukamAttributes?.[key];return value ? <input key={key} type="hidden" name={key} value={value}/> : null;})}
                {(initial?.pregnancy || szukamAttributes?.pregnancy) && <input type="hidden" name="pregnancy" value="yes"/>}
              </>}
            </>}
          </div>
        </div>


</section>
<section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        {/* ===== Zdjęcia + submit ===== */}
        <div id="listing-photos" className="scroll-mt-24 p-5 sm:p-6">
          <div className={sectionTitle}>2. Zdjęcia</div>
          <div className={sectionHint}>
            Dodaj co najmniej 3 wyraźne zdjęcia. Najlepiej w pionie.
          </div>

          <div className="mt-4 flex flex-col md:flex-row md:items-center gap-4">
                          <PhotosField existing={initial?.images} /><ListingFieldError name="photos" />


          </div>
        </div>

</section>
<section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        {/* ===== Ceny ===== */}
        <div id="listing-price" className="scroll-mt-24 p-5 sm:p-6">
          <div className={sectionTitle}>{initial ? "3. Cena i lokalizacja" : "3. Cena i dostawa"}</div>
          <div className={sectionHint}>
            Cena za dzień jest obowiązkowa.
          </div>

          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={labelBase} htmlFor="pricePerDay">
                Cena za dzień (zł)
              </label>
              <input
                id="pricePerDay"
                name="pricePerDay" defaultValue={initial?.pricePerDay ?? undefined}
                type="number"
                min={1}
                step={1}
                required
                placeholder="Np. 50"
                className={`${inputBase} mt-1`}
              />
<ListingFieldError name="pricePerDay" />
            </div>

            <MinimumRentalDaysField initialDays={initial?.minimumRentalDays} />
            {!initial && DEPOSITS_ENABLED && <div>
              <label className={labelBase} htmlFor="fianza">
                Kaucja (zł)
              </label>
              <input
                id="fianza"
                name="fianza"
                type="number"
                min={0}
                step={1}
                placeholder="Np. 30 (opcjonalnie)"
                className={`${inputBase} mt-1`}
              />
<ListingFieldError name="fianza" />
            </div>}
          </div>
        </div>

        {/* ===== Lokalizacja ===== */}
        <div className="p-5 sm:p-6 pt-0">
          <div className={sectionTitle}>Lokalizacja</div>
          <div className={sectionHint}>
            Wybierz miasto lub kod pocztowy w Polsce.
          </div>

          <div className="mt-4">
            <LocationField initial={initial ?? szukamLocation} /><ListingFieldError name="city" />
          </div>
        </div>

        <div className="p-5 sm:p-6 pt-0">
          {!initial && <div className={sectionTitle}>Stan i dostawa</div>}
          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={labelBase} htmlFor="estado">Aktualny stan przedmiotu</label>
              <select id="estado" name="estado" required defaultValue={initial?.estado ?? ""} className={`${inputBase} mt-1`}>
                <option value="" disabled>Wybierz stan</option>
                {CONDITION_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
<ListingFieldError name="estado" />
            </div>
            <div>
              <label className={labelBase} htmlFor="metodoEnvio">Dozwolone sposoby przekazania</label>
              <select id="metodoEnvio" name={initial ? "newDeliveryPolicy" : "metodoEnvio"} required defaultValue={initial?.metodoEnvio === "MENSAJERIA" ? "ENVIO_CORREOS" : initial?.metodoEnvio === "OTRO" ? "BOTH" : initial?.metodoEnvio ?? (szukamCategory ? "RECOGIDA_LOCAL" : "")} className={`${inputBase} mt-1`}>
                <option value="" disabled>Wybierz formę dostawy</option>
                {DELIVERY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
<ListingFieldError name="metodoEnvio" />
              <p className="mt-2 text-xs text-gray-500">Wyjątek dla konkretnej rezerwacji wymaga Twojej akceptacji.</p>
            </div>
          </div>
        </div>

</section>
<div className="space-y-4 rounded-2xl border bg-white p-5 sm:p-6">
  {!initial && (
    <>
      <PrivateListerDeclarationField />
      <ListingFieldError name={PRIVATE_LISTER_DECLARATION_FIELD} />
      <ListingTermsField />
      <ListingFieldError name={LISTING_TERMS_FIELD} />
    </>
  )}
  <PublishButton identityVerified={identityVerified} editing={!!initial} />
</div>
      </PublishForm>
    </>
  );
}
