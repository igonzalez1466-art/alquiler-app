import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validCity, type LocationResult } from "@/app/lib/polandLocation";

// GeoNames PL, CC BY 4.0. See scripts/build-postal-index.mjs. Server only.
const regions = ["dolnośląskie","kujawsko-pomorskie","łódzkie","lubelskie","lubuskie","małopolskie","mazowieckie","opolskie","podkarpackie","podlaskie","pomorskie","śląskie","świętokrzyskie","warmińsko-mazurskie","wielkopolskie","zachodniopomorskie"];
const fold = (s: string) => s.toLowerCase().replaceAll("ł","l").normalize("NFD").replace(/\p{M}/gu,"");

type Entry = { city: string; region: string; county: string; lat: number; lng: number; count: number };
function buildIndex() {
  const towns = new Map<string,Entry>();
  const codes = new Map<string,Entry>();
  function add(map: Map<string,Entry>, key: string, entry: Entry) {
    const old = map.get(key);
    if (!old) map.set(key,{...entry});
    else {
      old.lat += entry.lat;
      old.lng += entry.lng;
      old.count++;
    }
  }
  const data = readFileSync(join(process.cwd(),"app/data/pl-postal.tsv"),"utf8");
  for (const line of data.trimEnd().split(/\r?\n/)) {
    const [code,city,regionId,county,y,x] = line.split("\t");
    const region = regions[Number(regionId)-72];
    if (!region || !validCity(city)) continue;
    const entry = {city, region, county, lat:Number(y), lng:Number(x), count:1};
    const key = [fold(city),region,county].join("|");
    add(towns,key,entry);
    add(codes,code+"|"+key,entry);
  }
  return {towns,codes};
}
let index: ReturnType<typeof buildIndex> | undefined;
export function suggestPlaces(value: string): LocationResult[] {
  const query = fold(value.trim().replace(/\s+/g," "));
  const postal = /^\d{2}[- ]?\d{0,3}$/.test(query);
  if (query.length < 2 || query.length > 120 || (!postal && !validCity(query))) return [];
  const prefix = postal ? query.replace(/[- ]/,"") : query;
  index ??= buildIndex();
  const matches: (LocationResult & {rank:number; weight:number})[] = [];
  for (const [id,entry] of postal ? index.codes : index.towns) {
    const key = postal ? id.slice(0,6).replace("-","") : id.split("|",1)[0];
    if (postal ? !key.startsWith(prefix) : !key.includes(prefix)) continue;
    const {city,region,county,count} = entry;
    const postalCode = postal ? id.slice(0,6) : "";
    const label = [postal ? postalCode+" · "+city : city,region,county.startsWith("Powiat ") ? county : ""].filter(Boolean).join(" · ");
    matches.push({city,postalCode,label,id,lat:Math.round(entry.lat/count)/100,lng:Math.round(entry.lng/count)/100,
      rank:postal ? Number(key) : key===prefix ? 0 : key.startsWith(prefix) ? 1 : 2, weight:postal ? index.towns.get(id.slice(7))?.count ?? 1 : count});
  }
  return matches.sort((a,b)=>a.rank-b.rank || b.weight-a.weight || a.label.localeCompare(b.label,"pl"))
    .slice(0,5).map(({city,postalCode,label,id,lat,lng})=>({city,postalCode,label,id,lat,lng}));
}
