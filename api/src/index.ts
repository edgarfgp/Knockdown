import { Hono } from "hono";
import { cors } from "hono/cors";
import { bearerAuth } from "hono/bearer-auth";
import { buildChecklist, type BuyerProfile, type Step } from "../../app/src/lib/checklists";

type Env = { DB: D1Database; API_TOKEN: string; ALLOWED_ORIGIN: string };
const app = new Hono<{ Bindings: Env }>();

app.use("/api/*", async (c, next) => {
  const mw = cors({ origin: c.env.ALLOWED_ORIGIN || "*", allowHeaders: ["Authorization", "Content-Type"], allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE"] });
  return mw(c as any, next);
});
app.get("/api/health", (c) => c.json({ ok: true }));
app.use("/api/*", async (c, next) => {
  if (!c.env.API_TOKEN) return c.json({ error: "API token not configured" }, 503);
  return bearerAuth({ token: c.env.API_TOKEN })(c as any, next);
});

const LOT_SELECT = `SELECT l.*, a.score, a.verdict, a.suggested_bid, a.max_bid, a.deposit, a.deposit_instalments,
  a.market_value_est, a.market_basis, a.est_total_cost, a.est_profit, a.ppm2, a.peer_median_ppm2, a.land_m2, a.built_m2,
  a.flags, a.positives, a.why, a.summary, a.needs_lawyer, a.times_listed, a.border_zone,
  a.repairs, a.possession_cost, a.premium_pct,
  g.lat AS lat, g.lon AS lon, g.precision AS geo,
  ap.id AS application_id, ap.status AS application_status, (w.lot_id IS NOT NULL) AS watched
  FROM lots l LEFT JOIN analysis a USING(id) LEFT JOIN geo g USING(id) LEFT JOIN applications ap ON ap.lot_id = l.id LEFT JOIN watchlist w ON w.lot_id = l.id`;

const OPEN_SQL = "l.auction_date >= date('now', '-5 hours') AND (l.doc_deadline IS NULL OR l.doc_deadline >= date('now', '-5 hours'))";
const BUILT_IN_SCENARIOS = new Set(["best", "flip", "discount", "cheap", "land", "loja", "soon"]);

const SORTS: Record<string, string> = {
  score: "a.score DESC", price: "l.base_value ASC", date: "l.auction_date ASC", profit: "a.est_profit DESC",
  discount: "l.base_pct ASC, a.score DESC", ppm2: "a.ppm2 ASC", newest: "l.first_seen DESC, a.score DESC",
};

export type Filters = {
  q?: string; source?: string; institution?: string; province?: string; canton?: string; type_group?: string; verdict?: string;
  min_price?: number; max_price?: number; max_base_pct?: number; days?: number; from?: string; to?: string;
  no_flags?: boolean; instalments?: boolean; exclude_vehicles?: boolean; min_score?: number; foreign_ok?: boolean; size_known?: boolean; fresh?: boolean;
};

type SyncMeta = { updated_at: string; previous_updated_at?: string | null; lots: number };
type HistoryGroup = { type_group: string; province: string | null; listed: number; repeat: number; unsold: number; not_back: number; outcomes: number };
type HistoryData = { since: string | null; min_outcomes: number; groups: HistoryGroup[] };

async function getMeta<T>(db: D1Database, key: string): Promise<T | null> {
  const row = await db.prepare("SELECT value FROM meta WHERE key = ?").bind(key).first<{ value: string }>();
  if (!row) return null;
  try { return JSON.parse(row.value) as T; } catch { return null; }
}

function freshSince(meta: SyncMeta | null): string | null {
  if (!meta) return null;
  return meta.previous_updated_at ?? new Date(Date.parse(meta.updated_at) - 20 * 3600e3).toISOString();
}

function marketFor(h: HistoryData | null, lot: Record<string, any>) {
  if (!h) return null;
  const find = (prov: string | null) => h.groups.find((g) => g.type_group === lot.type_group && g.province === prov);
  const local = find(lot.province ?? null);
  const all = find(null);
  const g = local && local.listed >= 5 ? local : all;
  if (!g) return null;
  const o = local && local.outcomes >= h.min_outcomes ? local : all ?? g;
  return {
    scope: g === local ? "province" : "national", listed: g.listed, repeat: g.repeat,
    outcome_scope: o === local ? "province" : "national", unsold: o.unsold, outcomes: o.outcomes,
    since: h.since, ready: o.outcomes >= h.min_outcomes, min: h.min_outcomes,
  };
}

function where(f: Filters, since?: string | null): { sql: string; args: unknown[] } {
  // Ecuador time; CFN lots whose document deadline passed can no longer be bid on
  const w = [OPEN_SQL];
  const args: unknown[] = [];
  const add = (sql: string, ...v: unknown[]) => { w.push(sql); args.push(...v); };
  if (f.q) add("(l.description LIKE ? OR l.code LIKE ? OR l.province LIKE ? OR l.canton LIKE ? OR l.parish LIKE ? OR l.address LIKE ?)", ...Array(6).fill(`%${f.q}%`));
  if (f.source) add("l.source = ?", f.source);
  if (f.institution) add("l.institution = ?", f.institution);
  if (f.province) add("l.province = ?", f.province);
  if (f.canton) add("l.canton = ?", f.canton);
  if (f.type_group) add("l.type_group = ?", f.type_group);
  if (f.verdict === "BID") w.push("a.verdict LIKE 'BID%'");
  else if (f.verdict) add("a.verdict = ?", f.verdict);
  if (f.min_price != null) add("l.base_value >= ?", f.min_price);
  if (f.max_price != null) add("l.base_value <= ?", f.max_price);
  if (f.max_base_pct != null) add("l.base_pct <= ?", f.max_base_pct);
  if (f.min_score != null) add("a.score >= ?", f.min_score);
  if (f.days != null) add("l.auction_date <= date('now', '-5 hours', ?)", `+${Math.trunc(f.days)} days`);
  if (f.from) add("l.auction_date >= ?", f.from);
  if (f.to) add("l.auction_date <= ?", f.to);
  if (f.no_flags) w.push("(a.flags IS NULL OR a.flags = '')");
  if (f.instalments) w.push("l.instalments_ok = 1");
  if (f.exclude_vehicles) w.push("l.type_group != 'vehicle'");
  // a foreign buyer can't take rural border-zone land; urban needs authorization but is possible
  if (f.foreign_ok) w.push("(a.border_zone IS NULL OR a.border_zone != 'rural')");
  if (f.size_known) w.push("(a.land_m2 IS NOT NULL OR a.built_m2 IS NOT NULL)");
  if (f.fresh) {
    if (since) add("l.first_seen > ?", since);
    else w.push("0");
  }
  return { sql: w.join(" AND "), args };
}

function parseIntClamped(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw == null || raw === "") return fallback;
  const v = Number(raw);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(v)));
}

