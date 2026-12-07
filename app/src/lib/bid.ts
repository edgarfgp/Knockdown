// Client-side mirror of scraper/knockdown/bid.py so you can stress-test a lot with your own assumptions.

export type BidInputs = {
  legalMin: number;        // portal minimum (100% of appraisal in 1st/2nd auction, lower afterwards)
  marketValue: number;     // what you can sell it for
  marginPct: number;       // target profit vs market value
  closingPct: number;      // alcabala, registro, notary, legal fees
  repairs: number;         // $
  possession: number;      // eviction / holding costs $
  premiumPct: number;      // competition premium over the minimum
  payment: 'contado' | 'plazo';
};

export type BidResult = {
  maxBid: number; suggested: number | null; verdict: 'BID' | 'BID (thin)' | 'PASS'; deposit: number | null;
  totalCost: number | null; profit: number | null; roiPct: number | null;
};

const roundUpOdd = (x: number) => Math.ceil(x / 10) * 10 + 7;

export function calcBid(i: BidInputs): BidResult {
  const maxBid = (i.marketValue * (1 - i.marginPct / 100) - i.repairs - i.possession) / (1 + i.closingPct / 100);
  const target = roundUpOdd(i.legalMin * (1 + i.premiumPct / 100));
  let verdict: BidResult['verdict'];
  let suggested: number | null;
  if (maxBid < i.legalMin) { verdict = 'PASS'; suggested = null; }
  else if (target <= maxBid) { verdict = 'BID'; suggested = target; }
  else { verdict = 'BID (thin)'; suggested = Math.min(roundUpOdd(i.legalMin), Math.max(i.legalMin, Math.floor(maxBid))); }
  const depositPct = i.payment === 'plazo' ? 0.15 : 0.1;
  const totalCost = suggested == null ? null : suggested * (1 + i.closingPct / 100) + i.repairs + i.possession;
  const profit = totalCost == null ? null : i.marketValue - totalCost;
  return {
    maxBid, suggested, verdict, deposit: suggested == null ? null : suggested * depositPct, totalCost, profit,
    roiPct: totalCost && profit != null ? (100 * profit) / totalCost : null,
  };
}

/** Rental view: gross yield and payback with Ecuador-typical defaults (editable in the UI). */
export function rentalView(totalCost: number, monthlyRent: number, vacancyPct = 8, opexPct = 15) {
  const annual = monthlyRent * 12 * (1 - vacancyPct / 100) * (1 - opexPct / 100);
  return { netYieldPct: (100 * annual) / totalCost, paybackYears: annual > 0 ? totalCost / annual : null };
}

/** Why a lot is PASS or THIN, from the same numbers the verdict used. */
export type VerdictWhy = {
  value: number; marginPct: number; marginAmt: number; repairs: number; possession: number;
  closingPct: number; closingAmt: number; maxBid: number; min: number;
  gap: number;              // PASS: how far the minimum is above your max; THIN: room between them
  leftPct: number;          // margin you'd actually get buying at the minimum
  target: number;           // where expected competition takes the price
};

export function explainVerdict(i: Omit<BidInputs, 'payment'>): VerdictWhy {
  const maxBid = (i.marketValue * (1 - i.marginPct / 100) - i.repairs - i.possession) / (1 + i.closingPct / 100);
  const allIn = i.legalMin * (1 + i.closingPct / 100) + i.repairs + i.possession;
  return {
    value: i.marketValue, marginPct: i.marginPct, marginAmt: (i.marketValue * i.marginPct) / 100,
    repairs: i.repairs, possession: i.possession, closingPct: i.closingPct, closingAmt: (maxBid * i.closingPct) / 100,
    maxBid, min: i.legalMin, gap: Math.abs(i.legalMin - maxBid),
    leftPct: i.marketValue ? (100 * (i.marketValue - allIn)) / i.marketValue : 0,
    target: roundUpOdd(i.legalMin * (1 + i.premiumPct / 100)),
  };
}

/** User investing assumptions shared between static mode (AsyncStorage) and remote mode (Cloudflare Worker API). */
export type Investor = {
  margin: number;            // % profit you want on resale value, after all costs
  risky_add: number;         // extra % for lots with legal problems (shared ownership, squatters, disputes)
  closing: number;           // % on top of the price: transfer tax, registry, notary, lawyer
  vehicle_closing: number;   // same for vehicles: transfer tax, matrícula, lawyer
  max_price: number | null;  // hide lots whose minimum bid is above this
  budget: number | null;     // total you can commit across planned bids
};

export const DEFAULT_INVESTOR: Investor = { margin: 20, risky_add: 10, closing: 4, vehicle_closing: 2, max_price: null, budget: null };

export type RescorableLot = {
  base_value?: number | null;
  market_value_est?: number | null;
  premium_pct?: number | null;
  needs_lawyer?: number | boolean | null;
  type_group?: string | null;
  repairs?: number | null;
  possession_cost?: number | null;
};

/** Same formula as the scraper (bid.py), with your margin and closing costs instead of the defaults. */
export function rescoreLot<T extends RescorableLot>(l: T, inv: Investor): T {
  if (l.premium_pct == null || l.market_value_est == null || l.base_value == null) return l;
  const r = calcBid({
    legalMin: l.base_value, marketValue: l.market_value_est,
    marginPct: inv.margin + (l.needs_lawyer ? inv.risky_add : 0),
    closingPct: l.type_group === 'vehicle' ? inv.vehicle_closing : inv.closing,
    repairs: l.repairs ?? 0, possession: l.possession_cost ?? 0, premiumPct: l.premium_pct, payment: 'contado',
  });
  return {
    ...l,
    verdict: r.verdict,
    max_bid: Math.round(r.maxBid * 100) / 100,
    suggested_bid: r.suggested,
    est_total_cost: r.totalCost,
    est_profit: r.profit,
    deposit: r.suggested == null ? null : Math.round(r.suggested * 10) / 100,
    deposit_instalments: r.suggested == null ? null : Math.round(r.suggested * 15) / 100,
  };
}
