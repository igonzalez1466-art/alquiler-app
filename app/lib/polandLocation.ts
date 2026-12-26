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

export function postalQuery(value: string) {
  const match = /^(\d{2})[- ]?(\d{3})$/.exec(value.trim());
  return match ? match[1] + "-" + match[2] : "";
}

export type LocationResult = PolandPlace & { label: string; id: string; postalCode: string };
export function locationResults(data: unknown, query: string): LocationResult[] {
  const postal = postalQuery(query);
  const seen = new Set<string>();
  const places: LocationResult[] = [];
  if (!Array.isArray(data)) return places;
  for (const row of data) {
    if (!row || typeof row !== "object") continue;
    const place = readPolandPlace(row.city, row.lat, row.lng);
    if (!place) continue;
    const code = typeof row.postalCode === "string" ? postalQuery(row.postalCode) : "";
    if (postal && code !== postal) continue;
    const key = [place.city.toLocaleLowerCase("pl-PL"), place.lat, place.lng, code].join(":");
    if (seen.has(key)) continue;
    seen.add(key);
    places.push({ ...place, postalCode: code, id: key, label: row.label || place.city });
  }
  return places;
}
