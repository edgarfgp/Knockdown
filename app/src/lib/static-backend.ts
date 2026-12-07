// Serverless backend for GitHub Pages: auction data comes from a daily JSON snapshot,
// and everything personal (bids, saved scenarios, buyer profile) lives on this device.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { buildChecklist } from './checklists';
import { type Investor, readInvestor, rescore, writeInvestor } from './investor';
import type { Application, BuyerProfile, Facets, Filters, Lot, LotDetail, Market, Place, Scenario, WatchEntry } from './types';

export const DATA_URL = Platform.OS === 'web'
  ? `${process.env.EXPO_BASE_URL ?? ''}/data`
  : process.env.EXPO_PUBLIC_DATA_URL ?? 'https://edgarfgp.github.io/Knockdown/data';

const KEYS = { apps: 'kd.applications', scenarios: 'kd.scenarios', profile: 'kd.profile', watch: 'kd.watch', migrated: 'kd.migrated.watch' };

type Saved = { lot_id: string; saved_at: string; saved: Lot };

export const DEFAULT_SCENARIOS: Omit<Scenario, 'count'>[] = [
  { id: 'best', name: 'Best deals', description: 'Worth bidding on, highest score first', filters: { verdict: 'BID' }, sort: 'score' },
  { id: 'flip', name: 'Quick flip under $40k', description: 'Houses and flats worth bidding on, no red flags, under $40k', filters: { verdict: 'BID', type_group: 'built', max_price: 40000, no_flags: true }, sort: 'profit' },
  { id: 'discount', name: 'Biggest discounts', description: 'Base price well below appraisal (re-auctions, BIESS later rounds)', filters: { max_base_pct: 80 }, sort: 'discount' },
  { id: 'cheap', name: 'Cheapest properties', description: 'Real estate sorted by minimum bid', filters: { exclude_vehicles: true }, sort: 'price' },
  { id: 'land', name: 'Land banking', description: 'Urban and rural land worth bidding on', filters: { verdict: 'BID', type_group: 'land' }, sort: 'score' },
  { id: 'loja', name: 'Loja', description: 'Everything in Loja province', filters: { province: 'LOJA' }, sort: 'score' },
  { id: 'soon', name: 'Closing in 14 days', description: 'Worth bidding on with the auction in the next two weeks', filters: { verdict: 'BID', days: 14 }, sort: 'date' },
];
export const BUILT_IN_SCENARIOS = new Set(DEFAULT_SCENARIOS.map((s) => s.id));
const DEFAULT_PROFILE: BuyerProfile = { foreigner: false, abroad: false, has_cedula: false, has_ec_bank: false };

