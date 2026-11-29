export type Verdict = 'BID' | 'BID (thin)' | 'PASS';
export type Source = 'judicial' | 'biess' | 'cfn';

export type Lot = {
  id: string; source: Source; code: string; institution: string | null; type: string; type_group: string;
  province: string | null; canton: string | null; parish: string | null; address: string | null;
  auction_date: string; doc_deadline: string | null; visit_date: string | null; hearing_date: string | null;
  bids_end: string | null; appraisal: number | null; base_value: number | null; base_pct: number | null;
  round: string | null; instalments_ok: number | null; office: string | null; case_number: string | null;
  description?: string | null; excerpt?: string | null; photo_url: string | null; source_url: string | null;
  first_seen: string; score: number | null; verdict: Verdict | null; suggested_bid: number | null;
  max_bid: number | null; deposit: number | null; deposit_instalments: number | null;
  market_value_est: number | null; market_basis: string | null; est_total_cost: number | null;
  est_profit: number | null; ppm2: number | null; peer_median_ppm2: number | null; land_m2: number | null;
  built_m2: number | null; flags: string | null; positives: string | null; why: string | null;
  summary: string | null; needs_lawyer: number | null; times_listed: number | null; border_zone: 'urban' | 'rural' | 'unknown' | null;
  application_id: string | null; application_status: string | null; watched?: boolean;
  photos?: string[]; is_new?: boolean; year?: number | null; km?: number | null; make?: string | null; model?: string | null; lat?: number | null; lon?: number | null; geo?: string | null; repairs?: number | null; possession_cost?: number | null; premium_pct?: number | null;
};

export type Filters = {
  q?: string; source?: string; institution?: string; province?: string; canton?: string; type_group?: string; verdict?: string;
  min_price?: number; max_price?: number; max_base_pct?: number; days?: number; no_flags?: boolean;
  instalments?: boolean; exclude_vehicles?: boolean; min_score?: number; foreign_ok?: boolean; size_known?: boolean; fresh?: boolean;
};

export type BuyerProfile = { foreigner: boolean; abroad: boolean; has_cedula: boolean; has_ec_bank: boolean };

export type Scenario = { id: string; name: string; description: string | null; filters: Filters; sort: string; count: number };

export type Step = { key: string; title: string; detail: string; due: string | null; done: boolean; url?: string };

export type Application = {
  id: string; lot_id: string; lot_snapshot: Lot; status: string; bid_amount: number | null;
  payment: 'contado' | 'plazo'; max_bid: number | null; checklist: Step[]; notes: string | null;
  outcome_price: number | null; created_at: string; updated_at: string; score?: number | null;
  live_auction_date?: string | null;
};

/** A saved lot: what it looked like when saved, its live version (null once it leaves the portals) and what changed. */
export type WatchEntry = {
  lot_id: string; saved_at: string; saved: Lot; lot: Lot | null;
  changes: { price_from?: number | null; date_from?: string; round_from?: string | null; gone?: boolean };
};

export type Place = { province: string; canton: string | null; n: number };

export type Facets = {
  sources: { source: string; institution: string | null; n: number }[];
  provinces: { province: string; n: number }[];
  types: { type_group: string; n: number }[];
  last_sync: { updated_at: string; previous_updated_at?: string | null; lots: number } | null;
  new_lots?: number;  // first seen in the latest refresh
};

export type LotDetail = {
  lot: Lot; comparables: Lot[];
  area_stats: { n: number; avg_ppm2: number | null; min_ppm2: number | null; max_ppm2: number | null; avg_base_pct: number | null } | null;
  application: Application | null;
  market?: Market | null;
};

/** Sell-through record from our own daily refreshes (history.json). */
export type Market = {
  scope: 'province' | 'national';
  listed: number; repeat: number;      // open lots now, and how many already failed a round
  outcome_scope: 'province' | 'national';
  unsold: number; outcomes: number;    // past hearings resolved: came back unsold / all resolved
  since: string | null; ready: boolean; min: number;
};
