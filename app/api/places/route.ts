// app/api/places/route.ts
import { approximatePoint, validCity } from "@/app/lib/polandLocation";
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
  url.searchParams.set("q", q);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("limit", "5");

  // 👇 Solo resultados de Polonia
  url.searchParams.set("countrycodes", "pl");
  // 👇 Respuestas en polaco
  url.searchParams.set("accept-language", "pl");

  const res = await fetch(url.toString(), {
    headers: { "User-Agent": "MojaSzafa/1.0 (kontakt@mojaszafa.com)" },
    cache: "no-store",
  });

  if (!res.ok) return Response.json([]);

  const data = (await res.json()) as unknown;

  const items = (Array.isArray(data) ? (data as NominatimItem[]) : []).map(
    (d) => {
      const a = d.address ?? {};
      const city =
        a.city ||
        a.town ||
        a.village ||
        a.municipality ||
        a.county ||
        "";

      const postalCode = a.postcode || "";

      return {
        id: String(d.place_id),
        label: city
          ? `${city}${postalCode ? ` (${postalCode})` : ""}`
          : (d.display_name ?? ""),
        city,
        postalCode,
        lat: parseFloat(d.lat),
        lng: parseFloat(d.lon),
      };
    }
  );

  return Response.json(items);
}
