"""Unit and integration tests for the Knockdown scraper (stdlib unittest, no Playwright/Pillow needed)."""
import json
import os
import sqlite3
import tempfile
import unittest

from knockdown import bid, border, db, enrich, geo, health, history, report, score, scrape, vehicles
from knockdown.__main__ import export_d1
from knockdown.sources import cfn, common

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


class TestCommon(unittest.TestCase):
    def test_money(self):
        cases = [
            ("USD 16.064,08", 16064.08),
            ("$ 99,838.51", 99838.51),
            ("76,095.51", 76095.51),
            ("120,00", 120.0),
            ("120,5", 120.5),
            ("1,234,567", 1234567.0),
            ("1.234", 1234.0),
            ("15.50", 15.5),
        ]
        for raw, exp in cases:
            with self.subTest(raw=raw):
                self.assertEqual(common.money(raw), exp)

    def test_norm_province(self):
        self.assertEqual(common.norm_province("SANTO DOMINGO TSACHILAS"), "SANTO DOMINGO DE LOS TSÁCHILAS")
        self.assertEqual(common.norm_province("PROVINCIA DEL AZUAY"), "AZUAY")
        self.assertEqual(common.norm_province("Los Rios"), "LOS RÍOS")

    def test_type_group_parity_with_score(self):
        for t in ("Casa", "Departamento", "Villa", "Hotel", "Galpón", "Camaronera", "Bus", "Camión", "Terreno", "Derechos y Acciones", "Motos"):
            with self.subTest(t=t):
                self.assertEqual(common.type_group(t), score.group(t))


class TestCFN(unittest.TestCase):
    def test_guess_type_word_boundaries(self):
        # "GENERAL VILLAMIL" must not match "VILLA" -> Casa
        self.assertEqual(
            cfn.guess_type("LOTE DE TERRENO DENOMINADO EL PEDREGAL UBICADO EN LA PARROQUIA GENERAL VILLAMIL DEL CANTÓN PLAYAS", "Inmueble"),
            "Terreno",
        )
        # "LOCALIZACION" must not match "LOCAL" -> Local Comercial
        self.assertEqual(cfn.guess_type("TERRENO CON LOCALIZACION EN GUAYAQUIL", "Inmueble"), "Terreno")
        # "BUSCAR" must not match "BUS" -> Vehículo
        self.assertEqual(cfn.guess_type("TERRENO PARA BUSCAR OPORTUNIDAD", "Inmueble"), "Terreno")
        self.assertEqual(cfn.guess_type("LOTE DE TERRENO CON CASA DE 2 PISOS", "Inmueble"), "Casa")
        self.assertEqual(cfn.guess_type("LOCAL COMERCIAL EN PLANTA BAJA", "Inmueble"), "Local Comercial")

    def test_round_and_code_normalization(self):
        self.assertEqual(cfn._round("CFN-B.P.-GRCO-2023-0076-02-1SR-CS"), "Primer Señalamiento")
        self.assertEqual(cfn._round("CFN-B.P.-GRCO-2022-0009-02- 3S"), "Tercer Señalamiento")
        self.assertEqual(cfn._norm_code("CFN-B.P.-GRCO-2022-0072-02-2S R"), "CFN-B.P.-GRCO-2022-0072-02-2SR")
        self.assertEqual(cfn._norm_code("CFN-B.P.-GRCO- 2025-0010-02- 1SR"), "CFN-B.P.-GRCO-2025-0010-02-1SR")


