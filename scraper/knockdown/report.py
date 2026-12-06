import csv
import html
import json
from datetime import datetime

COLS = ["score", "verdict", "suggested_bid", "max_bid", "deposit_10pct", "market_value_est", "source", "institution", "code", "auction_date", "province", "canton", "type", "round", "appraisal", "base_value",
        "base_pct", "land_m2", "built_m2", "ppm2", "peer_median_ppm2", "flags", "why", "summary",
        "sector", "court", "case_number", "bids_end", "market_basis", "est_profit", "needs_lawyer"]


def flatten(l):
    f = l.get("features") or {}
    return {**{k: l.get(k) for k in COLS}, "land_m2": f.get("land_m2"), "built_m2": f.get("built_m2"),
            "summary": f.get("summary") or (l.get("description") or "")[:220]}


def write_csv(lots, path):
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=COLS)
        w.writeheader()
        for l in lots:
            w.writerow(flatten(l))


def write_html(lots, path, title):
    data = json.dumps([flatten(l) for l in lots], ensure_ascii=False, default=str)
    data = data.replace("<", "\\u003c").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    page = f"""<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{html.escape(title)}</title>
<style>
body{{font:14px/1.4 system-ui,sans-serif;margin:0;background:#f6f7f9;color:#1b1f24}}
header{{padding:16px 20px;background:#16325c;color:#fff}} h1{{margin:0;font-size:20px}}
.sub{{opacity:.8;font-size:13px}} .bar{{display:flex;flex-wrap:wrap;gap:8px;padding:12px 20px}}
select,input{{padding:6px 8px;border:1px solid #ccd;border-radius:6px;font:inherit}}
.wrap{{overflow:auto;padding:0 12px 24px}} table{{border-collapse:collapse;width:100%;background:#fff}}
th,td{{padding:6px 8px;border-bottom:1px solid #e5e7eb;text-align:left;vertical-align:top}}
th{{position:sticky;top:0;background:#eef1f6;cursor:pointer;white-space:nowrap}}
td.n{{text-align:right;white-space:nowrap}} .s{{font-weight:700}} .flag{{color:#b42318;font-size:12px}}
.why{{color:#067647;font-size:12px}} .sum{{font-size:12px;color:#475467;max-width:420px}}
</style></head><body>
<header><h1>{html.escape(title)}</h1><div class="sub">Generated {datetime.now():%Y-%m-%d %H:%M}.
Look up a lot on the portal with Búsqueda por Código, using the number after EC-RJ-.
Bid $ = suggested sealed bid; Max $ = most you can pay and still hit the target margin. Estimates only: check the property and title before bidding.</div></header>
<div class="bar"><select id="prov"><option value="">All provinces</option></select>
<select id="grp"><option value="">All types</option></select>
<input id="q" placeholder="Search text"><input id="max" type="number" placeholder="Max base USD">
<label><input id="noflag" type="checkbox"> No red flags</label><label><input id="bidonly" type="checkbox" checked> BID only</label><span id="cnt"></span></div>
<div class="wrap"><table><thead><tr id="h"></tr></thead><tbody id="b"></tbody></table></div>
<script>
const D={data};
const C=[["score","Score"],["verdict","Verdict"],["suggested_bid","Bid $"],["max_bid","Max $"],["deposit_10pct","Deposit $"],["institution","Source"],["code","Code"],["auction_date","Date"],["province","Province"],["canton","Canton"],
["type","Type"],["round","Round"],["appraisal","Appraisal $"],["base_value","Base $"],["base_pct","%"],
["land_m2","Land m²"],["built_m2","Built m²"],["ppm2","$/m²"],["peer_median_ppm2","Peer $/m²"],["summary","Notes"]];
let sk="score",sd=-1;const $=i=>document.getElementById(i);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}}[c]));
const fmt=v=>v==null||v===""?"":typeof v==="number"?v.toLocaleString("en-US",{{maximumFractionDigits:0}}):esc(v);
[...new Set(D.map(r=>r.province))].sort().forEach(p=>$("prov").add(new Option(p,p)));
[...new Set(D.map(r=>r.type))].sort().forEach(p=>$("grp").add(new Option(p,p)));
$("h").innerHTML=C.map(c=>`<th data-k="${{c[0]}}">${{c[1]}}</th>`).join("");
$("h").onclick=e=>{{const k=e.target.dataset.k;if(!k)return;sd=k===sk?-sd:-1;sk=k;draw()}};
["prov","grp","q","max","noflag","bidonly"].forEach(i=>$(i).oninput=draw);
function draw(){{const p=$("prov").value,g=$("grp").value,q=$("q").value.toLowerCase(),m=+$("max").value,nf=$("noflag").checked,bo=$("bidonly").checked;
let R=D.filter(r=>(!p||r.province===p)&&(!g||r.type===g)&&(!m||r.base_value<=m)&&(!nf||!r.flags)&&(!bo||(r.verdict||"").startsWith("BID"))&&
(!q||JSON.stringify(r).toLowerCase().includes(q)));
R.sort((a,b)=>{{const x=a[sk],y=b[sk];return (x==null)-(y==null)||(x>y?1:x<y?-1:0)*sd}});
$("cnt").textContent=R.length+" lots";
$("b").innerHTML=R.map(r=>"<tr>"+C.map(([k])=>{{const v=r[k];
if(k==="summary")return `<td class="sum">${{esc(v||"")}}${{r.why?`<div class="why">+ ${{esc(r.why)}}</div>`:""}}${{r.flags?`<div class="flag">! ${{esc(r.flags)}}</div>`:""}}</td>`;
return `<td class="${{typeof v==="number"?"n":""}} ${{k==="score"?"s":""}}">${{fmt(v)}}</td>`}}).join("")+"</tr>").join("")}}
draw();
</script></body></html>"""
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(page)


