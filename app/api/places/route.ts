// app/api/places/route.ts
import { approximatePoint, validCity, postalQuery } from "@/app/lib/polandLocation";
export const runtime = "nodejs"; // o "edge" si prefieres

type NominatimItem = {
  place_id: string | number;
  display_name?: string;
  lat: string;
  lon: string;
  address?: {
    city?: string;
    town?: string;
    village?: string;
    municipality?: string;
    county?: string;
    state?: string;
    postcode?: string;
    country_code?: string;
  };
};

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const lat = searchParams.get("lat"), lng = searchParams.get("lng");
  if (lat !== null || lng !== null) {
    const point = lat && lng ? approximatePoint(Number(lat),Number(lng)) : null;
    if (!point) return Response.json({}, {status:400});
    try {
      const url = new URL("https://nominatim.openstreetmap.org/reverse");
      url.search = new URLSearchParams({lat:String(point.lat),lon:String(point.lng),format:"jsonv2",addressdetails:"1",zoom:"10","accept-language":"pl"}).toString();
      const response=await fetch(url,{headers:{"User-Agent":"MojaSzafa/1.0 (kontakt@mojaszafa.com)"},cache:"no-store"});
      if(!response.ok)return Response.json({}, {status:502});
      const data=await response.json() as NominatimItem;
      const a=data.address;
      const city=validCity(a?.city||a?.town||a?.village||a?.municipality);
      if(a?.country_code!=="pl"||!city)return Response.json({}, {status:400});
      return Response.json({city,...point});
    } catch {return Response.json({}, {status:502});}
  }
  const q = (searchParams.get("q") || "").trim().slice(0,120);
  if (!q || q.length < 2) return Response.json([]);

  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", postalQuery(q) || q);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("limit", "5");

  // 👇 Solo resultados de Polonia
  url.searchParams.set("countrycodes", "pl");
  // 👇 Respuestas en polaco
  url.searchParams.set("accept-language", "pl");

  try {
    const lookup = () => fetch(url.toString(), {
      headers: { "User-Agent": "MojaSzafa/1.0 (kontakt@mojaszafa.com)" },
      next: { revalidate: 86400 },
      signal: AbortSignal.timeout(10000),
    });
    let res = await lookup().catch(() => null);
    if (!res || [502, 503, 504].includes(res.status)) {
      await new Promise(resolve => setTimeout(resolve, 1200));
      res = await lookup();
    }
    if (!res.ok) return Response.json([], { status: 502 });
    const data = (await res.json()) as NominatimItem[];
    if (!Array.isArray(data)) return Response.json([], { status: 502 });
    const items = data.flatMap(d => {
      const a = d.address ?? {};
      const city = validCity(a.city || a.town || a.village || a.municipality);
      const lat = Number.parseFloat(d.lat), lng = Number.parseFloat(d.lon);
      if (!city || a.country_code !== "pl" || !approximatePoint(lat, lng)) return [];
      const postalCode = a.postcode || "";
      const region = [a.county, a.state].filter(Boolean).join(", ");
      return [{
        id: String(d.place_id),
        label: city + (postalCode ? " (" + postalCode + ")" : "") + (region ? " · " + region : ""),
        city, postalCode, lat, lng,
      }];
    });
    return Response.json(items);
  } catch {
    return Response.json([], { status: 502 });
  }
}