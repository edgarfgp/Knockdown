import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { calcBid, explainVerdict, rentalView } from "../src/lib/bid.ts";
import { buildChecklist } from "../src/lib/checklists.ts";
import { C } from "../src/constants/theme.ts";

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function contrastRatio(hexA, hexB) {
  const lum = (hx) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hx.slice(i, i + 2), 16) / 255);
    const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const [la, lb] = [lum(hexA), lum(hexB)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe("Theme WCAG 2.1 AA contrast", () => {
  it("meets >= 4.5:1 on every foreground/background pairing", () => {
    const pairs = [
      ["ink", "paper"], ["inkSoft", "paper"], ["inkFaint", "paper"], ["inkFaint", "card"], ["inkFaint", "paperDeep"],
      ["bid", "card"], ["bid", "bidSoft"], ["thin", "thinSoft"], ["thin", "card"], ["pass", "passSoft"],
      ["alert", "card"], ["alert", "alertSoft"], ["paper", "alert"], ["paper", "bid"], ["paper", "accent"],
      ["paper", "ink"], ["paperDeep", "ink"], ["paperDeep", "bid"], ["accent", "paper"], ["accent", "card"],
    ];
    for (const [fg, bg] of pairs) {
      const r = contrastRatio(C[fg], C[bg]);
      assert.ok(r >= 4.5, `${fg} (${C[fg]}) on ${bg} (${C[bg]}) has contrast ${r.toFixed(2)}:1 (< 4.5:1)`);
    }
  });
});

describe("Bid calculator & Python parity", () => {
  it("matches every lot in app/public/data/lots.json with default investor settings", () => {
    const lots = JSON.parse(fs.readFileSync(path.join(APP_DIR, "public/data/lots.json"), "utf8"));
    assert.ok(lots.length > 0);
    for (const l of lots) {
      if (l.premium_pct == null || l.market_value_est == null || l.base_value == null) continue;
      const r = calcBid({
        legalMin: l.base_value,
        marketValue: l.market_value_est,
        marginPct: 20 + (l.needs_lawyer ? 10 : 0),
        closingPct: l.type_group === "vehicle" ? 2 : 4,
        repairs: l.repairs ?? 0,
        possession: l.possession_cost ?? 0,
        premiumPct: l.premium_pct,
        payment: "contado",
      });
      assert.equal(r.verdict, l.verdict, `Verdict mismatch on ${l.id}`);
      assert.ok(Math.abs(Math.round(r.maxBid * 100) / 100 - l.max_bid) <= 0.05, `max_bid mismatch on ${l.id}`);
      if (l.verdict === "BID (thin)") {
        assert.ok(r.suggested != null && r.suggested >= l.base_value && r.suggested <= r.maxBid, `thin suggested out of bounds on ${l.id}`);
      } else {
        assert.equal(r.suggested, l.suggested_bid ?? null, `suggested_bid mismatch on ${l.id}`);
      }
    }
  });

  it("handles thin decimal edge case and rentalView", () => {
    const r = calcBid({
      legalMin: 10000.2, marketValue: 13000.65, marginPct: 20, closingPct: 4,
      repairs: 0, possession: 0, premiumPct: 5, payment: "contado",
    });
    assert.equal(r.verdict, "BID (thin)");
    assert.ok(r.suggested != null && r.suggested >= 10000.2 && r.suggested <= r.maxBid);
    const rv = rentalView(50000, 500);
    assert.ok(rv.netYieldPct > 9 && rv.paybackYears && rv.paybackYears < 11);
    const why = explainVerdict({ legalMin: 50000, marketValue: 50000, marginPct: 20, closingPct: 4, repairs: 0, possession: 0, premiumPct: 5 });
    assert.ok(why.gap > 0 && why.leftPct < 0);
  });
});

describe("Checklists & i18n coverage", () => {
  it("builds source-specific and buyer-profile steps", () => {
    const baseLot = {
      source: "cfn", auction_date: "2027-02-10", doc_deadline: "2027-02-01",
      visit_date: "2027-02-05", hearing_date: "2027-02-12", bids_end: null,
      source_url: "https://remates.cfn.fin.ec", code: "CFN-1", border_zone: "urban",
    };
    const steps = buildChecklist(baseLot, "plazo", { foreigner: true, abroad: true, has_cedula: false, has_ec_bank: false });
    const keys = steps.map((s) => s.key);
    assert.ok(keys.includes("poa") && keys.includes("id") && keys.includes("bank") && keys.includes("border") && keys.includes("forms"));
    assert.ok(steps.find((s) => s.key === "funds").title.includes("15%"));
  });

  it("covers every literal t()/tr() call in app/src with an entry in i18n-es.ts", () => {
    const esSrc = fs.readFileSync(path.join(APP_DIR, "src/lib/i18n-es.ts"), "utf8");
    const esKeys = new Set();
    for (const m of esSrc.matchAll(/(['"])((?:\\.|(?!\1).)*)\1\s*:/g)) {
      esKeys.add(m[2].replace(/\\'/g, "'").replace(/\\"/g, '"'));
    }
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      return e.isDirectory() ? walk(p) : (/\.(ts|tsx)$/.test(e.name) && e.name !== "i18n-es.ts" ? [p] : []);
    });
    const missing = [];
    for (const file of walk(path.join(APP_DIR, "src"))) {
      const src = fs.readFileSync(file, "utf8").replace(/\/\*\*[\s\S]*?\*\//g, "");
      for (const m of src.matchAll(/\b(?:t|tr)\(\s*(['"])((?:\\.|(?!\1).)*)\1/g)) {
        const k = m[2].replace(/\\'/g, "'").replace(/\\"/g, '"');
        if (!esKeys.has(k)) missing.push(`${path.relative(APP_DIR, file)}: ${k}`);
      }
    }
    assert.deepEqual(missing, []);
  });
});