def _fmt(v):
    return f"${v:,.0f}" if isinstance(v, (int, float)) else "-"


def _line(l):
    return (f"| {l.get('institution') or l['source']} {l['code']} | {l['auction_date']} | {(l['province'] or '').title()}/{(l['canton'] or '').title()} | {l['type']} | "
            f"{_fmt(l['legal_min_bid'])} | {_fmt(l.get('suggested_bid'))} | {_fmt(l['max_bid'])} | "
            f"{_fmt(l.get('deposit_10pct'))} | {l['score']} | {l.get('flags') or ''} |")


HEAD = ("| Code | Date | Location | Type | Min bid | Suggested bid | Max bid | Deposit 10% | Score | Flags |\n"
        "|---|---|---|---|---|---|---|---|---|---|")


def write_digest(lots, path, today, new_codes, horizon_end, n=10):
    bids = [l for l in lots if (l.get("verdict") or "").startswith("BID")]
    soon = [l for l in bids if today <= l["auction_date"] <= horizon_end]
    new = [l for l in lots if l["code"] in new_codes]
    props = [l for l in lots if l["auction_date"] >= today and "terrestre" not in (l["type"] or "").lower()
             and "moto" not in (l["type"] or "").lower()]
    cheapest = sorted(props, key=lambda l: l["legal_min_bid"] or 9e12)[:n]
    out = [f"# Knockdown: daily digest {today}", "",
           f"{len(lots)} upcoming lots tracked, {len(new)} new today, {len(bids)} worth bidding on.", ""]
    sections = [(f"Best deals, next auctions (to {horizon_end})", soon[:n]),
                ("Best deals, all upcoming", bids[:n]),
                ("New today (best first)", new[:n]),
                ("Cheapest properties", cheapest)]
    for title, rows in sections:
        out += [f"## {title}", ""]
        out += [HEAD] + [_line(l) for l in rows] if rows else ["None."]
        out.append("")
    out += ["Bids need a 10% deposit (15% for instalment bids), paid before the auction day. "
            "1st and 2nd auctions accept nothing below 100% of the appraisal. "
            "Lots flagged fractional_rights, invasion or legal_issues need a lawyer's review."]
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(out))
    return "\n".join(out)
