-- Scraped tables: fully refreshed every day by the scraper (scraper/d1.sql).
CREATE TABLE IF NOT EXISTS lots (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, code TEXT NOT NULL, institution TEXT, type TEXT, type_group TEXT,
  province TEXT, canton TEXT, parish TEXT, address TEXT, auction_date TEXT, doc_deadline TEXT, visit_date TEXT,
  hearing_date TEXT, bids_end TEXT, appraisal REAL, base_value REAL, base_pct INTEGER, round TEXT,
  instalments_ok INTEGER, office TEXT, case_number TEXT, description TEXT, photo_url TEXT, source_url TEXT,
  first_seen TEXT, last_seen TEXT, gallery TEXT
);
CREATE INDEX IF NOT EXISTS ix_lots_date ON lots(auction_date);
CREATE INDEX IF NOT EXISTS ix_lots_prov ON lots(province, canton);

CREATE TABLE IF NOT EXISTS analysis (
  id TEXT PRIMARY KEY, score REAL, verdict TEXT, suggested_bid REAL, max_bid REAL, deposit REAL,
  deposit_instalments REAL, market_value_est REAL, market_basis TEXT, est_total_cost REAL, est_profit REAL,
  ppm2 REAL, peer_median_ppm2 REAL, peer_value REAL, land_m2 REAL, built_m2 REAL, flags TEXT, positives TEXT,
  why TEXT, summary TEXT, needs_lawyer INTEGER, times_listed INTEGER, border_zone TEXT,
  repairs REAL, possession_cost REAL, premium_pct REAL, year INTEGER, km INTEGER, make TEXT, model TEXT, computed_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_analysis_score ON analysis(score);

CREATE TABLE IF NOT EXISTS geo (
  id TEXT PRIMARY KEY, lat REAL, lon REAL, precision TEXT, label TEXT, v INTEGER
);

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

-- User tables: never touched by the sync. Applications keep a snapshot so they survive the lot leaving the board.
CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY, lot_id TEXT NOT NULL, lot_snapshot TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'watching',
  bid_amount REAL, payment TEXT NOT NULL DEFAULT 'contado', max_bid REAL, checklist TEXT NOT NULL DEFAULT '[]',
  notes TEXT, outcome_price REAL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_app_lot ON applications(lot_id);

-- Saved lots ("Watching"). `saved` is the lot as it was when saved, to show what changed since.
CREATE TABLE IF NOT EXISTS watchlist (lot_id TEXT PRIMARY KEY, saved_at TEXT NOT NULL, saved TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS scenarios (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, filters TEXT NOT NULL, sort TEXT NOT NULL DEFAULT 'score',
  position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO scenarios (id, name, description, filters, sort, position, created_at) VALUES
 ('best', 'Best deals', 'Worth bidding on, highest score first', '{"verdict":"BID"}', 'score', 0, datetime('now')),
 ('flip', 'Quick flip under $40k', 'Houses and flats worth bidding on, no red flags, under $40k', '{"verdict":"BID","type_group":"built","max_price":40000,"no_flags":true}', 'profit', 1, datetime('now')),
 ('discount', 'Biggest discounts', 'Base price well below appraisal (re-auctions, BIESS second rounds)', '{"max_base_pct":80}', 'discount', 2, datetime('now')),
 ('cheap', 'Cheapest properties', 'Real estate sorted by minimum bid', '{"exclude_vehicles":true}', 'price', 3, datetime('now')),
 ('land', 'Land banking', 'Urban and rural land worth bidding on', '{"verdict":"BID","type_group":"land"}', 'score', 4, datetime('now')),
 ('loja', 'Loja', 'Everything in Loja province', '{"province":"LOJA"}', 'score', 5, datetime('now')),
 ('soon', 'Closing in 14 days', 'Worth bidding on with the auction in the next two weeks', '{"verdict":"BID","days":14}', 'date', 6, datetime('now'));
