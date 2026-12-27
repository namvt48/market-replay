"""Ảnh chụp SQLite WAL tạm; không dùng kho cá nhân hay gọi provider."""

import json
import sqlite3
import unittest
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb

from .live_delta import overlay, parts


_T = int(datetime(2015, 9, 1, tzinfo=UTC).timestamp())
_WIRE = 'CME_MINI:NQ1'


class LiveDeltaTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for name in ('order-flow', 'flow', 'canonical', 'bars'):
            (self.root / name).mkdir()
        self.inventory = self.root / 'inventory.json'
        self.inventory.write_text(json.dumps({'output_root': str(self.root / 'candles')}))
        self.db = sqlite3.connect(self.root / 'order-flow/orderflow.sqlite3')
        self.addCleanup(self.db.close)
        self.db.executescript('''
            PRAGMA journal_mode=WAL;
            CREATE TABLE pages(id INTEGER PRIMARY KEY, instrument, interval, session, lo, hi);
            CREATE TABLE responses(page_id, kind, version, price_scale, anchor, body BLOB,
                                   PRIMARY KEY(page_id,kind)) WITHOUT ROWID;
        ''')
        self.page(1, 180, 240, [])
        (self.root / 'flow.json').write_text(json.dumps({
            'counts': {'pages': 1, 'responses': 2}, 'symbols': {'NQ': {'pages': 1}},
            'source': {'private-path': [1, 2, 3]},
        }))
        with duckdb.connect() as con:
            con.execute("""
                COPY (SELECT 1 AS page_id, 'CME_MINI:NQ1' AS instrument, 'NQ' AS symbol,
                             $1 AS lo, $2 AS hi) TO $3 (FORMAT PARQUET)
            """, [_T + 180, _T + 240, str(self.root / 'flow/pages.parquet')])
            con.execute("""
                COPY (SELECT 'NQ' AS symbol, $1 + offset_s AS ts, IF(offset_s=-60,401,400) AS o,
                             401 AS h, 400 AS l, 401 AS c, 7 AS v, 'NQU15' AS contract, delta
                      FROM (VALUES (-60, NULL), (0, NULL), (60, 0), (120, NULL)) t(offset_s,delta))
                TO $2 (FORMAT PARQUET)
            """, [_T, str(self.root / 'canonical/NQ.parquet')])
            con.execute("""
                COPY (SELECT 'NQ' AS symbol, 5 AS seconds, $1 + offset_s + dt AS ts,
                             price AS o, price AS h, price AS l, price AS c, qty AS v
                      FROM (VALUES (-60),(0),(60),(120)) t(offset_s), (VALUES (0,400,3),(35,401,4)) b(dt,price,qty))
                TO $2 (FORMAT PARQUET)
            """, [_T, str(self.root / 'bars/NQ.5s.parquet')])

    def page(self, page, lo, hi, cells, *, contract='NQU2015'):
        self.db.execute("INSERT INTO pages VALUES (?,?,'5S','eth',?,?)", (page, _WIRE, _T + lo, _T + hi))
        common = dict(schemaVersion='2.0', priceScale=2, tickSize=25, status='ready',
                      instrument=_WIRE, interval='5S', cursorMs=(_T + 240) * 1000)
        prev = 0
        rows = []
        for offset, price, bid, ask in cells:
            rows.append([_T + offset - prev, 1, price * 25, bid, ask, 1])
            prev = _T + offset
        fp = dict(common, session='eth', bars=rows, segments=[dict(
            contract=contract, fromSeconds=_T + lo, toSeconds=_T + hi - 1)])
        cvd = dict(common, anchor=0, bars={'t': [r[0] for r in rows], 'd': [r[4] - r[3] for r in rows]})
        bodies = (json.dumps(fp, indent=1).encode() + b'\n', json.dumps(cvd).encode())
        self.db.executemany('INSERT INTO responses VALUES (?,?,2,2,?,?)', [
            (page, 'footprint', None, bodies[0]), (page, 'cvd', 0, bodies[1]),
        ])
        self.db.commit()
        return bodies

    def test_snapshot_releases_wal_reader_and_preserves_body_bytes(self):
        fp, cvd = self.page(2, 60, 120, [(60, 400, 0, 1)])
        self.page(3, 120, 180, [])
        stream = parts(self.root, self.inventory)
        key, blob = next(stream)
        self.assertEqual(key, 'fxdelta/NQ/000000000002.bin')
        header, data = blob.split(b'\n', 1)
        info = json.loads(header)
        self.assertEqual(info['cursor_ms'], (_T + 240) * 1000)
        self.assertEqual(info['responses'][0]['bytes'], len(fp))
        self.assertEqual(data[:len(fp)], fp)
        self.assertEqual(data[len(fp):], cvd)
        self.page(4, 0, 60, [(0, 400, 1, 2), (35, 401, 4, 0)])
        busy, frames, checkpointed = self.db.execute('PRAGMA wal_checkpoint(PASSIVE)').fetchone()
        self.assertEqual((busy, checkpointed), (0, frames))
        tail = dict(stream)
        self.assertEqual(set(tail), {'fxdelta/NQ/000000000003.bin', 'fxdelta/manifest.json'})
        manifest = json.loads(tail['fxdelta/manifest.json'])
        self.assertEqual((manifest['high_water'], manifest['pages'], manifest['responses']), (3, 2, 4))
        self.assertNotIn(b'private-path', tail['fxdelta/manifest.json'])
        self.assertEqual(list(overlay(self.root, self.inventory, high_water=3)), [])
        self.assertEqual(dict(parts(self.root, self.inventory))[key], blob)

    def test_overlay_only_verified_gaps_across_pages_and_off_grid_seconds(self):
        self.page(2, 30, 180, [(35, 401, 4, 0), (60, 400, 1, 2), (95, 401, 4, 0),
                               (120, 400, 0, 2), (155, 401, 5, 0)])
        self.page(3, 0, 30, [(0, 400, 0, 1), (2, 400, 1, 1)])
        data = dict(overlay(self.root, self.inventory))
        self.assertEqual(list(data), ['flow/NQ/2015-09/01.json'])
        self.assertEqual(json.loads(next(iter(data.values()))), [[_T, [[400, 1, 2], [401, 4, 0]]]])
        stats = json.loads(dict(parts(self.root, self.inventory))['fxdelta/manifest.json'])
        self.assertEqual((stats['missing_signed_minutes'], stats['overlay_minutes']), (2, 1))

    def test_reject_partial_minute_wrong_contract_and_wrong_open(self):
        self.page(2, 0, 20, [(0, 400, 1, 2)])
        self.page(3, 25, 60, [(35, 401, 4, 0)])
        self.page(4, 120, 180, [(120, 400, 1, 2), (155, 401, 4, 0)], contract='NQZ2015')
        self.page(5, -60, 0, [(-60, 400, 1, 2), (-25, 401, 4, 0)])
        self.assertEqual(list(overlay(self.root, self.inventory)), [])

    def test_wrong_snapshot_missing_page_and_unpaired_response_fail_closed(self):
        self.page(3, 0, 60, [])
        with self.assertRaises(ValueError):
            list(parts(self.root, self.inventory))
        self.page(2, 60, 120, [])
        self.db.execute('UPDATE pages SET hi=hi+5 WHERE id=1')
        self.db.commit()
        with self.assertRaises(ValueError):
            list(parts(self.root, self.inventory))
        self.db.execute('UPDATE pages SET hi=hi-5 WHERE id=1')
        self.db.execute("UPDATE responses SET kind='other' WHERE page_id=3 AND kind='cvd'")
        self.db.commit()
        with self.assertRaises(ValueError):
            list(parts(self.root, self.inventory))

    def test_refuse_private_field_mismatched_cursor_or_delta(self):
        _, cvd = self.page(2, 0, 60, [(0, 400, 1, 2)])
        for field in ({'notices': ['private']}, {'cursorMs': (_T + 241) * 1000},
                      {'bars': {'t': [_T], 'd': [0]}}, {'account': 'private'}):
            with self.subTest(field=field):
                body = json.dumps(json.loads(cvd) | field).encode()
                self.db.execute("UPDATE responses SET body=? WHERE page_id=2 AND kind='cvd'", (body,))
                self.db.commit()
                with self.assertRaises(ValueError):
                    next(parts(self.root, self.inventory))
