import { Platform } from 'react-native';

export const usd = (v: number | null | undefined, digits = 0) =>
  v == null ? '—' : '$' + v.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });

export const compactUsd = (v: number | null | undefined) => {
  if (v == null) return '—';
  if (Math.abs(v) >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (Math.abs(v) >= 1e4) return `$${Math.round(v / 1e3)}k`;
  return usd(v);
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const shortDate = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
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
  n == null ? '' : n < 0 ? `${-n}d ago` : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n}d`;

export const title = (s: string | null | undefined) =>
  (s ?? '').toLowerCase().replace(/(^|\s|\/|-)(\p{L})/gu, (_, a, b) => a + b.toUpperCase());

export const sourceLabel = (source: string, institution?: string | null) =>
  institution ?? ({ judicial: 'Función Judicial', biess: 'BIESS', cfn: 'CFN' } as Record<string, string>)[source] ?? source;

export const FLAG_LABEL: Record<string, string> = {
  fractional_rights: 'Partial ownership share',
  invasion: 'Invaded / squatters',
  legal_issues: 'Liens or legal issues',
  occupied: 'Occupied',
  steep_or_risky_terrain: 'Steep or risky terrain',
  poor_condition: 'Poor condition',
  no_basic_services: 'No basic services',
  no_access: 'Poor access',
};

export const BORDER_LABEL: Record<string, string> = {
  urban: 'Border zone: foreigners need authorization',
  rural: 'Border zone: foreigners usually barred',
  unknown: 'Possible border zone',
};

export const TYPE_LABEL: Record<string, string> = {
  built: 'Houses & flats', land: 'Land', rural: 'Rural', derechos: 'Shares', vehicle: 'Vehicles', other: 'Other',
};

/** Photos are self-hosted with the site (relative "photos/x.jpg"); older/remote rows carry full URLs. */
const SITE = Platform.OS === 'web' ? (process.env.EXPO_BASE_URL ?? '') : 'https://edgarfgp.github.io/Knockdown';
export const photoUri = (u: string | null | undefined) => (!u ? null : /^https?:/.test(u) ? u : `${SITE}/${u}`);

/** "Mazda BT50" for vehicles, else null. */
export const vehicleName = (l: { make?: string | null; model?: string | null }) =>
  [l.make, l.model].filter(Boolean).join(' ') || null;

/** Always both, so a missing figure is visible: "2013 · 173,891 km", "2013 · km not stated". */
export const vehicleFacts = (l: { year?: number | null; km?: number | null }) =>
  `${l.year ?? 'Year not stated'} · ${l.km != null ? `${l.km.toLocaleString('en-US')} km` : 'km not stated'}`;
