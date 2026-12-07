import { useCallback, useEffect, useRef, useState } from 'react';

import type { Investor } from './bid';
import { reloadSnapshot, staticBackend } from './static-backend';
import { storage } from './storage';
import type { Application, BuyerProfile, Facets, Filters, Lot, LotDetail, Place, Scenario, WatchEntry } from './types';

// No API URL at build time = static mode (GitHub Pages): data snapshot + on-device storage.
export const MODE: 'static' | 'remote' = process.env.EXPO_PUBLIC_API_URL ? 'remote' : 'static';
const DEFAULT_URL = process.env.EXPO_PUBLIC_API_URL ?? '';
let config = { url: DEFAULT_URL, token: process.env.EXPO_PUBLIC_API_TOKEN ?? '' };
let loaded = false;
const listeners = new Set<() => void>();

export async function loadConfig() {
  if (loaded) return config;
  const [url, token] = await Promise.all([storage.get('api_url'), storage.get('api_token')]);
  config = { url: url || config.url, token: token || config.token };
  loaded = true;
  return config;
}

export async function saveConfig(next: { url: string; token: string }) {
  config = { url: next.url.replace(/\/$/, ''), token: next.token.trim() };
  await Promise.all([storage.set('api_url', config.url), storage.set('api_token', config.token)]);
  listeners.forEach((l) => l());
}

export const getConfig = () => config;

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  await loadConfig();
  const res = await fetch(`${config.url}/api${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (res.status === 204) return undefined as T;
  if (!res.ok) throw new ApiError(res.status, res.status === 401 ? 'Wrong or missing API token' : `API error ${res.status}`);
  return res.json() as Promise<T>;
}

export function toQuery(f: Filters & { sort?: string; limit?: number; offset?: number }) {
  const p = new URLSearchParams();
  Object.entries(f).forEach(([k, v]) => {
    if (v === undefined || v === null || v === '' || v === false) return;
    p.set(k, v === true ? '1' : String(v));
  });
  return p.toString();
}

const remote = {
  health: () => req<{ ok: boolean }>('/health'),
  lots: (f: Filters & { sort?: string; limit?: number; offset?: number }) =>
    req<{ total: number; items: Lot[] }>(`/lots?${toQuery(f)}`),
  lot: (id: string) => req<LotDetail>(`/lots/${encodeURIComponent(id)}`),
  facets: () => req<Facets>('/facets'),
  counts: async (f: Filters) => {
    const r = await req<{ sources: Record<string, number>; types: Record<string, number> }>(`/counts?${toQuery(f)}`);
    return { sources: new Map(Object.entries(r.sources)), types: new Map(Object.entries(r.types)) };
  },
  cantons: (province: string) => req<{ canton: string; n: number }[]>(`/cantons?province=${encodeURIComponent(province)}`),
  places: () => req<Place[]>('/places'),
  mapLots: (f: Filters) => req<{ total: number; items: Lot[] }>(`/map-lots?${toQuery(f)}`),
  watchlist: () => req<WatchEntry[]>('/watchlist'),
  watch: (lot_id: string) => req<void>('/watchlist', { method: 'POST', body: JSON.stringify({ lot_id }) }),
  unwatch: (lot_id: string) => req<void>(`/watchlist/${encodeURIComponent(lot_id)}`, { method: 'DELETE' }),
  scenarios: () => req<Scenario[]>('/scenarios'),
  createScenario: (s: { name: string; description?: string; filters: Filters; sort: string }) =>
    req<{ id: string }>('/scenarios', { method: 'POST', body: JSON.stringify(s) }),
  deleteScenario: (id: string) => req<void>(`/scenarios/${id}`, { method: 'DELETE' }),
  applications: () => req<Application[]>('/applications'),
  apply: (lot_id: string, payment: 'contado' | 'plazo', bid_amount?: number) =>
    req<Application>('/applications', { method: 'POST', body: JSON.stringify({ lot_id, payment, bid_amount }) }),
  updateApplication: (id: string, patch: Record<string, unknown>) =>
    req<Application>(`/applications/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteApplication: (id: string) => req<void>(`/applications/${id}`, { method: 'DELETE' }),
  profile: () => req<BuyerProfile>('/profile'),
  saveProfile: (p: Partial<BuyerProfile>) => req<BuyerProfile>('/profile', { method: 'PUT', body: JSON.stringify(p) }),
  investor: () => req<Investor & { hidden_by_budget: number }>('/investor'),
  saveInvestor: (p: Partial<Investor>) => req<Investor>('/investor', { method: 'PUT', body: JSON.stringify(p) }),
};

export const api: typeof remote = MODE === 'static' ? (staticBackend as unknown as typeof remote) : remote;

/** Notify mounted useApi hooks to refetch (after imports or local writes). */
export const invalidateAll = () => listeners.forEach((l) => l());

/** Fetch the latest published snapshot and re-run every screen's queries (pull-to-refresh, refresh button). */
export async function refreshData() {
  if (MODE === 'static') reloadSnapshot();
  invalidateAll();
  await new Promise((r) => setTimeout(r, 600));  // let the reloads start before the spinner goes
}

/** Minimal data hook: loading/error/refetch. Re-runs when `key` changes or the API config is saved. */
export function useApi<T>(fn: () => Promise<T>, key: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const fnRef = useRef(fn);
  useEffect(() => { fnRef.current = fn; });
  const run = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true);
    try {
      const d = await fnRef.current();
      if (id === seq.current) { setData(d); setError(null); }
    } catch (e) {
      if (id === seq.current) setError(e as Error);
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, []);
  // data fetching = syncing with an external system; the loading flag is set before the request starts
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { run(); }, [run, key]);
  useEffect(() => { listeners.add(run); return () => { listeners.delete(run); }; }, [run]);
  return { data, error, loading, refetch: run, setData };
}
