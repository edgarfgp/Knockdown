"""Unit and integration tests for the Knockdown scraper (stdlib unittest, no Playwright/Pillow needed)."""
import os
import sqlite3
import tempfile
import unittest

from knockdown import bid, border, db, enrich, geo, history, report, score, scrape, vehicles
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
        db.upsert_lots(con, [{
            "source": "judicial", "code": "EC-RJ-1", "institution": "Función Judicial",
            "type": "Casa", "province": "SANTO DOMINGO TSACHILAS", "canton": "SANTO DOMINGO",
            "auction_date": "2027-01-15", "appraisal": 50000, "base_value": 35000, "base_pct": 70,
            "round": "Tercer Señalamiento",
        }])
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
            export_d1(con, {"judicial:EC-RJ-1"}, d1_path, market=history.stats(con))
            api_con = sqlite3.connect(":memory:")
            with open(os.path.join(REPO, "api", "schema.sql"), encoding="utf-8") as fh:
                api_con.executescript(fh.read())
            with open(d1_path, encoding="utf-8") as fh:
                api_con.executescript(fh.read())
            self.assertEqual(api_con.execute("SELECT COUNT(*) FROM lots").fetchone()[0], 1)
            self.assertEqual(api_con.execute("SELECT COUNT(*) FROM analysis").fetchone()[0], 1)
            self.assertEqual(api_con.execute("SELECT COUNT(*) FROM geo").fetchone()[0], 1)
            self.assertIsNotNone(api_con.execute("SELECT value FROM meta WHERE key='history'").fetchone())
        finally:
            os.remove(d1_path)

    def test_scrape_helpers(self):
        self.assertEqual(scrape._date("dic. 15 2026"), "2026-12-15")
        self.assertEqual(scrape._date("sept. 5 2026"), "2026-09-05")
        bp = scrape.split_boilerplate("Casa. ¿ Está Interesado ? Este remate SI acepta pago a plazo. tasa por servicios en cada remate es de 15.00 USD")
        self.assertEqual(bp["description"], "Casa.")
        self.assertEqual(bp["instalments_ok"], 1)
        self.assertEqual(bp["service_fee"], 15.0)
        self.assertEqual(vehicles.details("Marca: Toyota Modelo: Hilux Año: 2019 85.000 km")["year"], 2019)


if __name__ == "__main__":
    unittest.main()
