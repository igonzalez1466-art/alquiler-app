import { publicTextViolation } from "@/app/lib/chatSafety";
import { categoryFields, isListingCategory } from "@/app/lib/listingCategories";
import type { Gender, GarmentType, Color, Estado, MetodoEnvio } from "@prisma/client";
import { MATERIALS, isAccessoryCode, isSportCode, validateOtherListingFields } from "@/app/lib/listingAttributes";
import { MINIMUM_RENTAL_DAYS, isValidMinimumRentalDays } from "@/app/lib/minimumRentalDays";
import { DEPOSITS_ENABLED } from "@/app/lib/features";
import { LOCATION_MESSAGE, readListingLocation } from "./locationValidation";

export const CONDITION_OPTIONS = [
  { value: "NUEVO", label: "Nowy" },
  { value: "COMO_NUEVO", label: "Jak nowy" },
  { value: "USADO", label: "Używany" },
  { value: "MUY_USADO", label: "Bardzo zużyty" },
] as const satisfies ReadonlyArray<{ value: Estado; label: string }>;

export const DELIVERY_OPTIONS = [
  { value: "RECOGIDA_LOCAL", label: "Tylko odbiór osobisty" },
  { value: "ENVIO_CORREOS", label: "Tylko InPost" },
  { value: "BOTH", label: "Odbiór osobisty lub InPost" },
] as const satisfies ReadonlyArray<{ value: MetodoEnvio; label: string }>;

export { COLORS, MATERIALS } from "@/app/lib/listingAttributes";

const ALLOWED_COLORS: ReadonlySet<Color> = new Set([
  "CZARNY",
  "BIALY",
  "SZARY",
  "BEZOWY",
  "BRAZOWY",
  "CZERWONY",
  "ROZOWY",
  "ZIELONY",
  "NIEBIESKI",
]);

const ALLOWED_MATERIALS = new Set(MATERIALS.map((m) => m.value));

const ALLOWED_GENDERS: ReadonlySet<Gender> = new Set([
  "WOMAN",
  "MAN",
  "UNISEX",
  "KIDS",
]);

// ✅ actualizado a tu enum nuevo: +MARYNARKA, -CHAMARRA
const ALLOWED_GARMENT_TYPES: ReadonlySet<GarmentType> = new Set([
  "ABRIGO",
  "CHAQUETA",   // Kurtka (legacy)
  "MARYNARKA",  // Marynarka / blazer
  "CAMISA",
  "BLUSA",
  "VESTIDO",
  "PANTALON",
  "FALDA",
  "TRAJE",
  "SUDADERA",
  "JERSEY",
  "MONO",
  "ACCESORIO",
  "OTRO",
  "ZAPATO",
]);


