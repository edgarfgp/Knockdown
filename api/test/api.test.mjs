import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const API_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_DIR = path.resolve(API_DIR, "..");

let worker;
let env;
let openLotId;
let expiredDocLotId;
const authHeaders = { Authorization: "Bearer test-token", "Content-Type": "application/json" };

function makeD1(db) {
  return {
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) {
          bound = args.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v));
          return stmt;
        },
        async all() {
          return { results: db.prepare(sql).all(...bound), success: true };
        },
        async first(col) {
          const row = db.prepare(sql).get(...bound);
          if (!row) return null;
          return col ? row[col] : row;
        },
        async run() {
          return { success: true, meta: db.prepare(sql).run(...bound) };
        },
      };
      return stmt;
    },
  };
}

before(async () => {
  const outBundle = path.join(os.tmpdir(), `knockdown-api-test-${process.pid}.mjs`);
  execSync(`npx esbuild src/index.ts --bundle --format=esm --platform=neutral --outfile=${outBundle}`, {
    cwd: API_DIR,
    stdio: "pipe",
  });
  worker = (await import(pathToFileURL(outBundle).href)).default;
  fs.unlinkSync(outBundle);

  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(fs.readFileSync(path.join(API_DIR, "schema.sql"), "utf8"));

  // Seed deterministic upcoming, expired-doc, and geo rows
  const today = new Date(Date.now() - 5 * 3600e3);
  const shift = (days) => {
    const d = new Date(today.getTime() + days * 86400e3);
    return d.toISOString().slice(0, 10);
  };
  openLotId = "judicial:EC-RJ-OPEN1";
  expiredDocLotId = "cfn:CFN-EXPIRED-DOC";

  sqlite.prepare(
    `INSERT INTO lots (id,source,code,institution,type,type_group,province,canton,auction_date,doc_deadline,appraisal,base_value,base_pct,round,instalments_ok,description,first_seen,last_seen)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(openLotId, "judicial", "EC-RJ-OPEN1", "Función Judicial", "Casa", "built", "PICHINCHA", "QUITO", shift(10), null, 100000, 70000, 70, "Tercer Señalamiento", 1, "Casa amplia", "2026-12-05T10:00:00+00:00", "2026-12-05T10:00:00+00:00");

  sqlite.prepare(
    `INSERT INTO lots (id,source,code,institution,type,type_group,province,canton,auction_date,doc_deadline,appraisal,base_value,base_pct,round,instalments_ok,description,first_seen,last_seen)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(expiredDocLotId, "cfn", "CFN-EXPIRED-DOC", "CFN", "Terreno", "land", "GUAYAS", "GUAYAQUIL", shift(15), shift(-2), 80000, 80000, 100, "Primer Señalamiento", 0, "Terreno", "2026-12-01T10:00:00+00:00", "2026-12-05T10:00:00+00:00");

  sqlite.prepare(
    `INSERT INTO analysis (id,score,verdict,suggested_bid,max_bid,deposit,deposit_instalments,market_value_est,market_basis,est_total_cost,est_profit,needs_lawyer,times_listed,repairs,possession_cost,premium_pct)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(openLotId, 82, "BID", 72457, 76923, 7245.7, 10868.55, 100000, "appraisal x 1.0", 75355.28, 24644.72, 0, 1, 0, 0, 3.5);

  sqlite.prepare(
    `INSERT INTO analysis (id,score,verdict,suggested_bid,max_bid,deposit,deposit_instalments,market_value_est,market_basis,est_total_cost,est_profit,needs_lawyer,times_listed,repairs,possession_cost,premium_pct)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(expiredDocLotId, 45, "PASS", null, 61538, null, null, 80000, "appraisal x 1.0", null, null, 0, 1, 0, 0, 5.0);

  sqlite.prepare("INSERT INTO geo (id,lat,lon,precision,label,v) VALUES (?,?,?,?,?,?)").run(openLotId, -0.1807, -78.4678, "exact", "coords", 2);
  sqlite.prepare("INSERT INTO meta (key,value) VALUES ('last_sync', ?)").run(
    JSON.stringify({ updated_at: "2026-12-05T19:00:00+00:00", previous_updated_at: "2026-12-04T19:00:00+00:00", lots: 2 }),
  );
  sqlite.prepare("INSERT INTO meta (key,value) VALUES ('history', ?)").run(
    JSON.stringify({ since: "2026-11-23", min_outcomes: 10, groups: [{ type_group: "built", province: null, listed: 20, repeat: 5, unsold: 6, not_back: 4, outcomes: 10 }] }),
  );

  env = { DB: makeD1(sqlite), API_TOKEN: "test-token", ALLOWED_ORIGIN: "https://example.com" };
});

describe("Knockdown Worker API", () => {
  it("exposes unauthenticated health and enforces bearer auth + non-empty API_TOKEN", async () => {
    const h = await worker.request("http://test/api/health", {}, env);
    assert.equal(h.status, 200);
    assert.deepEqual(await h.json(), { ok: true });

    assert.equal((await worker.request("http://test/api/lots", {}, env)).status, 401);
    assert.equal((await worker.request("http://test/api/lots", { headers: authHeaders }, { ...env, API_TOKEN: "" })).status, 503);
  });

  it("handles invalid and negative limit/offset safely without 500 or cap bypass", async () => {
    for (const qs of ["limit=abc", "limit=-5", "offset=-1", "offset=abc", "days=abc", "min_price=abc"]) {
      const res = await worker.request(`http://test/api/lots?${qs}`, { headers: authHeaders }, env);
      assert.equal(res.status, 200, `Expected 200 for ${qs}`);
      const body = await res.json();
      assert.equal(body.total, 1);
      assert.equal(body.items.length, 1);
    }
  });

  it("filters expired doc_deadline consistently across lots, facets, places, cantons, and map-lots", async () => {
    const [lotsRes, facetsRes, placesRes, mapRes] = await Promise.all([
      worker.request("http://test/api/lots", { headers: authHeaders }, env),
      worker.request("http://test/api/facets", { headers: authHeaders }, env),
      worker.request("http://test/api/places", { headers: authHeaders }, env),
      worker.request("http://test/api/map-lots", { headers: authHeaders }, env),
    ]);
    const lots = await lotsRes.json();
    const facets = await facetsRes.json();
    const places = await placesRes.json();
    const mapLots = await mapRes.json();

    assert.equal(lots.total, 1);
    assert.equal(facets.sources.reduce((s, x) => s + x.n, 0), 1);
    assert.equal(facets.new_lots, 1);
    assert.equal(places.length, 2); // Pichincha + Quito (Guayas expired)
    assert.equal(mapLots.total, 1);
    assert.equal(mapLots.items[0].lat, -0.1807);
    assert.equal(mapLots.items[0].geo, "exact");
  });

  it("supports fresh filter and returns market history on lot detail", async () => {
    const freshRes = await worker.request("http://test/api/lots?fresh=1", { headers: authHeaders }, env);
    assert.equal((await freshRes.json()).total, 1);

    const detRes = await worker.request(`http://test/api/lots/${encodeURIComponent(openLotId)}`, { headers: authHeaders }, env);
    const det = await detRes.json();
    assert.equal(det.lot.id, openLotId);
    assert.equal(det.market.ready, true);
    assert.equal(det.market.unsold, 6);
  });

  it("allows clearing bid_amount to null on PATCH and protects built-in scenarios", async () => {
    const createRes = await worker.request("http://test/api/applications", {
      method: "POST", headers: authHeaders, body: JSON.stringify({ lot_id: openLotId, payment: "contado" }),
    }, env);
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.bid_amount, 72457);

    const patchRes = await worker.request(`http://test/api/applications/${created.id}`, {
      method: "PATCH", headers: authHeaders, body: JSON.stringify({ bid_amount: null }),
    }, env);
    assert.equal(patchRes.status, 200);
    assert.equal((await patchRes.json()).bid_amount, null);

    const delBuiltin = await worker.request("http://test/api/scenarios/best", { method: "DELETE", headers: authHeaders }, env);
    assert.equal(delBuiltin.status, 400);
  });
});