function parseFilters(qs: Record<string, string>): Filters {
  const num = (k: string) => {
    if (qs[k] == null || qs[k] === "") return undefined;
    const v = Number(qs[k]);
    return Number.isFinite(v) ? v : undefined;
  };
  const bool = (k: string) => qs[k] === "1" || qs[k] === "true";
  return {
    q: qs.q, source: qs.source, institution: qs.institution, province: qs.province, canton: qs.canton, type_group: qs.type_group,
    verdict: qs.verdict, min_price: num("min_price"), max_price: num("max_price"), max_base_pct: num("max_base_pct"),
    days: num("days"), from: qs.from, to: qs.to, no_flags: bool("no_flags"), instalments: bool("instalments"),
    exclude_vehicles: bool("exclude_vehicles"), min_score: num("min_score"), foreign_ok: bool("foreign_ok"), size_known: bool("size_known"),
    fresh: bool("fresh"),
  };
}

app.get("/api/lots", async (c) => {
  const qs = c.req.query();
  const filters = parseFilters(qs);
  const since = filters.fresh ? freshSince(await getMeta<SyncMeta>(c.env.DB, "last_sync")) : null;
  const { sql, args } = where(filters, since);
  const sort = SORTS[qs.sort ?? "score"] ?? SORTS.score;
  const limit = parseIntClamped(qs.limit, 50, 1, 200);
  const offset = parseIntClamped(qs.offset, 0, 0, 100000);
  const [rows, total] = await Promise.all([
    c.env.DB.prepare(`${LOT_SELECT} WHERE ${sql} ORDER BY ${sort} NULLS LAST LIMIT ? OFFSET ?`).bind(...args, limit, offset).all(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM lots l LEFT JOIN analysis a USING(id) WHERE ${sql}`).bind(...args).first<{ n: number }>(),
  ]);
  return c.json({ total: total?.n ?? 0, items: rows.results.map(slim) });
});

app.get("/api/map-lots", async (c) => {
  const qs = c.req.query();
  const filters = parseFilters(qs);
  const since = filters.fresh ? freshSince(await getMeta<SyncMeta>(c.env.DB, "last_sync")) : null;
  const { sql, args } = where({ ...filters, exclude_vehicles: true }, since);
  const [rows, total] = await Promise.all([
    c.env.DB.prepare(`${LOT_SELECT} WHERE ${sql} AND g.lat IS NOT NULL AND g.lon IS NOT NULL`).bind(...args).all(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM lots l LEFT JOIN analysis a USING(id) WHERE ${sql}`).bind(...args).first<{ n: number }>(),
  ]);
  return c.json({ total: total?.n ?? 0, items: rows.results.map(slim) });
});