class TestEnrich(unittest.TestCase):
    def test_areas_and_flags(self):
        h = enrich.heuristic(
            "Superficie del terreno: 450,50 m2. Área de construcción: 180 m2. Cuenta con agua potable y vía asfaltada. Ocupado por arrendatario.",
            "Casa",
        )
        self.assertEqual(h["land_m2"], 450.5)
        self.assertEqual(h["built_m2"], 180.0)
        self.assertIn("occupied", h["red_flags"])
        self.assertIn("basic_services", h["positives"])
        self.assertIn("paved_access", h["positives"])

    def test_negated_red_flags_do_not_fire(self):
        h = enrich.heuristic(
            "Inmueble desocupado, no se encuentra ocupado, libre de gravamen, sin hipoteca ni prohibición de enajenar.",
            "Casa",
        )
        self.assertEqual(h["red_flags"], [])

    def test_commercial_potential_word_boundary(self):
        h = enrich.heuristic("Localización del bien en localidad rural tranquila", "Terreno")
        self.assertNotIn("commercial_potential", h["positives"])
        h2 = enrich.heuristic("Propiedad con local comercial en planta baja", "Edificio")
        self.assertIn("commercial_potential", h2["positives"])

    def test_hectare_decimal_vs_m2_thousands(self):
        # 3-decimal cadastral hectares like "2.666 hectáreas" = 26,660 m2 (not 26.66M m2)
        h = enrich.heuristic("Predio rural con una superficie de 2.666 hectáreas y riego", "Terreno")
        self.assertAlmostEqual(h["land_m2"], 26660.0)
        h4 = enrich.heuristic("Finca de 14.8730 hectáreas sin construcciones", "Finca")
        self.assertAlmostEqual(h4["land_m2"], 148730.0)
        h_comma = enrich.heuristic("Predio rural con una superficie de 50,85 hectáreas", "Finca")
        self.assertAlmostEqual(h_comma["land_m2"], 508500.0)
        # m2 keeps dot-thousands grouping
        h_m2 = enrich.heuristic("Terreno con una superficie de 1.500 m2", "Terreno")
        self.assertAlmostEqual(h_m2["land_m2"], 1500.0)


class TestBidAndScore(unittest.TestCase):
    def test_thin_suggested_never_exceeds_max_bid(self):
        # max_bid = (13000.65 * 0.80) / 1.04 = 10000.50; legal_min = 10000.20 < max_bid < ceil(legal_min)
        lot = {
            "base_value": 10000.20, "appraisal": 13000.65, "round": "Primer Señalamiento",
            "score": 50, "type": "Casa", "province": "PICHINCHA", "canton": "QUITO", "features": {},
        }
        r = bid.calc(lot, bid.load_config("/nonexistent"))
        self.assertEqual(r["verdict"], "BID (thin)")
        self.assertIsNotNone(r["suggested_bid"])
        self.assertGreaterEqual(r["suggested_bid"], lot["base_value"])
        self.assertLessEqual(r["suggested_bid"], r["max_bid"])

    def test_pass_verdict(self):
        lot = {
            "base_value": 50000, "appraisal": 50000, "round": "Primer Señalamiento",
            "score": 40, "type": "Casa", "province": "PICHINCHA", "canton": "QUITO", "features": {},
        }
        r = bid.calc(lot, bid.load_config("/nonexistent"))
        self.assertEqual(r["verdict"], "PASS")
        self.assertIsNone(r["suggested_bid"])


class TestGeo(unittest.TestCase):
    def test_utm_quito(self):
        lat, lon = geo.utm_to_latlon(781755, 9980015, 17, True)
        self.assertAlmostEqual(lat, -0.1807, delta=0.01)
        self.assertAlmostEqual(lon, -78.4678, delta=0.01)

    def test_galapagos_in_ecuador(self):
        self.assertTrue(geo.in_ecuador(-0.7436, -90.3138))

    def test_unsigned_lat_disambiguated_near_centre(self):
        # Unsigned 0.1807 near Quito (-0.22, -78.51) must pick south (-0.1807), not north (+0.1807)
        c = geo.coords_in_text("Coordenadas GPS: 0.1807, 78.4678", near=(-0.22, -78.51))
        self.assertIsNotNone(c)
        self.assertLess(c[0], 0)
        # Near Esmeraldas (+0.96, -79.65) keeps north
        c_north = geo.coords_in_text("Coordenadas GPS: 0.9600, 79.6500", near=(0.96, -79.65))
        self.assertIsNotNone(c_north)
        self.assertGreater(c_north[0], 0)

    def test_canton_alias(self):
        self.assertEqual(geo.norm_canton("CHORDELEC"), "chordeleg")
        self.assertEqual(geo.norm_canton("QUITO"), "QUITO")


