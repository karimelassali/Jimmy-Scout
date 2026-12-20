import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Company, Opportunity } from '@/packages/types/src/database.ts';

/** Interactive prospect map (Leaflet + OSM). Only companies with verified
    coordinates are plotted — never guessed positions. */
export const ProspectMap: React.FC<{ companies: Company[]; opportunities?: Opportunity[]; onSelect?: (id: string) => void }> = ({ companies, opportunities = [], onSelect }) => {
  const ref = useRef<HTMLDivElement>(null);
  const plotted = companies.filter((c) => c.latitude != null && c.longitude != null);
  useEffect(() => {
    if (!ref.current || !plotted.length) return;
    const map = L.map(ref.current).setView([46.8, 8.2], 8);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors', maxZoom: 18,
    }).addTo(map);
    const oppIds = new Set(opportunities.map((o) => o.company_id));
    const bounds: L.LatLngExpression[] = [];
    for (const c of plotted) {
      const isOpp = oppIds.has(c.id);
      const marker = L.circleMarker([c.latitude!, c.longitude!], {
        radius: isOpp ? 10 : 7, color: isOpp ? '#DC2626' : '#FF6B00', fillColor: isOpp ? '#DC2626' : '#FF6B00', fillOpacity: 0.85, weight: 2,
      }).addTo(map);
      marker.bindPopup(`<b>${c.name}</b><br/>${c.city || c.canton}${isOpp ? '<br/>🔥 Occasion détectée' : ''}`);
      marker.on('click', () => onSelect?.(c.id));
      bounds.push([c.latitude!, c.longitude!]);
    }
    if (bounds.length > 1) map.fitBounds(L.latLngBounds(bounds).pad(0.1));
    return () => { map.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companies.length, opportunities.length]);
  if (!plotted.length) {
    return <p className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-500">🗺️ Aucune coordonnée vérifiée pour l’instant — la carte se remplit quand Jimmy géocode les adresses précises (bouton « Enrichir »).</p>;
  }
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <p className="px-4 py-2 text-xs text-slate-500">🗺️ {plotted.length} entreprise(s) sur la carte · 🟠 prospect · 🔴 occasion détectée</p>
      <div ref={ref} className="h-80 w-full" />
    </section>
  );
};
