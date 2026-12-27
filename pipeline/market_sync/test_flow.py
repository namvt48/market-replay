"""Kiểm tra bản xuất M1 với SQLite tạm, không dùng kho dữ liệu cá nhân."""

import json
import sqlite3
import unittest
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from .flow import partitions


_START = int(datetime(2026, 12, 1, tzinfo=UTC).timestamp())


class FlowTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "flow #1?.sqlite3"
        self.db = sqlite3.connect(self.path)
        self.addCleanup(self.db.close)
        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE pages(id INTEGER PRIMARY KEY, instrument, interval, session, lo, hi,
                               UNIQUE(instrument, interval, session, lo));
            CREATE TABLE responses(page_id, kind, price_scale, PRIMARY KEY(page_id, kind)) WITHOUT ROWID;
            CREATE TABLE footprint_cells(page_id, ts, price_raw, bid, ask,
                                         PRIMARY KEY(page_id, ts, price_raw)) WITHOUT ROWID;
            CREATE TABLE cvd_bars(page_id, ts, delta, PRIMARY KEY(page_id, ts)) WITHOUT ROWID;
        """)

    def page(self, lo, hi, wire="NQ1", scale=2, *, interval="5S", session="eth"):
        page_id = self.db.execute(
            "INSERT INTO pages(instrument,interval,session,lo,hi) VALUES (?,?,?,?,?)",
            (f"CME_MINI:{wire}", interval, session, _START + lo, _START + hi),
        ).lastrowid
        for kind in ("footprint", "cvd"):
            self.db.execute("INSERT INTO responses VALUES (?,?,?)", (page_id, kind, scale))
        return page_id

    def bucket(self, page, offset, cells, delta):
        ts = _START + offset
        self.db.executemany("INSERT INTO footprint_cells VALUES (?,?,?,?,?)",
                            ((page, ts, *cell) for cell in cells))
        if delta is not None:
            self.db.execute("INSERT INTO cvd_bars VALUES (?,?,?)", (page, ts, delta))

    def export(self, *symbols, first="2026-12", last="2026-12"):
        self.db.commit()
        return list(partitions(self.path, set(symbols), first, last))

    def test_sparse_minute_across_pages_month_filter_and_utc_day_split(self):
        right = self.page(35, 86460)
        left = self.page(-60, 35)
        self.bucket(left, -5, [(10025, 2, 3)], 1)
        self.bucket(left, 5, [(10025, 3, 0), (10000, 1, 0)], -4)
        self.bucket(right, 35, [(10000, 2, 7), (10050, 0, 0)], 5)
        self.bucket(right, 120, [(10025, 2, 2)], 0)
        self.bucket(right, 86400, [(10050, 0, 3)], 3)
        for other in (self.page(0, 60, session="rth"), self.page(0, 60, interval="1S"), self.page(0, 60, "MNQ")):
            self.bucket(other, 0, [(10025, 1, 5)], 4)
        self.assertEqual(self.export("NQ"), [
            ("flow/NQ/2026-12/01.json", f"[[{_START},[[400,3,7],[401,3,0]]],[{_START + 120},[[401,2,2]]]]".encode()),
            ("flow/NQ/2026-12/02.json", f"[[{_START + 86400},[[402,0,3]]]]".encode()),
        ])
        self.assertEqual(self.export("NQ", first="2026-11", last="2026-11"), [
            ("flow/NQ/2026-11/30.json", f"[[{_START - 60},[[401,2,3]]]]".encode()),
        ])

    def test_omit_partial_edges_and_internal_gap_without_zero_fill(self):
        left, right = self.page(5, 140), self.page(145, 295)
        for offset in (5, 60, 120, 145, 180, 290):
            self.bucket(left if offset < 140 else right, offset, [(10000, 0, 1)], 1)
        self.assertEqual(json.loads(self.export("NQ")[0][1]),
                         [[_START + offset, [[400, 0, 1]]] for offset in (60, 180)])

    def test_tick_units_and_symbol_selection(self):
        for wire, scale, raw in [("YM1", 0, 400), ("CL1", 2, 400), ("GC", 1, 400), ("ES1", 2, 10000)]:
            self.bucket(self.page(0, 60, wire, scale), 0, [(raw, 3, 1)], -2)
        self.assertEqual(self.export("YM", "ES", "GC", "CL"), [
            (f"flow/{symbol}/2026-12/01.json", f"[[{_START},[[400,3,1]]]]".encode())
            for symbol in ("CL", "ES", "GC", "YM")
        ])

    def test_reject_offsetting_cvd_mismatches_within_minute(self):
        page = self.page(0, 60)
        self.bucket(page, 0, [(10025, 0, 1)], -1)
        self.bucket(page, 5, [(10025, 1, 0)], 1)
        with self.assertRaisesRegex(ValueError, "CVD"):
            self.export("NQ")

    def test_reject_unpaired_even_at_zero_delta(self):
        self.bucket(self.page(0, 60, "ES1"), 0, [], 0)
        self.bucket(self.page(0, 60), 0, [(10000, 1, 1)], None)
        for symbol in ("ES", "NQ"):
            with self.subTest(symbol=symbol), self.assertRaisesRegex(ValueError, "CVD"):
                self.export(symbol)

    def test_reject_overlap_scale_and_negative_volume(self):
        self.page(0, 60)
        self.page(55, 120)
        self.bucket(self.page(0, 60, "ES1", 0), 0, [(10000, 0, 1)], 1)
        self.bucket(self.page(0, 60, "CL1"), 0, [(100, -1, 1)], 2)
        for symbol in ("NQ", "ES", "CL"):
            with self.subTest(symbol=symbol), self.assertRaises(ValueError):
                self.export(symbol)

    def test_reject_fractional_tick(self):
        self.bucket(self.page(0, 60), 0, [(10001, 2, 1)], -1)
        with self.assertRaisesRegex(ValueError, "tick"):
            self.export("NQ")

    def test_reject_missing_receipt_and_bucket_outside_page(self):
        page = self.db.execute(
            "INSERT INTO pages(instrument,interval,session,lo,hi) VALUES ('CME_MINI:NQ1','5S','eth',?,?)",
            (_START, _START + 60),
        ).lastrowid
        self.db.execute("INSERT INTO responses VALUES (?, 'footprint', 2)", (page,))
        self.bucket(page, 0, [(10000, 2, 2)], 0)
        self.bucket(self.page(0, 60, "ES1"), 60, [(10000, 1, 0)], -1)
        self.bucket(self.page(0, 60, "YM1", 0), 3, [(400, 1, 0)], -1)
        for symbol in ("NQ", "ES", "YM"):
            with self.subTest(symbol=symbol), self.assertRaises(ValueError):
                self.export(symbol)

    def test_skip_empty_days_and_support_negative_ticks(self):
        page = self.page(0, 86460, "CL1")
        self.bucket(page, 0, [(-20, 0, 0)], 0)
        self.bucket(page, 86400, [(-25, 1, 2)], 1)
        self.assertEqual(self.export("CL"), [
            ("flow/CL/2026-12/02.json", f"[[{_START + 86400},[[-25,1,2]]]]".encode()),
        ])

    def test_missing_file_is_not_created(self):
        absent = self.path.with_name("missing.sqlite3")
        with self.assertRaises(sqlite3.OperationalError):
            list(partitions(absent, {"NQ"}, "2026-11", "2026-12"))
        self.assertFalse(absent.exists())