export function readListingFields(formData: FormData, fixed?: { title: string; metodoEnvio: MetodoEnvio; fianza: number | null }) {
  const title = fixed?.title ?? String(formData.get("title") || "").trim();
  const description = String(formData.get("description") || "").trim();

  const pricePerDayRaw = String(formData.get("pricePerDay") || "").trim();
  const pricePerDay = Number(pricePerDayRaw);
  const minimumRentalDays = Number(formData.get("minimumRentalDays") ?? MINIMUM_RENTAL_DAYS);
  if (!isValidMinimumRentalDays(minimumRentalDays)) return { error: "Minimalny okres wynajmu musi wynosić co najmniej 3 dni (pełna liczba dni).", field: "minimumRentalDays" };

  // ✅ Deposit (kaucja / fianza) opcjonalna
  const fianzaRaw = DEPOSITS_ENABLED ? String(formData.get("fianza") || "").trim() : "";
  const fianza = fixed ? fixed.fianza : fianzaRaw === "" ? null : Number(fianzaRaw);

  const location = readListingLocation(formData);

  const marca = String(formData.get("marca") || "").trim();

  const genderRaw = String(formData.get("gender") || "").trim();
  const sportRaw = String(formData.get("sport") || "").trim();
  const pregnancy = formData.get("pregnancy") === "yes";
  const garmentTypeRaw = String(formData.get("garmentType") || "").trim();

  const size = String(formData.get("size") || "").trim();
  const colorRaw = String(formData.get("color") || "").trim();
  const material = String(formData.get("material") || "").trim();

  /* ===== VALIDACIONES ===== */

  const violation = (fixed || formData.get("intent") !== "draft") ? publicTextViolation({ ...Object.fromEntries(formData), title, description, marca }) : null;
  if (violation) return violation;
  if (!title) return { error: "Tytuł jest obowiązkowy", field: "title" };

  if (
    !Number.isFinite(pricePerDay) ||
    !Number.isInteger(pricePerDay) ||
    pricePerDay <= 0 || pricePerDay > Math.floor(2_147_483_647 / 100)
  ) {
    return { error: "Cena za dzień musi być pełną kwotą od 1 do 21 474 836 zł.", field: "pricePerDay" };
  }

  if (fianza !== null) {
    if (!Number.isFinite(fianza) || !Number.isInteger(fianza) || fianza < 0) {
      return { error: "Kaucja musi być liczbą całkowitą ≥ 0", field: "fianza" };
    }
  }

  if (!location) return { error: LOCATION_MESSAGE, field: "city" };
  const { city, postalCode, lat, lng } = location;

  const category = formData.get("category") ?? "FASHION";
  if (!isListingCategory(category)) return {error:"Wybierz kategorię.",field:"category"};
  const extra = categoryFields(category, Object.fromEntries(formData));
  if (extra.error !== undefined) return {error:extra.error,field:extra.field};
  if (category !== "FASHION") {
    const estado = CONDITION_OPTIONS.find(o=>o.value===formData.get("estado"))?.value;
    const metodoEnvio = fixed?.metodoEnvio ?? DELIVERY_OPTIONS.find(o=>o.value===formData.get("metodoEnvio"))?.value;
    if (!estado || !metodoEnvio) return {error:"Wybierz stan i sposób przekazania.",field:!estado?"estado":"metodoEnvio"};
    const sport = category === "SPORT" ? sportRaw : null;
    if (category === "SPORT" && !isSportCode(sportRaw)) return {error:"Wybierz dyscyplinę sportu.",field:"sport"};
    const sportCategory = category === "SPORT";
    const gender = sportCategory && ALLOWED_GENDERS.has(genderRaw as Gender) ? genderRaw as Gender : null;
    const color = sportCategory && ALLOWED_COLORS.has(colorRaw as Color) ? colorRaw as Color : null;
    const garmentType = sportCategory && ALLOWED_GARMENT_TYPES.has(garmentTypeRaw as GarmentType) ? garmentTypeRaw as GarmentType : null;
    const accessoryRaw = String(formData.get("accessoryType") ?? "");
    const accessoryType = garmentType === "ACCESORIO" && isAccessoryCode(accessoryRaw) ? accessoryRaw : null;
    const other=validateOtherListingFields({sport,garmentType,accessoryType,otherGarmentType:String(formData.get("otherGarmentType")??""),otherAccessoryType:String(formData.get("otherAccessoryType")??""),otherSport:String(formData.get("otherSport")??"")});
    if ("error" in other) return other;
    return {values:{...extra.values,title,description:description||null,pricePerDay,minimumRentalDays,fianza,marca:marca||null,city,postalCode:postalCode||null,country:"PL",lat,lng,gender,sport,pregnancy:sportCategory && pregnancy && gender==="WOMAN",size:sportCategory ? size||null : null,color,garmentType,accessoryType,...other.values,materials:sportCategory && ALLOWED_MATERIALS.has(material as (typeof MATERIALS)[number]["value"]) ? [material] : [],estado,metodoEnvio}};
  }
  // ✅ Color (enum Prisma Color)
  const color: Color | null = ALLOWED_COLORS.has(colorRaw as Color)
    ? (colorRaw as Color)
    : null;
  if (!color) return { error: "Nieprawidłowy kolor", field: "color" };

  if (
    !ALLOWED_MATERIALS.has(material as (typeof MATERIALS)[number]["value"])
  ) {
    return { error: "Nieprawidłowy materiał", field: "material" };
  }

  const gender: Gender | null = ALLOWED_GENDERS.has(genderRaw as Gender)
    ? (genderRaw as Gender)
    : null;

  const garmentType: GarmentType | null = ALLOWED_GARMENT_TYPES.has(
    garmentTypeRaw as GarmentType
  )
    ? (garmentTypeRaw as GarmentType)
    : null;

  if (!gender) return { error: "Nieprawidłowa płeć", field: "gender" };
  if (formData.get("isSport") === "yes") return { error: "Odzież sportową dodaj w kategorii Sport i rekreacja.", field: "category" };
  if (pregnancy && gender !== "WOMAN") return { error: "Odzież ciążowa jest dostępna tylko dla kategorii Kobieta.", field: "pregnancy" };
  if (!garmentType) return { error: "Nieprawidłowy typ ubrania", field: "garmentType" };
  const accessoryRaw = String(formData.get("accessoryType") || "").trim();
  if (garmentType === "ACCESORIO" && !isAccessoryCode(accessoryRaw)) return { error: "Wybierz rodzaj akcesorium.", field: "accessoryType" };
  const accessoryType = garmentType === "ACCESORIO" ? accessoryRaw : null;
  const sport = null;
  const otherFields = validateOtherListingFields({ garmentType, accessoryType, sport, otherGarmentType: String(formData.get("otherGarmentType") ?? ""), otherAccessoryType: String(formData.get("otherAccessoryType") ?? ""), otherSport: String(formData.get("otherSport") ?? "") });
  if ("error" in otherFields) return otherFields;

  if (!size) return { error: "Rozmiar jest obowiązkowy", field: "size" };
  const estado = CONDITION_OPTIONS.find(
    (option) => option.value === formData.get("estado")
  )?.value;
  const metodoEnvio = fixed?.metodoEnvio ?? DELIVERY_OPTIONS.find(
    (option) => option.value === formData.get("metodoEnvio")
  )?.value;
  if (!estado) return { error: "Wybierz aktualny stan przedmiotu.", field: "estado" };
  if (!metodoEnvio) return { error: "Wybierz dozwolony sposób przekazania.", field: "metodoEnvio" };
  return { values: {
    ...extra.values,
    title,
    description: description || null,
    pricePerDay,
    minimumRentalDays,
    fianza,
    marca: marca || null,
    city,
    postalCode: postalCode || null,
    country: "PL",
    lat,
    lng,
    gender,
    sport,
    pregnancy,
    size,
    color,
    garmentType,
    accessoryType,
    ...otherFields.values,
    materials: [material],
    estado,
    metodoEnvio,
  } };
}

export function readListingPhotos(formData: FormData, keptCount = 0) {
  const files = formData.getAll("photos")
    .filter((value): value is File => value instanceof File && value.size > 0);
  if (files.length + keptCount < 3) {
    return { error: "Dodaj co najmniej 3 zdjęcia, aby opublikować ogłoszenie.", field: "photos" };
  }
  if (files.some((file) => !file.type.startsWith("image/"))) {
    return { error: "Wybierz wyłącznie pliki ze zdjęciami.", field: "photos" };
  }
  return { files };
}