// list views don't need the long appraisal text
function slim(r: Record<string, unknown>) {
  const { description, ...rest } = r;
  return { ...rest, excerpt: typeof description === "string" ? description.slice(0, 180) : null };
}

app.get("/api/lots/:id", async (c) => {
  const id = c.req.param("id");
  const lot = await c.env.DB.prepare(`${LOT_SELECT} WHERE l.id = ?`).bind(id).first<Record<string, any>>();
  if (!lot) return c.json({ error: "not found" }, 404);
  // comparables: same kind of property nearby, ranked by price closeness
  const [comps, stats, application, history] = await Promise.all([
    c.env.DB.prepare(
      `${LOT_SELECT} WHERE l.id != ? AND ${OPEN_SQL} AND l.type_group = ? AND l.province = ?
       ORDER BY (l.canton = ?) DESC, ABS(l.base_value - ?) ASC LIMIT 8`,
    ).bind(id, lot.type_group, lot.province, lot.canton, lot.base_value ?? 0).all(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS n, AVG(a.ppm2) AS avg_ppm2, MIN(a.ppm2) AS min_ppm2, MAX(a.ppm2) AS max_ppm2, AVG(l.base_pct) AS avg_base_pct
       FROM lots l JOIN analysis a USING(id) WHERE l.type_group = ? AND l.province = ? AND l.canton = ?`,
    ).bind(lot.type_group, lot.province, lot.canton).first(),
    lot.application_id
      ? c.env.DB.prepare("SELECT * FROM applications WHERE id = ?").bind(lot.application_id).first()
      : Promise.resolve(null),
    getMeta<HistoryData>(c.env.DB, "history"),
  ]);
  return c.json({
    lot, comparables: comps.results.map(slim), area_stats: stats,
    application: application && parseApp(application), market: marketFor(history, lot),
  });
});

app.get("/api/facets", async (c) => {
  const q = (sql: string) => c.env.DB.prepare(sql).all().then((r) => r.results);
  const live = `WHERE ${OPEN_SQL}`;
  const [sources, provinces, types, lastSync] = await Promise.all([
    q(`SELECT l.source, l.institution, COUNT(*) AS n FROM lots l ${live} GROUP BY l.source, l.institution ORDER BY n DESC`),
    q(`SELECT l.province, COUNT(*) AS n FROM lots l ${live} GROUP BY l.province ORDER BY l.province`),
    q(`SELECT l.type_group, COUNT(*) AS n FROM lots l ${live} GROUP BY l.type_group ORDER BY n DESC`),
    getMeta<SyncMeta>(c.env.DB, "last_sync"),
  ]);
  const since = freshSince(lastSync);
  const fresh = since
    ? await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM lots l ${live} AND l.first_seen > ?`).bind(since).first<{ n: number }>()
    : null;
  return c.json({ sources, provinces, types, last_sync: lastSync, new_lots: fresh?.n ?? 0 });
});

app.get("/api/cantons", async (c) => {
  const r = await c.env.DB.prepare(
    `SELECT l.canton, COUNT(*) AS n FROM lots l WHERE l.province = ? AND ${OPEN_SQL} GROUP BY l.canton ORDER BY l.canton`,
  ).bind(c.req.query("province") ?? "").all();
  return c.json(r.results);
});

app.get("/api/places", async (c) => {
  const live = `WHERE l.province IS NOT NULL AND ${OPEN_SQL}`;
  const [p, k] = await Promise.all([
    c.env.DB.prepare(`SELECT l.province, NULL AS canton, COUNT(*) AS n FROM lots l ${live} GROUP BY l.province`).all(),
    c.env.DB.prepare(`SELECT l.province, l.canton, COUNT(*) AS n FROM lots l ${live} AND l.canton IS NOT NULL GROUP BY l.province, l.canton`).all(),
  ]);
  return c.json([...p.results, ...k.results].sort((a: any, b: any) => b.n - a.n));
});

// ---- watchlist: saved lots, with what changed since they were saved
app.get("/api/watchlist", async (c) => {
  const saved = await c.env.DB.prepare("SELECT * FROM watchlist ORDER BY saved_at DESC").all<{ lot_id: string; saved_at: string; saved: string }>();
  const out = [];
  for (const w of saved.results) {
    const was = JSON.parse(w.saved);
    const live = await c.env.DB.prepare(`${LOT_SELECT} WHERE l.id = ? AND ${OPEN_SQL}`).bind(w.lot_id).first<Record<string, any>>();
    const changes: Record<string, unknown> = {};
    if (!live) changes.gone = true;
    else {
      if (live.base_value !== was.base_value) changes.price_from = was.base_value;
      if (live.auction_date !== was.auction_date) changes.date_from = was.auction_date;
      if ((live.round ?? null) !== (was.round ?? null)) changes.round_from = was.round ?? null;
    }
    out.push({ lot_id: w.lot_id, saved_at: w.saved_at, saved: was, lot: live ? slim(live) : null, changes });
  }
  return c.json(out);
});

app.post("/api/watchlist", async (c) => {
  const { lot_id } = await c.req.json<{ lot_id: string }>();
  const lot = await c.env.DB.prepare(`${LOT_SELECT} WHERE l.id = ?`).bind(lot_id).first<Record<string, any>>();
  if (!lot) return c.json({ error: "lot not found" }, 404);
  await c.env.DB.prepare("INSERT OR IGNORE INTO watchlist (lot_id, saved_at, saved) VALUES (?,?,?)")
    .bind(lot_id, new Date().toISOString(), JSON.stringify(slim(lot))).run();
  return c.body(null, 204);
});

app.delete("/api/watchlist/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM watchlist WHERE lot_id = ?").bind(c.req.param("id")).run();
  return c.body(null, 204);
});

