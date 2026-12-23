"use client";

import { MapContainer, TileLayer, Circle, Marker, Popup, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import type { MapRegion } from "../MapClient";
import "leaflet/dist/leaflet.css";
import "@/app/leaflet-fix.css";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

// ✅ Leaflet icon fix (SIN any)
const iconProto = L.Icon.Default.prototype as unknown as {
  _getIconUrl?: () => string;
};

if (iconProto._getIconUrl) {
  delete iconProto._getIconUrl;
}

L.Icon.Default.mergeOptions({
  iconRetinaUrl: "/leaflet/marker-icon-2x.png",
  iconUrl: "/leaflet/marker-icon.png",
  shadowUrl: "/leaflet/marker-shadow.png",
});

type MarkerData = {
  id: string;
  title: string;
  lat: number;
  lng: number;
  pricePerDay?: number;
  city?: string | null;
  imageUrl?: string | null;
  imageAlt?: string | null;
};

function FitToMarkers({ markers }: { markers: MarkerData[] }) {
  const map = useMap();

  useEffect(() => {
    if (!map || markers.length === 0) return;

    if (markers.length === 1) {
      const { lat, lng } = markers[0];
      map.setView([lat, lng], 14, { animate: true });
      return;
    }

    const bounds = L.latLngBounds(
      markers.map((m) => [m.lat, m.lng] as [number, number])
    );
    if (!bounds.isValid()) return;

    map.fitBounds(bounds, { padding: [40, 40], maxZoom: 14 });
  }, [map, markers]);

  return null;
}

// Group labels whose displayed bounds overlap at the current zoom.
function MapMarkers({ markers }: { markers: MarkerData[] }) {
  const router = useRouter();
  const map = useMap();
  const [zoom, setZoom] = useState(map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
  const groups = useMemo(() => {
    const groups: { point: L.Point; items: MarkerData[] }[] = [];
    for (const marker of markers) {
      const point = map.project([marker.lat, marker.lng], zoom);
      const group = groups.find(g => Math.abs(g.point.x - point.x) < 70 && Math.abs(g.point.y - point.y) < 34);
      if (group) group.items.push(marker);
      else groups.push({ point, items: [marker] });
    }
    return groups;
  }, [map, markers, zoom]);

  return <>{groups.map(({ items }) => {
    const first = items[0];
    const label = items.length > 1 ? `${items.length} ${items.length % 10 >= 2 && items.length % 10 <= 4 && (items.length % 100 < 12 || items.length % 100 > 14) ? "oferty" : "ofert"}` :
      typeof first.pricePerDay === "number" && Number.isFinite(first.pricePerDay) ?
        `${new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 2 }).format(first.pricePerDay)} zł` : "Oferta";
    const icon = L.divIcon({ className: "catalog-map-price", html: label, iconSize: [68, 32], iconAnchor: [34, 16] });
    return <Marker key={items.map(item => item.id).join(":")} position={[first.lat, first.lng]} icon={icon}>
      <Popup className="p-0">
        <div className="max-h-[260px] w-52 space-y-2 overflow-y-auto md:w-64">
          {items.map(item => <article key={item.id} className={`overflow-hidden rounded-lg border border-slate-200 bg-white ${items.length > 1 ? "flex items-start" : ""}`}>
            {item.imageUrl && <div className={`overflow-hidden ${items.length > 1 ? "h-20 w-20 shrink-0" : "h-24 w-full"}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={item.imageUrl} alt={item.imageAlt ?? item.title} className="h-full w-full object-cover" />
            </div>}
            <div className="min-w-0 flex-1 space-y-1 p-2.5">
              <h3 className="line-clamp-2 text-sm font-semibold leading-tight">{item.title}</h3>
              {item.city && <p className="text-xs text-slate-600">{item.city}</p>}
              {typeof item.pricePerDay === "number" && <p className="text-sm font-semibold">{item.pricePerDay} zł / dzień</p>}
              <button onClick={() => router.push(`/listing/${item.id}`)} className="mt-2 w-full rounded-md bg-violet-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-800">Zobacz</button>
            </div>
          </article>)}
        </div>
      </Popup>
    </Marker>;
  })}</>;
}

function FitRegion({ region }: {region: MapRegion}) {
  const map = useMap();
  const { lat, lng } = region.center;
  useEffect(() => {
    map.fitBounds(L.latLng(lat, lng).toBounds(region.radius * 2000), { padding: [12, 12] });
  }, [map, lat, lng, region.radius]);
  return <Circle center={[lat, lng]} radius={region.radius * 1000} pathOptions={{color: "#6924dd", fillOpacity: 0.1}}/>;
}

export default function ListingMap({ markers, region }: { markers: MarkerData[]; region?: MapRegion }) {
  const DEFAULT_CENTER: [number, number] = [52.2297, 21.0122]; // Warszawa
  const center: [number, number] = region ? [region.center.lat, region.center.lng] : markers.length
    ? [markers[0].lat, markers[0].lng]
    : DEFAULT_CENTER;

  const zoom = markers.length ? 10 : 6;

  return (
    <div className={region ? "relative z-0 w-full h-[340px] sm:h-[480px] rounded overflow-hidden border bg-gray-100" : "relative z-0 w-full h-[480px] rounded overflow-hidden border bg-gray-100"}>
      <MapContainer
        center={center}
        zoom={zoom}
        className="w-full h-full"
        scrollWheelZoom={true}
      >
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        {region ? <FitRegion region={region}/> : <FitToMarkers markers={markers} />}

        <MapMarkers markers={markers} />
      </MapContainer>
    </div>
  );
}
