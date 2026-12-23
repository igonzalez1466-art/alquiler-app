import { shiftBookingDay } from "./bookingShippingBuffer";
import { parseRentalDate } from "./rentalCalendarDate";
import { isListingCategory } from "./listingCategories";

export const RADII = [1, 3, 5, 10, 25] as const;
export const NEARBY_AREAS = [
  { label: "Stare Miasto", lat: 51.11, lng: 17.03 },
  { label: "Krzyki", lat: 51.07, lng: 17.04 },
  { label: "Śródmieście", lat: 51.12, lng: 17.06 },
  { label: "Fabryczna", lat: 51.12, lng: 16.95 },
  { label: "Psie Pole", lat: 51.15, lng: 17.12 },
] as const;
export type Point = { lat: number; lng: number };

export function approximatePoint(lat: unknown, lng: unknown): Point | null {
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng) ||
      lat < 49 || lat > 55 || lng < 14 || lng > 25) return null;
  return { lat: Math.round(lat * 100) / 100, lng: Math.round(lng * 100) / 100 };
}

export function distanceKm(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function nearbyFilters(params: Record<string, string | undefined>, today: string) {
  const area = NEARBY_AREAS.find(a => a.label === params.area) ?? NEARBY_AREAS[0];
  const coordinates = params.area === "gps" && params.lat && params.lng
    ? approximatePoint(Number(params.lat), Number(params.lng)) : null;
  const center = coordinates ?? { lat: area.lat, lng: area.lng };
  const radius = RADII.find(value => String(value) === params.radius) ?? 5;
  const category = isListingCategory(params.category) ? params.category : "";
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 120) : "";
  const preset = ["today", "tomorrow", "weekend"].includes(params.when ?? "") ? params.when : "";
  const saturday = (6 - new Date(today + "T00:00:00Z").getUTCDay() + 7) % 7;
  const presetStart = preset === "today" ? today : preset === "tomorrow" ? shiftBookingDay(today, 1)
    : preset === "weekend" ? shiftBookingDay(today, saturday) : "";
  const from = presetStart || params.from || "";
  const to = presetStart ? shiftBookingDay(presetStart, 2) : params.to || "";
  const start = parseRentalDate(from), end = parseRentalDate(to);
  const valid = !!start && !!end && from >= today && start <= end;
  return { center, area: coordinates ? "gps" : area.label, radius, category, q, preset,
    from, to, start: valid ? start : null, end: valid ? end : null,
    invalidDates: !!(from || to) && !valid, sort: params.sort === "price" ? "price" : "near" };
}

export function nearbySzukamUrl(filters: ReturnType<typeof nearbyFilters>) {
  const params = new URLSearchParams({ new: "1" });
  if (filters.area !== "gps") params.set("draftDistrict", filters.area);
  if (filters.category) params.set("draftCategory", filters.category);
  if (filters.q) params.set("draftTitle", filters.q);
  if (filters.start && filters.end) {
    params.set("draftFrom", filters.from);
    params.set("draftTo", filters.to);
  }
  return "/szukam?" + params.toString() + "#szukam-new";
}