// ---------- local persistence
async function read<T>(key: string, fallback: T): Promise<T> {
  try { const v = await AsyncStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
async function write(key: string, value: unknown) { await AsyncStorage.setItem(key, JSON.stringify(value)); }

// One-off: before the watchlist existed, every tracked lot started as an application in 'watching'.
// Untouched ones (no step ticked) were only ever saves, so they move to the watchlist.
let migration: Promise<void> | null = null;
function migrate() {
  if (!migration) {
    migration = (async () => {
      if (await AsyncStorage.getItem(KEYS.migrated)) return;
      const apps = await read<Application[]>(KEYS.apps, []);
      const saves = apps.filter((a) => a.status === 'watching' && !a.checklist.some((s) => s.done));
      if (saves.length) {
        const watch = await read<Saved[]>(KEYS.watch, []);
        const have = new Set(watch.map((w) => w.lot_id));
        await write(KEYS.watch, [...saves.filter((a) => !have.has(a.lot_id)).map((a) => ({ lot_id: a.lot_id, saved_at: a.created_at, saved: a.lot_snapshot })), ...watch]);
        await write(KEYS.apps, apps.filter((a) => !saves.includes(a)).map((a) => (a.status === 'watching' ? { ...a, status: 'preparing' } : a)));
      }
      await AsyncStorage.setItem(KEYS.migrated, '1');
    })().catch(() => { migration = null; });
  }
  return migration;
}
const readApps = async () => { await migrate(); return read<Application[]>(KEYS.apps, []); };
const readWatch = async () => { await migrate(); return read<Saved[]>(KEYS.watch, []); };

const fold = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ---------- data snapshot
type Meta = { updated_at: string; previous_updated_at?: string | null; lots: number };
type HistoryGroup = { type_group: string; province: string | null; listed: number; repeat: number; unsold: number; not_back: number; outcomes: number };
type History = { since: string | null; min_outcomes: number; groups: HistoryGroup[] };
let cache: Promise<{ lots: Lot[]; meta: Meta | null; history: History | null; inv: Investor }> | null = null;
function snapshot() {
  if (!cache) {
    cache = (async () => {
      const [lots, meta, history] = await Promise.all([
        fetch(`${DATA_URL}/lots.json`).then((r) => { if (!r.ok) throw new Error(`Data not available (${r.status})`); return r.json(); }),
        fetch(`${DATA_URL}/meta.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch(`${DATA_URL}/history.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      const inv = await readInvestor();
      // "new" = first seen in the latest refresh (or, before meta kept the previous time, in the 20 h before it)
      const since = meta?.previous_updated_at ?? (meta ? new Date(Date.parse(meta.updated_at) - 20 * 3600e3).toISOString() : null);
      const isNew = (l: Lot) => !!since && !!l.first_seen && Date.parse(l.first_seen) > Date.parse(since);
      return { lots: (lots as Lot[]).map((l) => ({ ...rescore(l, inv), is_new: isNew(l) })), meta, history, inv };
    })().catch((e) => { cache = null; throw e; });
  }
  return cache;
}
export const reloadSnapshot = () => { cache = null; };

/** How many open lots your max price hides. */
export async function hiddenByBudget() {
  const { lots, inv } = await snapshot();
  const today = todayEc();
  return inv.max_price == null ? 0 : lots.filter((l) => open(l, today) && (l.base_value ?? 0) > inv.max_price!).length;
}

const todayEc = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const plusDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const open = (l: Lot, today: string) => l.auction_date >= today && (!l.doc_deadline || l.doc_deadline >= today);

/** Sell-through for lots like this one: same type in the province, else nationwide. */
function marketFor(h: History | null, lot: Lot): Market | null {
  if (!h) return null;
  const find = (prov: string | null) => h.groups.find((g) => g.type_group === lot.type_group && g.province === prov);
  const local = find(lot.province ?? null);
  const all = find(null);
  const g = local && local.listed >= 5 ? local : all;
  if (!g) return null;
  const o = local && local.outcomes >= h.min_outcomes ? local : all ?? g;  // results: local once there are enough
  return { scope: g === local ? 'province' : 'national', listed: g.listed, repeat: g.repeat,
    outcome_scope: o === local ? 'province' : 'national', unsold: o.unsold, outcomes: o.outcomes,
    since: h.since, ready: o.outcomes >= h.min_outcomes, min: h.min_outcomes };
}

function matches(l: Lot, f: Filters, today: string, maxPrice: number | null) {
  if (!open(l, today)) return false;
  if (maxPrice != null && (l.base_value ?? 0) > maxPrice) return false;
  if (f.q) {
    const q = fold(f.q);
    if (![l.description, l.code, l.province, l.canton, l.parish, l.address].some((v) => v && fold(v).includes(q))) return false;
  }
  if (f.source && l.source !== f.source) return false;
  if (f.institution && l.institution !== f.institution) return false;  // CFN lists its own lots and Banco del Pacífico's
  if (f.province && l.province !== f.province) return false;
  if (f.canton && l.canton !== f.canton) return false;
  if (f.type_group && l.type_group !== f.type_group) return false;
  if (f.verdict === 'BID' ? !(l.verdict ?? '').startsWith('BID') : f.verdict && l.verdict !== f.verdict) return false;
  if (f.min_price != null && (l.base_value ?? 0) < f.min_price) return false;
  if (f.max_price != null && (l.base_value ?? Infinity) > f.max_price) return false;
  if (f.max_base_pct != null && (l.base_pct ?? 100) > f.max_base_pct) return false;
  if (f.min_score != null && (l.score ?? 0) < f.min_score) return false;
  if (f.days != null && l.auction_date > plusDays(today, f.days)) return false;
  if (f.no_flags && l.flags) return false;
  if (f.instalments && l.instalments_ok !== 1) return false;
  if (f.exclude_vehicles && l.type_group === 'vehicle') return false;
  if (f.foreign_ok && l.border_zone === 'rural') return false;
  if (f.size_known && !l.land_m2 && !l.built_m2) return false;
  if (f.fresh && !l.is_new) return false;
  return true;
}

const desc = (k: keyof Lot) => (a: Lot, b: Lot) => ((b[k] as number) ?? -Infinity) - ((a[k] as number) ?? -Infinity);
const asc = (k: keyof Lot) => (a: Lot, b: Lot) => ((a[k] as number) ?? Infinity) - ((b[k] as number) ?? Infinity);
const SORTS: Record<string, (a: Lot, b: Lot) => number> = {
  score: desc('score'), price: asc('base_value'), profit: desc('est_profit'), ppm2: asc('ppm2'),
  date: (a, b) => a.auction_date.localeCompare(b.auction_date),
  discount: (a, b) => (a.base_pct ?? 100) - (b.base_pct ?? 100) || (b.score ?? 0) - (a.score ?? 0),
  newest: (a, b) => (b.first_seen ?? '').localeCompare(a.first_seen ?? '') || (b.score ?? 0) - (a.score ?? 0),
};

async function withApps(lots: Lot[]) {
  const apps = await readApps();
  const watched = new Set((await readWatch()).map((w) => w.lot_id));
  const byLot = new Map(apps.map((a) => [a.lot_id, a]));
  return lots.map((l) => {
    const { description, ...rest } = l;
    const a = byLot.get(l.id);
    return { ...rest, excerpt: description ? description.slice(0, 180) : null, application_id: a?.id ?? null, application_status: a?.status ?? null, watched: watched.has(l.id) } as Lot;
  });
}

function countFor(lots: Lot[], f: Filters, today: string, maxPrice: number | null) { return lots.filter((l) => matches(l, f, today, maxPrice)).length; }

const uid = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export const staticBackend = {
  health: async () => ({ ok: true }),

  async lots(f: Filters & { sort?: string; limit?: number; offset?: number }) {
    const { lots, inv } = await snapshot();
    const today = todayEc();
    const all = lots.filter((l) => matches(l, f, today, inv.max_price)).sort(SORTS[f.sort ?? 'score'] ?? SORTS.score);
    const off = f.offset ?? 0;
    return { total: all.length, items: await withApps(all.slice(off, off + (f.limit ?? 50))) };
  },

  /** Every matching lot, unpaged, for the map. */
  async mapLots(f: Filters) {
    const { lots, inv } = await snapshot();
    const today = todayEc();
    const all = lots.filter((l) => matches(l, f, today, inv.max_price));
    return { total: all.filter((l) => l.type_group !== 'vehicle').length, items: all.filter((l) => l.lat != null && l.type_group !== 'vehicle') };
  },

  async lot(id: string): Promise<LotDetail> {
    const { lots, history } = await snapshot();
    const lot = lots.find((l) => l.id === id);
    if (!lot) throw new Error('Lot not found (it may have been auctioned already)');
    const today = todayEc();
    const comps = lots
      .filter((l) => l.id !== id && open(l, today) && l.type_group === lot.type_group && l.province === lot.province)
      .sort((a, b) => Number(b.canton === lot.canton) - Number(a.canton === lot.canton) || Math.abs((a.base_value ?? 0) - (lot.base_value ?? 0)) - Math.abs((b.base_value ?? 0) - (lot.base_value ?? 0)))
      .slice(0, 8);
    const area = lots.filter((l) => l.type_group === lot.type_group && l.province === lot.province && l.canton === lot.canton);
    const withPpm2 = area.filter((l) => l.ppm2 != null).map((l) => l.ppm2 as number);
    const apps = await readApps();
    const application = apps.find((a) => a.lot_id === id) ?? null;
    const watched = (await readWatch()).some((w) => w.lot_id === id);
    return {
      lot: { ...lot, application_id: application?.id ?? null, application_status: application?.status ?? null, watched },
      comparables: await withApps(comps),
      area_stats: {
        n: area.length,
        avg_ppm2: withPpm2.length ? withPpm2.reduce((s, v) => s + v, 0) / withPpm2.length : null,
        min_ppm2: withPpm2.length ? Math.min(...withPpm2) : null,
        max_ppm2: withPpm2.length ? Math.max(...withPpm2) : null,
        avg_base_pct: area.length ? area.reduce((s, l) => s + (l.base_pct ?? 100), 0) / area.length : null,
      },
      application,
      market: marketFor(history, lot),
    };
  },

  /** Chip counts that respect the other active filters: how many lots each source / type would show. */
  async counts(f: Filters) {
    const { lots, inv } = await snapshot();
    const today = todayEc();
    const tally = <K extends string>(skip: Partial<Filters>, key: (l: Lot) => K) => {
      const g = { ...f, ...skip };
      const m = new Map<K, number>();
      lots.forEach((l) => { if (matches(l, g, today, inv.max_price)) m.set(key(l), (m.get(key(l)) ?? 0) + 1); });
      return m;
    };
    return {
      sources: tally({ source: undefined, institution: undefined }, (l) => `${l.source}|${l.institution ?? ''}`),
      types: tally({ type_group: undefined }, (l) => l.type_group),
    };
  },

  async facets(): Promise<Facets> {
    const { lots, meta, inv } = await snapshot();
    const today = todayEc();
    const live = lots.filter((l) => open(l, today) && (inv.max_price == null || (l.base_value ?? 0) <= inv.max_price));  // same set the board can show
    const group = (key: (l: Lot) => string) => {
      const m = new Map<string, { l: Lot; n: number }>();
      live.forEach((l) => { const k = key(l); const e = m.get(k); if (e) e.n++; else m.set(k, { l, n: 1 }); });
      return [...m.values()];
    };
    return {
      sources: group((l) => `${l.source}|${l.institution}`).map(({ l, n }) => ({ source: l.source, institution: l.institution, n })).sort((a, b) => b.n - a.n),
      provinces: group((l) => l.province ?? '').map(({ l, n }) => ({ province: l.province ?? '', n })).sort((a, b) => a.province.localeCompare(b.province)),
      types: group((l) => l.type_group).map(({ l, n }) => ({ type_group: l.type_group, n })).sort((a, b) => b.n - a.n),
      last_sync: meta,
      new_lots: live.filter((l) => l.is_new).length,
    };
  },

  async cantons(province: string) {
    const { lots } = await snapshot();
    const today = todayEc();
    const m = new Map<string, number>();
    lots.filter((l) => l.province === province && open(l, today)).forEach((l) => m.set(l.canton ?? '', (m.get(l.canton ?? '') ?? 0) + 1));
    return [...m.entries()].map(([canton, n]) => ({ canton, n })).sort((a, b) => a.canton.localeCompare(b.canton));
  },

  /** Every province, and every canton within it, that has upcoming lots. canton null = whole province. */
  async places(): Promise<Place[]> {
    const { lots } = await snapshot();
    const today = todayEc();
    const m = new Map<string, Place>();
    const bump = (province: string, canton: string | null) => {
      const k = `${province}|${canton ?? ''}`;
      const e = m.get(k); if (e) e.n++; else m.set(k, { province, canton, n: 1 });
    };
    lots.filter((l) => l.province && open(l, today)).forEach((l) => { bump(l.province!, null); if (l.canton) bump(l.province!, l.canton); });
    return [...m.values()].sort((a, b) => b.n - a.n);
  },

  async watchlist(): Promise<WatchEntry[]> {
    const watch = await readWatch();
    const { lots } = await snapshot().catch(() => ({ lots: [] as Lot[] }));
    const today = todayEc();
    const live = await withApps(lots.filter((l) => watch.some((w) => w.lot_id === l.id) && open(l, today)));
    const byId = new Map(live.map((l) => [l.id, l]));
    return watch.map((w) => {
      const lot = byId.get(w.lot_id) ?? null;
      const changes: WatchEntry['changes'] = {};
      if (!lot) changes.gone = true;
      else {
        if (lot.base_value !== w.saved.base_value) changes.price_from = w.saved.base_value;
        if (lot.auction_date !== w.saved.auction_date) changes.date_from = w.saved.auction_date;
        if ((lot.round ?? null) !== (w.saved.round ?? null)) changes.round_from = w.saved.round ?? null;
      }
      return { lot_id: w.lot_id, saved_at: w.saved_at, saved: w.saved, lot, changes };
    }).sort((a, b) => Number(!!a.changes.gone) - Number(!!b.changes.gone) || (a.lot ?? a.saved).auction_date.localeCompare((b.lot ?? b.saved).auction_date));
  },
  async watch(lot_id: string) {
    const watch = await readWatch();
    if (watch.some((w) => w.lot_id === lot_id)) return;
    const { lots } = await snapshot();
    const lot = lots.find((l) => l.id === lot_id);
    if (!lot) throw new Error('Lot not found');
    const { description: _d, ...saved } = lot;
    await write(KEYS.watch, [{ lot_id, saved_at: new Date().toISOString(), saved: saved as Lot }, ...watch]);
  },
  async unwatch(lot_id: string) {
    await write(KEYS.watch, (await readWatch()).filter((w) => w.lot_id !== lot_id));
  },

  async scenarios(): Promise<Scenario[]> {
    const { lots, inv } = await snapshot();
    const today = todayEc();
    const custom = await read<Omit<Scenario, 'count'>[]>(KEYS.scenarios, []);
    return [...DEFAULT_SCENARIOS, ...custom].map((s) => ({ ...s, count: countFor(lots, s.filters, today, inv.max_price) }));
  },
  async createScenario(s: { name: string; description?: string; filters: Filters; sort: string }) {
    const custom = await read<Omit<Scenario, 'count'>[]>(KEYS.scenarios, []);
    const id = uid();
    await write(KEYS.scenarios, [...custom, { id, name: s.name, description: s.description ?? null, filters: s.filters, sort: s.sort }]);
    return { id };
  },
  async deleteScenario(id: string) {
    const custom = await read<Omit<Scenario, 'count'>[]>(KEYS.scenarios, []);
    await write(KEYS.scenarios, custom.filter((s) => s.id !== id));
  },

  async applications() {
    const apps = await readApps();
    const { lots } = await snapshot().catch(() => ({ lots: [] as Lot[] }));
    const byId = new Map(lots.map((l) => [l.id, l]));
    return apps.map((a) => ({ ...a, score: byId.get(a.lot_id)?.score ?? null, live_auction_date: byId.get(a.lot_id)?.auction_date ?? null }))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  },
  async apply(lot_id: string, payment: 'contado' | 'plazo', bid_amount?: number): Promise<Application> {
    const apps = await readApps();
    const existing = apps.find((a) => a.lot_id === lot_id);
    if (existing) return existing;
    const { lots } = await snapshot();
    const lot = lots.find((l) => l.id === lot_id);
    if (!lot) throw new Error('Lot not found');
    const today = todayEc();
    if (!open(lot, today)) throw new Error('Registration for this auction has closed');
    const now = new Date().toISOString();
    const app: Application = {
      id: uid(), lot_id, lot_snapshot: lot, status: 'preparing', bid_amount: bid_amount ?? lot.suggested_bid ?? null,
      payment, max_bid: lot.max_bid ?? null, checklist: buildChecklist(lot, payment, await this.profile()), notes: null,
      outcome_price: null, created_at: now, updated_at: now,
    };
    await write(KEYS.apps, [app, ...apps]);
    await this.unwatch(lot_id); // planning a bid moves it from Watching to Bidding
    return app;
  },
  async updateApplication(id: string, b: Record<string, any>): Promise<Application> {
    const apps = await readApps();
    const cur = apps.find((a) => a.id === id);
    if (!cur) throw new Error('Application not found');
    let checklist = b.checklist ?? cur.checklist;
    if (b.toggle) checklist = checklist.map((s: any) => (s.key === b.toggle ? { ...s, done: !s.done } : s));
    if (b.payment && b.payment !== cur.payment) {
      const done = new Set(checklist.filter((s: any) => s.done).map((s: any) => s.key));
      checklist = buildChecklist(cur.lot_snapshot, b.payment, await this.profile()).map((s) => ({ ...s, done: done.has(s.key) }));
    }
    const next: Application = {
      ...cur, checklist, status: b.status ?? cur.status, payment: b.payment ?? cur.payment,
      bid_amount: 'bid_amount' in b ? b.bid_amount : cur.bid_amount, notes: b.notes ?? cur.notes,
      outcome_price: b.outcome_price ?? cur.outcome_price, updated_at: new Date().toISOString(),
    };
    await write(KEYS.apps, apps.map((a) => (a.id === id ? next : a)));
    return next;
  },
  async deleteApplication(id: string) {
    const apps = await readApps();
    await write(KEYS.apps, apps.filter((a) => a.id !== id));
  },

  profile: () => read<BuyerProfile>(KEYS.profile, DEFAULT_PROFILE).then((p) => ({ ...DEFAULT_PROFILE, ...p })),
  async saveProfile(p: Partial<BuyerProfile>) {
    const next = { ...(await this.profile()), ...p };
    await write(KEYS.profile, next);
    return next;
  },
  async investor(): Promise<Investor & { hidden_by_budget: number }> {
    const inv = await readInvestor();
    const hidden = await hiddenByBudget().catch(() => 0);
    return { ...inv, hidden_by_budget: hidden };
  },
  async saveInvestor(p: Partial<Investor>): Promise<Investor> {
    const next = await writeInvestor(p);
    reloadSnapshot();
    return next;
  },
};

/** Backup of everything personal: bids, custom scenarios, profile. */
export async function exportPersonalData() {
  return {
    version: 1, exported_at: new Date().toISOString(),
    applications: await readApps(), watchlist: await readWatch(), investor: await readInvestor(), scenarios: await read(KEYS.scenarios, []), profile: await read(KEYS.profile, DEFAULT_PROFILE),
  };
}
export async function importPersonalData(d: any) {
  if (!d || d.version !== 1) throw new Error('Not a Knockdown backup file');
  await write(KEYS.apps, d.applications ?? []);
  if (d.watchlist) await write(KEYS.watch, d.watchlist);
  if (d.investor) await writeInvestor(d.investor);
  reloadSnapshot();
  await write(KEYS.scenarios, d.scenarios ?? []);
  await write(KEYS.profile, d.profile ?? DEFAULT_PROFILE);
}