// ---- buyer profile (single user): shapes the application checklist
const DEFAULT_PROFILE: BuyerProfile = { foreigner: false, abroad: false, has_cedula: false, has_ec_bank: false };

async function getProfile(db: D1Database): Promise<BuyerProfile> {
  const r = await db.prepare("SELECT value FROM meta WHERE key = 'buyer_profile'").first<{ value: string }>();
  return r ? { ...DEFAULT_PROFILE, ...JSON.parse(r.value) } : DEFAULT_PROFILE;
}

app.get("/api/profile", async (c) => c.json(await getProfile(c.env.DB)));

app.put("/api/profile", async (c) => {
  const b = await c.req.json<Partial<BuyerProfile>>();
  const next = { ...(await getProfile(c.env.DB)), ...b };
  await c.env.DB.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('buyer_profile', ?)").bind(JSON.stringify(next)).run();
  return c.json(next);
});

// ---- scenarios (saved filter presets)
app.get("/api/scenarios", async (c) => {
  const [r, lastSync] = await Promise.all([
    c.env.DB.prepare("SELECT * FROM scenarios ORDER BY position, created_at").all<Record<string, any>>(),
    getMeta<SyncMeta>(c.env.DB, "last_sync"),
  ]);
  const since = freshSince(lastSync);
  const out = await Promise.all(r.results.map(async (s) => {
    const filters = JSON.parse(s.filters) as Filters;
    const { sql, args } = where(filters, since);
    const n = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM lots l LEFT JOIN analysis a USING(id) WHERE ${sql}`).bind(...args).first<{ n: number }>();
    return { ...s, filters, count: n?.n ?? 0 };
  }));
  return c.json(out);
});

app.post("/api/scenarios", async (c) => {
  const b = await c.req.json<{ name: string; description?: string; filters: Filters; sort?: string }>();
  if (!b.name || !b.filters) return c.json({ error: "name and filters required" }, 400);
  const id = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO scenarios (id, name, description, filters, sort, position, created_at) VALUES (?,?,?,?,?,100,datetime('now'))")
    .bind(id, b.name, b.description ?? null, JSON.stringify(b.filters), b.sort ?? "score").run();
  return c.json({ id }, 201);
});

app.delete("/api/scenarios/:id", async (c) => {
  const id = c.req.param("id");
  if (BUILT_IN_SCENARIOS.has(id)) return c.json({ error: "cannot delete built-in scenario" }, 400);
  await c.env.DB.prepare("DELETE FROM scenarios WHERE id = ?").bind(id).run();
  return c.body(null, 204);
});

// ---- applications (guided bidding workflow)
const STATUSES = ["watching", "preparing", "docs_submitted", "deposit_ready", "bid_placed", "won", "lost", "withdrawn"];

function parseApp(a: Record<string, any>): Record<string, any> & { checklist: Step[] } {
  return { ...a, lot_snapshot: JSON.parse(a.lot_snapshot), checklist: JSON.parse(a.checklist) as Step[] };
}

app.get("/api/applications", async (c) => {
  const r = await c.env.DB.prepare(
    `SELECT ap.*, a.score, a.verdict, l.auction_date AS live_auction_date FROM applications ap
     LEFT JOIN lots l ON l.id = ap.lot_id LEFT JOIN analysis a ON a.id = ap.lot_id ORDER BY ap.updated_at DESC`,
  ).all<Record<string, any>>();
  return c.json(r.results.map(parseApp));
});

app.post("/api/applications", async (c) => {
  const b = await c.req.json<{ lot_id: string; payment?: "contado" | "plazo"; bid_amount?: number; status?: string }>();
  const lot = await c.env.DB.prepare(`${LOT_SELECT} WHERE l.id = ?`).bind(b.lot_id).first<Record<string, any>>();
  if (!lot) return c.json({ error: "lot not found" }, 404);
  const today = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
  if ((lot.doc_deadline && lot.doc_deadline < today) || lot.auction_date < today)
    return c.json({ error: "registration for this auction has closed" }, 409);
  const payment = b.payment ?? "contado";
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO applications (id, lot_id, lot_snapshot, status, bid_amount, payment, max_bid, checklist, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(lot_id) DO NOTHING`,
  ).bind(id, lot.id, JSON.stringify(lot), STATUSES.includes(b.status ?? "") ? b.status : "preparing",
    b.bid_amount ?? lot.suggested_bid ?? null, payment, lot.max_bid ?? null,
    JSON.stringify(buildChecklist(lot as any, payment, await getProfile(c.env.DB))), now, now).run();
  await c.env.DB.prepare("DELETE FROM watchlist WHERE lot_id = ?").bind(lot.id).run(); // moves from Watching to Bidding
  const row = await c.env.DB.prepare("SELECT * FROM applications WHERE lot_id = ?").bind(lot.id).first<Record<string, any>>();
  return c.json(parseApp(row!), 201);
});

app.patch("/api/applications/:id", async (c) => {
  const b = await c.req.json<Partial<{ status: string; bid_amount: number | null; payment: "contado" | "plazo"; notes: string | null; outcome_price: number | null; checklist: Step[]; toggle: string }>>();
  const cur = await c.env.DB.prepare("SELECT * FROM applications WHERE id = ?").bind(c.req.param("id")).first<Record<string, any>>();
  if (!cur) return c.json({ error: "not found" }, 404);
  const app_ = parseApp(cur);
  let checklist: Step[] = b.checklist ?? app_.checklist;
  if (b.toggle) checklist = checklist.map((s) => (s.key === b.toggle ? { ...s, done: !s.done } : s));
  if (b.payment && b.payment !== app_.payment) {
    const done = new Set(checklist.filter((s) => s.done).map((s) => s.key));
    checklist = buildChecklist(app_.lot_snapshot, b.payment, await getProfile(c.env.DB)).map((s) => ({ ...s, done: done.has(s.key) }));
  }
  if (b.status && !STATUSES.includes(b.status)) return c.json({ error: "bad status" }, 400);
  await c.env.DB.prepare(
    `UPDATE applications SET status = ?, bid_amount = ?, payment = ?, notes = ?, outcome_price = ?, checklist = ?, updated_at = ? WHERE id = ?`,
  ).bind(
    b.status ?? app_.status,
    "bid_amount" in b ? (b.bid_amount ?? null) : app_.bid_amount,
    b.payment ?? app_.payment,
    "notes" in b ? (b.notes ?? null) : app_.notes,
    "outcome_price" in b ? (b.outcome_price ?? null) : app_.outcome_price,
    JSON.stringify(checklist),
    new Date().toISOString(),
    app_.id,
  ).run();
  const row = await c.env.DB.prepare("SELECT * FROM applications WHERE id = ?").bind(app_.id).first<Record<string, any>>();
  return c.json(parseApp(row!));
});

app.delete("/api/applications/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM applications WHERE id = ?").bind(c.req.param("id")).run();
  return c.body(null, 204);
});

export default app;
