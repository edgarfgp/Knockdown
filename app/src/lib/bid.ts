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
