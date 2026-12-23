export type Point = { lat: number; lng: number };
export type PolandPlace = Point & { city: string };
export function approximatePoint(lat: unknown, lng: unknown): Point | null {
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng) ||
      lat < 49 || lat > 55 || lng < 14 || lng > 25) return null;
  return { lat: Math.round(lat * 100) / 100, lng: Math.round(lng * 100) / 100 };
}
export function normalizedCity(value: unknown): string {
  return typeof value === "string" ? value.normalize("NFC").trim().replace(/\s+/g," ") : "";
}
export function validCity(value: unknown): string {
  const city = normalizedCity(value);
  return city.length <= 120 && /^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u.test(city) ? city : "";
}
export function validDistrict(value: unknown): string | null {
  const district = normalizedCity(value);
  return district.length <= 80 && (!district || /^[\p{L}\p{M}\d][\p{L}\p{M}\d .'-]*$/u.test(district)) ? district : null;
}
export function readPolandPlace(city: unknown, lat: unknown, lng: unknown): PolandPlace | null {
  const name = validCity(city);
  if (!name || lat === null || lng === null || lat === "" || lng === "") return null;
  if (!["string","number"].includes(typeof lat) || !["string","number"].includes(typeof lng)) return null;
  const point = approximatePoint(Number(lat), Number(lng));
  return point ? {city:name,...point} : null;
}
export function profilePlace(user: { homeCity?: string | null; homeLat?: number | null; homeLng?: number | null } | null | undefined) {
  return readPolandPlace(user?.homeCity,user?.homeLat,user?.homeLng);
}
export function distanceKm(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function samePolandCity(a: {city?: string | null; lat?: number | null; lng?: number | null}, b: {city?: string | null; lat?: number | null; lng?: number | null}) {
  const first=validCity(a.city), second=validCity(b.city);
  if (!first || !second || first.toLocaleLowerCase("pl-PL") !== second.toLocaleLowerCase("pl-PL")) return false;
  const x=approximatePoint(a.lat,a.lng), y=approximatePoint(b.lat,b.lng);
  return !x || !y || distanceKm(x,y)<=50;
}
export function localityLabel(city: string, district?: string | null) {
  return [district, city].filter(Boolean).join(", ");
}
