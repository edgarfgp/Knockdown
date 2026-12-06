import { Platform } from 'react-native';

import { getLang, t } from './i18n';

/** A label table whose values are translated when read. */
const tr = <T extends Record<string, string>>(o: T): T => new Proxy(o, { get: (target, k) => (typeof k === 'string' && k in target ? t(target[k]) : undefined) });

export const usd = (v: number | null | undefined, digits = 0) =>
  v == null ? '—' : '$' + v.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });

export const compactUsd = (v: number | null | undefined) => {
  if (v == null) return '—';
  if (Math.abs(v) >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (Math.abs(v) >= 1e4) return `$${Math.round(v / 1e3)}k`;
  return usd(v);
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const shortDate = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${d} ${(getLang() === 'es' ? MESES : MONTHS)[m - 1]} ${y}`;
};

/** Whole days from today (Ecuador time) to an ISO date. */
export const daysUntil = (iso: string | null | undefined) => {
  if (!iso) return null;
  const now = new Date(Date.now() - 5 * 3600e3);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - today) / 86400e3);
};

export const inDays = (n: number | null) =>
  n == null ? '' : n < 0 ? t('{n}d ago', { n: -n }) : n === 0 ? t('today') : n === 1 ? t('tomorrow') : t('in {n}d', { n });

export const title = (s: string | null | undefined) =>
  (s ?? '').toLowerCase().replace(/(^|\s|\/|-)(\p{L})/gu, (_, a, b) => a + b.toUpperCase());

export const sourceLabel = (source: string, institution?: string | null) =>
  institution ?? ({ judicial: 'Función Judicial', biess: 'BIESS', cfn: 'CFN' } as Record<string, string>)[source] ?? source;

export const FLAG_LABEL: Record<string, string> = tr({
  fractional_rights: 'Partial ownership share',
  invasion: 'Invaded / squatters',
  legal_issues: 'Liens or legal issues',
  occupied: 'Occupied',
  steep_or_risky_terrain: 'Steep or risky terrain',
  poor_condition: 'Poor condition',
  no_basic_services: 'No basic services',
  no_access: 'Poor access',
});

export const BORDER_LABEL: Record<string, string> = tr({
  urban: 'Border zone: foreigners need authorization',
  rural: 'Border zone: foreigners usually barred',
  unknown: 'Possible border zone',
});

export const TYPE_LABEL: Record<string, string> = tr({
  built: 'Houses & flats', land: 'Land', rural: 'Rural', derechos: 'Shares', vehicle: 'Vehicles', other: 'Other',
});

/** Photos are self-hosted with the site (relative "photos/x.jpg"); older/remote rows carry full URLs. */
const SITE = Platform.OS === 'web' ? (process.env.EXPO_BASE_URL ?? '') : 'https://edgarfgp.github.io/Knockdown';
export const photoUri = (u: string | null | undefined) => (!u ? null : /^https?:/.test(u) ? u : `${SITE}/${u}`);

/** "Mazda BT50" for vehicles, else null. */
export const vehicleName = (l: { make?: string | null; model?: string | null }) =>
  [l.make, l.model].filter(Boolean).join(' ') || null;

/** Always both, so a missing figure is visible: "2013 · 173,891 km", "2013 · km not stated". */
export const vehicleFacts = (l: { year?: number | null; km?: number | null }) =>
  `${l.year ?? t('Year not stated')} · ${l.km != null ? `${l.km.toLocaleString('en-US')} km` : t('km not stated')}`;

// The portals are in Spanish; the app speaks English.
const TYPE_EN: Record<string, string> = {
  casa: 'House', terreno: 'Land', 'terrestre liviano': 'Car / light vehicle', 'terrestre pesado': 'Truck / heavy vehicle',
  'derechos y acciones': 'Shared ownership', departamento: 'Apartment', finca: 'Farm', edificio: 'Building',
  inmueble: 'Property', oficina: 'Office', bodega: 'Storage unit', muebles: 'Furniture', mueble: 'Furniture',
  motos: 'Motorbike', acuaticos: 'Boat', 'acuáticos': 'Boat', maquinaria: 'Machinery', parqueadero: 'Parking space',
  hacienda: 'Estate', camaronera: 'Shrimp farm', 'galpón': 'Warehouse', galpon: 'Warehouse', local: 'Shop',
  'local comercial': 'Shop', lote: 'Plot', solar: 'Plot', quinta: 'Country house',
};
const TYPE_ES: Record<string, string> = {
  'terrestre liviano': 'Auto / vehículo liviano', 'terrestre pesado': 'Camión / vehículo pesado',
  'derechos y acciones': 'Derechos y acciones', acuaticos: 'Embarcación', 'acuáticos': 'Embarcación', motos: 'Moto',
};
export const typeLabel = (ty: string | null | undefined) => {
  if (!ty) return t('Lot');
  const k = ty.toLowerCase().trim();
  if (getLang() === 'es') return TYPE_ES[k] ?? ty.charAt(0).toUpperCase() + ty.slice(1).toLowerCase();
  return TYPE_EN[k] ?? ty;
};

const ROUNDS: [RegExp, string, string][] = [
  [/primer|1s\b|^1/i, '1st round', '1.er señalamiento'], [/segund|2s\b|^2/i, '2nd round', '2.º señalamiento'],
  [/tercer|3s\b|^3/i, '3rd round', '3.er señalamiento'], [/cuart|^4/i, '4th round', '4.º señalamiento'],
  [/quint|^5/i, '5th round', '5.º señalamiento'], [/otro/i, 'Later round', 'Otro señalamiento'],
];
/** "Tercer Señalamiento" -> "3rd round" (each unsold round can lower the minimum bid). */
export const roundLabel = (r: string | null | undefined) => {
  if (!r) return null;
  const m = ROUNDS.find(([re]) => re.test(r));
  return m ? (getLang() === 'es' ? m[2] : m[1]) : r;
};

export const POSITIVE_LABEL: Record<string, string> = tr({
  paved_access: 'Paved access', basic_services: 'Basic services', commercial_potential: 'Commercial potential', central_location: 'Central location',
});

/** Score reasons and market basis are written by the scraper in English; render them in the current language. */
export function serverText(s: string) {
  if (getLang() !== 'es') return s.replace(/^appraisal x 1(\.0)?$/, 'appraisal');
  return s
    .replace(/^base (\d+)% of appraisal$/, 'base al $1% del avalúo')
    .replace(/^\$([\d,]+)\/m2 vs peer median \$([\d,]+)\/m2$/, '$$$1/m² frente a una mediana de $$$2/m² en lotes similares')
    .replace(/^same property listed (\d+)x \(went unsold\)$/, 'mismo bien publicado $1 veces (quedó sin vender)')
    .replace(/^(\d+)% of similar lots came back for another round \((\d+) tracked\)$/, 'el $1% de lotes similares volvió a otra ronda ($2 seguidos)')
    .replace(/^similar lots usually sell: (\d+)% came back \((\d+) tracked\)$/, 'los lotes similares suelen venderse: solo el $1% volvió ($2 seguidos)')
    .replace(/(\d{4}) model \((\d+) yrs\)/, 'modelo $1 ($2 años)')
    .replace('low mileage', 'poco kilometraje').replace('high mileage', 'alto kilometraje')
    .replace(/^appraisal x 1(\.0)?$/, 'avalúo').replace(/^appraisal x ([\d.]+)$/, 'avalúo × $1')
    .replace(/^50% appraisal \+ 50% comparables/, '50% avalúo + 50% comparables');
}

/** Court case number as the case search expects it: 01333-2021-02111. */
export const caseNumberDashed = (n: string | null | undefined) => {
  const d = (n ?? '').replace(/\D/g, '');
  if (d.length < 13 || d.length > 14) return null;
  const p = d.padStart(14, '0');
  return `${p.slice(0, 5)}-${p.slice(5, 9)}-${p.slice(9)}`;
};
export const CASE_SEARCH_URL = 'https://procesosjudiciales.funcionjudicial.gob.ec/busqueda-filtros';
