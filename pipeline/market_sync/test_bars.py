"""Kiểm tra các cột RBR1, lịch phiên và nguồn delta bằng dữ liệu tạm."""
import hashlib
import json
import sqlite3
import struct
import unittest
from contextlib import closing
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from .bars import partitions, restore


def ts(stamp: str) -> int:
    return int(datetime.fromisoformat(stamp + "+00:00").timestamp())


def binary(rows: list[tuple], denominator: int = 4) -> bytes:
    header = struct.pack("<4sHHIiiI", b"RBR1", 1, 1, len(rows), 1, denominator, 0)
    return header + b"".join(struct.pack(f"<{len(rows)}{code}", *col)
                             for col, code in zip(zip(*rows), "IiiiiI", strict=True))


class BarTest(unittest.TestCase):
    def setUp(self) -> None:
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.data = self.root / "data"
        self.target = self.root / "new"
        (self.target / "flow").mkdir(parents=True)
        self.folder = self.data / "bin"
        self.folder.mkdir(parents=True)
        self.meta = self.data / "meta/symbols.json"
        self.meta.parent.mkdir()
        self.meta.write_text(json.dumps([
            {"symbol": name, "kind": kind, "sessionTz": zone, "tickSize": 0.25,
             "ranges": {"1m": {"from": 0, "to": 1}}}
            for name, kind, zone in [("NQ", "future", "America/New_York"),
                                     ("ES", "future", "America/New_York"),
                                     ("brentcmdusd", "stock", "UTC"), ("SPY", "stock", "America/New_York")]
        ]))
        self.end = ts("2024-01-31T23:59:55")
        self.last = (self.end, -2, 4, -3, 1, 7)
        self.base = self.folder / "NQ.5s.bin"
        self.m1 = self.folder / "NQ.1m.bin"
        self.base.write_bytes(binary([self.last]))
        self.m1.write_bytes(binary([(self.end - 55, *self.last[1:])]))

    def save(self, blocks: dict[str, bytes]) -> dict[str, Path]:
        paths = {}
        for i, (key, block) in enumerate(blocks.items()):
            path = self.root / f"part{i}"
            path.write_bytes(block)
            paths[key] = path
        return paths

    def test_split_utc_join_session_and_recompute_ranges(self) -> None:
        rows = [self.last, (self.end + 5, 1, 5, 1, 3, 0), (self.end + 15, 3, 3, -1, 2, 2**32 - 1)]
        self.base.write_bytes(binary(rows))
        blocks = dict(partitions(self.data, {"NQ"}, "2024-01", "2024-02", None))
        self.assertEqual(blocks, {"bars/NQ/2024-01/5s.rbr": binary(rows[:1]),
                                  "bars/NQ/2024-02/5s.rbr": binary(rows[1:]),
                                  "bars/NQ/2024-01/1m.rbr": self.m1.read_bytes()})
        restore(self.target, self.save(dict(reversed(blocks.items()))), self.meta)
        self.assertEqual((self.target / "bin/NQ.5s.bin").read_bytes(), self.base.read_bytes())
        self.assertEqual(json.loads((self.target / "bin/NQ.5s.idx").read_text()),
                         {"2024-02-01": {"offset": 0, "count": 3}})
        [meta] = json.loads((self.target / "meta/symbols.json").read_text())
        self.assertEqual(meta["symbol"], "NQ")
        self.assertEqual(meta["ranges"], {"5s": {"from": self.end, "to": self.end + 15},
                                           "1m": {"from": self.end - 55, "to": self.end - 55}})

    def test_dst_session_boundary_and_stock_midnight(self) -> None:
        days = ["2024-03-08T22:59", "2024-03-08T23:00", "2024-03-10T21:59", "2024-03-10T22:00",
                "2024-03-11T00:00", "2024-03-11T04:00"]
        rows = [(ts(stamp), *self.last[1:]) for stamp in days]
        for name in ("NQ", "brentcmdusd", "SPY"):
            (self.folder / f"{name}.1m.bin").write_bytes(binary(rows))
        blocks = dict(partitions(self.data, {"NQ", "brentcmdusd", "SPY"}, "2024-03", "2024-03", None))
        restore(self.target, self.save(blocks), self.meta)
        for name, expected in [("NQ", [1, 1, 1, 3]), ("brentcmdusd", [2, 2, 2]), ("SPY", [2, 3, 1])]:
            idx = json.loads((self.target / f"bin/{name}.1m.idx").read_text())
            self.assertEqual([v["count"] for v in idx.values()], expected)
            self.assertEqual(idx["2024-03-11"]["offset"], len(rows) - expected[-1])
        self.assertFalse((self.target / "bin/NQ.5s.bin").exists())

    def test_refuse_corruption_on_either_side(self) -> None:
        good = self.base.read_bytes()
        for broken in [b"", good[:-1], b"XXXX" + good[4:], good[:6] + b"xx" + good[8:],
                       binary([self.last], 2), binary([self.last, self.last]),
                       binary([self.last, (self.end - 5, *self.last[1:])]),
                       binary([(self.end - 1, *self.last[1:])])]:
            with self.subTest(data=broken), self.assertRaises(ValueError):
                self.base.write_bytes(broken)
                list(partitions(self.data, {"NQ"}, "2024-01", "2024-01", None))
            with self.subTest(data=broken), self.assertRaises(ValueError):
                restore(self.root / "broken" / str(hash(broken)), self.save({"bars/NQ/2024-01/5s.rbr": broken}), self.meta)

    def test_month_and_key_validation(self) -> None:
        for key in ["bars/NQ/2024-02/5s.rbr", "bars/NQ/2024-13/5s.rbr", "bars/../2024-01/5s.rbr",
                    "bars/ES/2024-01/../5s.rbr", "bars/XX/2024-01/5s.rbr"]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                restore(self.root / "bad" / str(hash(key)), self.save({key: self.base.read_bytes()}), self.meta)
        with self.assertRaises(ValueError):
            list(partitions(self.data, {"NQ"}, "2024-02", "2024-01", None))

    def inventory(self, rows: list[tuple], *, scan: bool = True) -> Path:
        root = str(self.folder.resolve())
        stamp = self.end * 1000
        tail = [[stamp, *self.last[1:]]]
        entry = dict(symbol="CME_MINI:NQ1", tf="5S", volume_scale=1, count=1, first_ms=stamp, last_ms=stamp,
                     tick_numerator=1, tick_denominator=4, bin_file="NQ.5s.bin", tail_ticks=tail, archive=None)
        pin = [root, "NQ.5s.bin", "5S", 1, stamp, stamp, 1, 4, 1, tail, "rbr1-only"]
        identity = hashlib.sha256(json.dumps(pin).encode()).hexdigest()
        inv = self.root / "inventory.json"
        inv.write_text(json.dumps(dict(version=1, bin_root=root, output_root=str(self.root),
                                       archive_root=None, series=[entry])))
        with closing(sqlite3.connect(self.root / "candles.sqlite3")) as db, db:
            db.executescript("""CREATE TABLE streams(symbol, identity, api_ok);
                CREATE TABLE bars(symbol, ts, o, h, l, c, v);
                CREATE TABLE scanned(symbol, lo, hi);""")
            db.execute("INSERT INTO streams VALUES (?,?,1)", (entry["symbol"], identity))
            db.executemany("INSERT INTO bars VALUES (?,?,?,?,?,?,?)",
                           [(entry["symbol"], t * 1000, *values) for t, *values in rows])
            if scan:
                db.execute("INSERT INTO scanned VALUES (?,?,?)", (entry["symbol"], stamp + 5000, rows[-1][0] * 1000))
        return inv

    def test_inventory_rollup_across_months_with_sparse_ticks(self) -> None:
        start = self.end + 5
        rows = [(start, 3, 4, -4, 3, 70), (start + 20, 3, 8, 2, 2, 2), (start + 175, 2, 3, 1, 1, 10)]
        inv = self.inventory(rows)
        stock = self.folder / "brentcmdusd.1m.bin"
        stock.write_bytes(binary([(start, *self.last[1:])]))
        blocks = dict(partitions(self.data, {"NQ", "brentcmdusd"}, "2024-01", "2024-02", inv))
        self.assertEqual(blocks["bars/NQ/2024-02/5s.rbr"], binary(rows))
        self.assertEqual(blocks["bars/NQ/2024-02/1m.rbr"],
                         binary([(start, 3, 8, -4, 2, 72), (start + 120, 2, 3, 1, 1, 10)]))
        self.assertEqual(blocks["bars/brentcmdusd/2024-02/1m.rbr"], stock.read_bytes())
        self.assertEqual(self.base.read_bytes(), binary([self.last]))
        self.assertEqual(blocks["bars/NQ/2024-01/5s.rbr"], self.base.read_bytes())

    def test_join_base_and_delta_in_same_month(self) -> None:
        self.end = ts("2024-01-05T21:59:55")
        self.last = (self.end, *self.last[1:])
        self.base.write_bytes(binary([self.last]))
        self.m1.write_bytes(binary([(self.end - 55, *self.last[1:])]))
        first = ts("2024-01-07T23:00:00")
        addition = (first, 1, 4, 0, 3, 10)
        inv = self.inventory([addition], scan=False)
        blocks = dict(partitions(self.data, {"NQ"}, "2024-01", "2024-01", inv))
        self.assertEqual(blocks["bars/NQ/2024-01/5s.rbr"], binary([self.last, addition]))
        self.assertEqual(blocks["bars/NQ/2024-01/1m.rbr"], binary([(self.end - 55, *self.last[1:]), addition]))

    def test_bad_seams_and_bad_rows(self) -> None:
        inv = self.inventory([(self.end + 5, *self.last[1:])])
        for field, value in [("identity", "bad"), ("api_ok", 0), ("ts", self.end * 1000),
                             ("ts", self.end * 1000 + 6000), ("o", 5), ("v", -1), ("v", 2**32), ("l", 0.5)]:
            with self.subTest(field=field), closing(sqlite3.connect(self.root / "candles.sqlite3")) as db:
                table = "streams" if field in {"identity", "api_ok"} else "bars"
                (original,) = db.execute(f"SELECT {field} FROM {table}").fetchone()
                with db:
                    db.execute(f"UPDATE {table} SET {field} = ?", (value,))
                with self.assertRaises(ValueError):
                    list(partitions(self.data, {"NQ"}, "2024-02", "2024-02", inv))
                with db:
                    db.execute(f"UPDATE {table} SET {field} = ?", (original,))
        for path in (self.m1, self.base):
            valid = path.read_bytes()
            path.write_bytes(valid[:-1] + b"x")
            with self.assertRaises(ValueError):
                list(partitions(self.data, {"NQ"}, "2024-02", "2024-02", inv))
            path.write_bytes(valid)

    def test_unscanned_intraday_gap_is_not_coverage(self) -> None:
        inv = self.inventory([(self.end + 300, *self.last[1:])], scan=False)
        with self.assertRaises(ValueError):
            list(partitions(self.data, {"NQ"}, "2024-02", "2024-02", inv))
