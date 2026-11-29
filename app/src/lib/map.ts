import type { MapPoint } from '@/components/lot-map';

import { compactUsd } from './format';
import type { Lot } from './types';
import { t } from '@/lib/i18n';

export type Precision = 'exact' | 'street' | 'neighbourhood' | 'parish' | 'canton';

export const PRECISION_LABEL: Record<Precision, string> = new Proxy({
  exact: 'Exact: coordinates are in the listing',
  street: 'Street level (approximate)',
  neighbourhood: 'Neighbourhood level (approximate)',
  parish: 'Parish or town centre (approximate)',
  canton: 'Canton centre only (approximate)',
} as Record<Precision, string>, { get: (o, k) => t(o[k as Precision]) });

// how far apart to spread lots that share one approximate point, so each can be tapped
const SPREAD_M: Record<Precision, number> = { exact: 0, street: 60, neighbourhood: 180, parish: 500, canton: 1600 };

/** Lots -> map pins. Lots that share the same approximate point are fanned out in a sunflower pattern. */
export function toPoints(lots: Lot[]): MapPoint[] {
  const groups = new Map<string, Lot[]>();
  for (const l of lots) {
    if (l.lat == null || l.lon == null) continue;
    const k = `${l.lat.toFixed(5)},${l.lon.toFixed(5)}`;
    const g = groups.get(k); if (g) g.push(l); else groups.set(k, [l]);
  }
  const out: MapPoint[] = [];
  for (const g of groups.values()) {
    g.sort((a, b) => a.id.localeCompare(b.id));  // stable positions between refreshes
    g.forEach((l, k) => {
      const prec = (l.geo ?? 'canton') as Precision;
      const r = g.length > 1 ? SPREAD_M[prec] * Math.sqrt((k + 0.5) / g.length) : 0;
      const a = k * 2.39996;
      const dLat = (r * Math.cos(a)) / 111320;
      const dLon = (r * Math.sin(a)) / (111320 * Math.cos((l.lat! * Math.PI) / 180));
      out.push({
        id: l.id, lat: l.lat! + dLat, lon: l.lon! + dLon, exact: prec === 'exact',
        v: l.verdict === 'BID' ? 'BID' : l.verdict?.startsWith('BID') ? 'THIN' : 'PASS',
        label: compactUsd(l.base_value),
      });
    });
  }
  return out;
}

export const googleMapsUrl = (lat: number, lon: number) => `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`;
