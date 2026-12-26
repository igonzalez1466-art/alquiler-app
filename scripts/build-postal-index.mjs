import {readFileSync, writeFileSync} from "node:fs";

// Rebuild from PL.txt in https://download.geonames.org/export/zip/PL.zip
// GeoNames (https://www.geonames.org), CC BY 4.0. Keep only town-level fields and rounded points.
const rows = new Set();
for (const line of readFileSync(process.argv[2], "utf8").split(/\r?\n/)) {
  const [country, code, name, , region, county, , , , lat, lng] = line.split("\t");
  if (country !== "PL" || !/^\d{2}-\d{3}$/.test(code) || !name || !lat || !lng) continue;
  const point = [Number(lat), Number(lng)];
  if (!(point[0] >= 49 && point[0] <= 55 && point[1] >= 14 && point[1] <= 25)) continue;
  rows.add([code, name, region, county, ...point.map(x=>Math.round(x*100))].join("\t"));
}
if (rows.size < 40000) throw Error("Incomplete Polish postal dataset");
writeFileSync("app/data/pl-postal.tsv", [...rows].sort().join("\n")+"\n");
