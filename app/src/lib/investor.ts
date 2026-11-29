// Your own investing numbers. Kept on this device; the board re-runs every lot's bid maths with them.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { calcBid } from './bid';
import type { Lot } from './types';

export type Investor = {
  margin: number;        // % profit you want on resale value, after all costs
  risky_add: number;     // extra % for lots with legal problems (shared ownership, squatters, disputes)
  closing: number;       // % on top of the price: transfer tax, registry, notary, lawyer
  vehicle_closing: number;  // same for vehicles: transfer tax, matrícula, lawyer
  max_price: number | null;  // hide lots whose minimum bid is above this
  budget: number | null;     // total you can commit across planned bids
};

export const DEFAULT_INVESTOR: Investor = { margin: 20, risky_add: 10, closing: 4, vehicle_closing: 2, max_price: null, budget: null };
const KEY = 'kd.investor';

export async function readInvestor(): Promise<Investor> {
  try { const v = await AsyncStorage.getItem(KEY); return v ? { ...DEFAULT_INVESTOR, ...JSON.parse(v) } : DEFAULT_INVESTOR; }
  catch { return DEFAULT_INVESTOR; }
}
export async function writeInvestor(p: Partial<Investor>) {
  const next = { ...(await readInvestor()), ...p };
  await AsyncStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

/** Same formula as the scraper (bid.py), with your margin and closing costs instead of the defaults. */
export function rescore(l: Lot, inv: Investor): Lot {
  if (l.premium_pct == null || l.market_value_est == null || l.base_value == null) return l;  // older snapshot
  const r = calcBid({
    legalMin: l.base_value, marketValue: l.market_value_est,
    marginPct: inv.margin + (l.needs_lawyer ? inv.risky_add : 0),
    closingPct: l.type_group === 'vehicle' ? inv.vehicle_closing : inv.closing,
    repairs: l.repairs ?? 0, possession: l.possession_cost ?? 0, premiumPct: l.premium_pct, payment: 'contado',
  });
  return {
    ...l, verdict: r.verdict, max_bid: Math.round(r.maxBid * 100) / 100, suggested_bid: r.suggested,
    est_total_cost: r.totalCost, est_profit: r.profit,
    deposit: r.suggested == null ? null : r.suggested * 0.1, deposit_instalments: r.suggested == null ? null : r.suggested * 0.15,
  };
}