class TestReportAndSchema(unittest.TestCase):
    def test_html_report_escapes_script_and_html(self):
        lot = {
            "id": "judicial:XSS", "source": "judicial", "institution": "FJ", "code": "XSS",
            "auction_date": "2026-12-20", "province": "PICHINCHA", "canton": "QUITO",
            "type": "Casa", "round": "Primer Señalamiento", "appraisal": 50000, "base_value": 50000,
            "base_pct": 100, "score": 50, "verdict": "PASS", "suggested_bid": None, "max_bid": 38000,
            "deposit_10pct": None, "market_value_est": 50000, "description": "</script><img src=x onerror=alert(1)>",
            "why": "<b>bad</b>", "flags": "<svg/onload=alert(1)>", "features": {},
        }
        with tempfile.NamedTemporaryFile("w+", suffix=".html", delete=False) as tf:
            p = tf.name
        try:
            report.write_html([lot], p, "Test <script>")
            with open(p, encoding="utf-8") as fh:
                out = fh.read()
            self.assertNotIn("</script><img", out)
            self.assertIn("\\u003c/script>", out)
            self.assertIn("const esc=", out)
        finally:
            os.remove(p)

    def test_db_normalizes_province_and_d1_export_matches_api_schema(self):
        con = db.connect(":memory:")
        db.upsert_lots(con, [
            {
                "source": "judicial", "code": "EC-RJ-1", "institution": "Función Judicial",
                "type": "Casa", "province": "SANTO DOMINGO TSACHILAS", "canton": "SANTO DOMINGO",
                "auction_date": "2027-01-15", "appraisal": 50000, "base_value": 35000, "base_pct": 70,
                "round": "Tercer Señalamiento",
            },
            {
                "source": "judicial", "code": "EC-RJ-VEH1", "institution": "Función Judicial",
                "type": "Camioneta", "province": "PICHINCHA", "canton": "QUITO",
                "auction_date": "2027-01-20", "appraisal": 30000, "base_value": 20000, "base_pct": 66.7,
                "round": "Segundo Señalamiento",
                "description": "Marca: Toyota Modelo: Hilux Año: 2020 Recorrido: 95.000 km",
            },
            {
                "source": "judicial", "code": "EC-RJ-BOD1", "institution": "Función Judicial",
                "type": "Edificio", "province": "PICHINCHA", "canton": "QUITO",
                "auction_date": "2027-01-22", "appraisal": 12000, "base_value": 9000, "base_pct": 75,
                "round": "Segundo Señalamiento",
                "description": "Bodega Nro. 12 en el subsuelo del edificio",
            },
        ])
        prov = con.execute("SELECT province FROM lots WHERE id='judicial:EC-RJ-1'").fetchone()[0]
        self.assertEqual(prov, "SANTO DOMINGO DE LOS TSÁCHILAS")

        lots = score.score_all(db.all_lots(con))
        bid.apply(lots, bid.load_config("/nonexistent"))
        for l in lots:
            l["border_zone"] = border.border_zone(l)
        db.save_analysis(con, lots)
        con.executescript(geo.SCHEMA)
        con.execute("INSERT INTO geo VALUES ('judicial:EC-RJ-1', -0.25, -79.17, 'canton', 'santo domingo', 2)")
        con.commit()

        with tempfile.NamedTemporaryFile("w+", suffix=".sql", delete=False) as tf:
            d1_path = tf.name
        try:
            export_d1(
                con,
                {"judicial:EC-RJ-1", "judicial:EC-RJ-VEH1", "judicial:EC-RJ-BOD1"},
                d1_path,
                market=history.stats(con),
                previous_updated_at="2026-12-05T19:00:00+00:00",
            )
            with open(d1_path, encoding="utf-8") as fh:
                d1_sql = fh.read()
            api_con = sqlite3.connect(":memory:")
            with open(os.path.join(REPO, "api", "schema.sql"), encoding="utf-8") as fh:
                api_con.executescript(fh.read())
            api_con.executescript(d1_sql)
            self.assertEqual(api_con.execute("SELECT COUNT(*) FROM lots").fetchone()[0], 3)
            self.assertEqual(api_con.execute("SELECT COUNT(*) FROM analysis").fetchone()[0], 3)
            self.assertEqual(api_con.execute("SELECT COUNT(*) FROM geo").fetchone()[0], 1)
            veh = api_con.execute("SELECT year, km, make, model FROM analysis WHERE id='judicial:EC-RJ-VEH1'").fetchone()
            self.assertEqual(veh, (2020, 95000, "Toyota", "HILUX"))
            bod_type = api_con.execute("SELECT type FROM lots WHERE id='judicial:EC-RJ-BOD1'").fetchone()[0]
            self.assertEqual(bod_type, "Bodega")
            sync_meta = json.loads(api_con.execute("SELECT value FROM meta WHERE key='last_sync'").fetchone()[0])
            self.assertEqual(sync_meta["previous_updated_at"], "2026-12-05T19:00:00+00:00")
            self.assertIsNotNone(api_con.execute("SELECT value FROM meta WHERE key='history'").fetchone())

            # Existing D1 databases created before vehicle columns must upgrade cleanly on d1.sql import
            legacy = sqlite3.connect(":memory:")
            with open(os.path.join(REPO, "api", "schema.sql"), encoding="utf-8") as fh:
                legacy.executescript(fh.read())
            legacy.execute("DROP TABLE analysis")
            legacy.execute("CREATE TABLE analysis (id TEXT PRIMARY KEY, score REAL)")
            legacy.executescript(d1_sql)
            self.assertEqual(
                legacy.execute("SELECT year, make FROM analysis WHERE id='judicial:EC-RJ-VEH1'").fetchone(),
                (2020, "Toyota"),
            )
        finally:
            os.remove(d1_path)

    def test_scrape_helpers(self):
        self.assertEqual(scrape._date("dic. 15 2026"), "2026-12-15")
        self.assertEqual(scrape._date("sept. 5 2026"), "2026-09-05")
        self.assertEqual(scrape._date("Dec 7, 2026"), "2026-12-07")
        self.assertEqual(scrape._date("Jan 15 2027"), "2027-01-15")
        self.assertEqual(scrape._date("Apr. 3, 2027"), "2027-04-03")
        self.assertEqual(scrape._date("Aug 20 2027"), "2027-08-20")
        self.assertEqual(scrape._date("07 dic. 2026"), "2026-12-07")
        self.assertEqual(scrape._date("7 de diciembre de 2026"), "2026-12-07")
        self.assertEqual(scrape._date("07/12/2026"), "2026-12-07")
        # Invalid dates must return None rather than crashing or emitting invalid ISO strings
        self.assertIsNone(scrape._date("Feb 30, 2026"))
        self.assertIsNone(scrape._date("12/25/2026"))
        self.assertIsNone(scrape._date("99/99/2026"))
        bp = scrape.split_boilerplate("Casa. ¿ Está Interesado ? Este remate SI acepta pago a plazo. tasa por servicios en cada remate es de 15.00 USD")
        self.assertEqual(bp["description"], "Casa.")
        self.assertEqual(bp["instalments_ok"], 1)
        self.assertEqual(bp["service_fee"], 15.0)
        self.assertEqual(vehicles.details("Marca: Toyota Modelo: Hilux Año: 2019 85.000 km")["year"], 2019)


