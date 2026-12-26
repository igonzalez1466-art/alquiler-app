import { suggestPlaces } from "@/app/lib/placeSuggestions";

export function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q") ?? "";
  return Response.json(suggestPlaces(q), {headers:{"Cache-Control":"public, max-age=86400"}});
}
