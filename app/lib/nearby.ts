import { shiftBookingDay } from "./bookingShippingBuffer";
import { parseRentalDate } from "./rentalCalendarDate";
import { isListingCategory } from "./listingCategories";

export const RADII = [1, 3, 5, 10, 25] as const;
export { approximatePoint, distanceKm } from "./polandLocation";
import { readPolandPlace, postalQuery, type PolandPlace } from "./polandLocation";

export function nearbyFilters(params: Record<string, string | undefined>, today: string, base?: PolandPlace | null) {
  const requested = readPolandPlace(params.city,params.lat,params.lng);
  const place = params.city !== undefined ? requested : base ?? null;
  const center = place ? {lat:place.lat,lng:place.lng} : {lat:52.23,lng:21.01};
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
  return { center, place, postal: requested && typeof params.postal === "string" ? postalQuery(params.postal) : "", radius, category, q, preset,
    from, to, start: valid ? start : null, end: valid ? end : null,
    invalidDates: !!(from || to) && !valid, sort: params.sort === "price" ? "price" : "near" };
}

export function nearbySzukamUrl(filters: ReturnType<typeof nearbyFilters>) {
  const params = new URLSearchParams({ new: "1" });
  if (filters.place) { params.set("city", filters.place.city); params.set("lat", String(filters.place.lat)); params.set("lng", String(filters.place.lng)); params.set("draftCity", filters.place.city); params.set("draftLat", String(filters.place.lat)); params.set("draftLng", String(filters.place.lng)); }
  if (filters.category) params.set("draftCategory", filters.category);
  if (filters.q) params.set("draftTitle", filters.q);
  if (filters.start && filters.end) {
    params.set("draftFrom", filters.from);
    params.set("draftTo", filters.to);
  }
  return "/szukam?" + params.toString() + "#szukam-new";
}