class TestCircuitBreakerAndResilience(unittest.TestCase):
    def test_upsert_preserves_existing_fields_on_null_parse_glitch(self):
        con = db.connect(":memory:")
        db.upsert_lots(con, [{
            "source": "judicial", "code": "EC-RJ-99", "institution": "Función Judicial",
            "type": "Casa", "province": "PICHINCHA", "canton": "QUITO",
            "auction_date": "2026-12-15", "appraisal": 60000, "base_value": 45000,
        }])
        # Simulate a locale/parser glitch returning None or empty string
        db.upsert_lots(con, [{
            "source": "judicial", "code": "EC-RJ-99", "institution": "Función Judicial",
            "type": "Casa", "province": "PICHINCHA", "canton": "QUITO",
            "auction_date": "", "appraisal": 60000, "base_value": None,
        }])
        row = con.execute("SELECT auction_date, base_value FROM lots WHERE id='judicial:EC-RJ-99'").fetchone()
        self.assertEqual(row["auction_date"], "2026-12-15")
        self.assertEqual(row["base_value"], 45000)

    def test_circuit_breaker_trips_on_sharp_drop_and_formats_alert(self):
        baseline = {"judicial": 1450, "biess": 42, "cfn": 87}
        candidate = (
            [{"source": "judicial"}] * 162
            + [{"source": "biess"}] * 42
            + [{"source": "cfn"}] * 87
        )
        reasons = health.check_export(candidate, baseline)
        self.assertEqual(len(reasons), 1)
        self.assertIn("judicial", reasons[0])
        alert = health.format_alert(reasons, candidate, baseline)
        self.assertIn("circuit breaker tripped", alert)
        self.assertIn("1450", alert)
        self.assertIn("162", alert)
        self.assertIn("--force-export", alert)

    def test_circuit_breaker_tolerates_normal_churn_and_small_sources(self):
        baseline = {"judicial": 100, "biess": 3}
        # 25% drop on judicial is fine; biess below min_baseline=5 is ignored
        candidate = [{"source": "judicial"}] * 75
        self.assertEqual(health.check_export(candidate, baseline), [])
        # Dropping judicial to 0 must trip
        self.assertTrue(health.check_export([], baseline))

    def test_baseline_counts_combines_previous_json_and_recent_ok_runs(self):
        con = db.connect(":memory:")
        # Legacy pre-doc_deadline-filter ok row (detail=None) is ignored once we filter open lots
        db.record_run(con, "cfn", fetched=None, upcoming=80, status="ok", detail=None)
        db.record_run(con, "judicial", fetched=None, upcoming=1380, status="ok", detail="open")
        db.record_run(con, "judicial", fetched=None, upcoming=1400, status="ok", detail="open")
        db.record_run(con, "judicial", fetched=100, upcoming=50, status="tripped")
        with tempfile.TemporaryDirectory() as tmp:
            with open(os.path.join(tmp, "lots.json"), "w", encoding="utf-8") as fh:
                json.dump(
                    [{"source": "judicial", "auction_date": "2027-01-15"}] * 200
                    + [{"source": "cfn", "auction_date": "2027-01-15", "doc_deadline": "2027-01-10"}] * 18
                    + [{"source": "cfn", "auction_date": "2027-01-15", "doc_deadline": "2026-12-10"}] * 44,
                    fh,
                )
            base = health.baseline_counts(con, tmp, today="2027-01-01")
        # Takes max(200, median(1380, 1400)=1390) for judicial, and only the 18 open CFN lots
        self.assertEqual(base["judicial"], 1390)
        self.assertEqual(base["cfn"], 18)

    def test_freshness_catches_stale_source_and_partial_fetches(self):
        con = db.connect(":memory:")
        db.record_run(con, "judicial", fetched=1450, upcoming=None, status="fetched")
        db.record_run(con, "judicial", fetched=1400, upcoming=None, status="fetched")
        db.record_run(con, "biess", fetched=75, upcoming=None, status="fetched")
        # Simulate first failure on judicial
        db.record_run(con, "judicial", fetched=0, upcoming=None, status="error", detail="Timeout")
        base_f = health.baseline_fetched(con)
        self.assertEqual(base_f["judicial"], 1425)
        self.assertEqual(health.consecutive_fetch_failures(con, "judicial"), 1)
        self.assertEqual(health.consecutive_fetch_failures(con, "biess"), 0)

        w1, c1 = health.check_freshness(
            {"judicial": (0, "error"), "biess": (75, "fetched")},
            base_f,
            {"judicial": 1, "biess": 0},
        )
        self.assertEqual(len(w1), 1)
        self.assertEqual(c1, [])

        # Second consecutive failure escalates to critical
        db.record_run(con, "judicial", fetched=0, upcoming=None, status="error", detail="Detached DOM")
        streak = health.consecutive_fetch_failures(con, "judicial")
        self.assertEqual(streak, 2)
        w2, c2 = health.check_freshness(
            {"judicial": (0, "error"), "biess": (30, "fetched")},
            base_f,
            {"judicial": streak, "biess": 0},
        )
        self.assertEqual(len(w2), 2)  # judicial failed + biess partial fetch (-60%)
        self.assertEqual(len(c2), 1)  # only judicial is >= 2 consecutive failures
        md = health.format_freshness_alert(w2, c2, {"judicial": (0, "error"), "biess": (30, "fetched")}, base_f)
        self.assertIn("stale source", md)
        self.assertIn("1425", md)

        # A healthy fetch resets consecutive failure streak to 0
        db.record_run(con, "judicial", fetched=1350, upcoming=None, status="fetched")
        self.assertEqual(health.consecutive_fetch_failures(con, "judicial"), 0)
        self.assertEqual(health.check_freshness({"judicial": (1350, "fetched")}, base_f, {"judicial": 0}), ([], []))

    def test_today_ec_returns_date(self):
        self.assertRegex(db.today_ec().isoformat(), r"^\d{4}-\d{2}-\d{2}$")


if __name__ == "__main__":
    unittest.main()
