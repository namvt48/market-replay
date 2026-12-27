"""Exercise the Unified catalog through a small, real DuckDB snapshot."""
import hashlib
import json
import shutil
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb

from . import unified
from .test_bars import binary, ts


class UnifiedTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.data = self.root / 'data'
        self.db = str(self.root / 'market.duckdb')
        self.start = ts('2024-02-01T00:00')
        self.meta = self.data / 'meta/symbols.json'
        self.meta.parent.mkdir(parents=True)
        self.meta.write_text(json.dumps([
            dict(symbol=s, tickSize=tick, name=s,
                 ranges={tf: {'from': 0, 'to': 1} for tf in (('5s', '1m') if s == 'NQ' else ('1m',))})
            for s, tick in [('NQ', 0.25), ('VIX', 0.01), ('QQQ', 0.01), ('XAUUSD', 0.001), ('NQTV', 0.25)]
        ]))
        self.base = self.data / 'econ/economic_events.jsonl'
        self.base.parent.mkdir()
        self.base.write_bytes(b'{"id":"base","currency":"USD","ts":100}\n')
        with duckdb.connect(self.db) as db:
            db.execute('''CREATE TABLE fx_scales AS SELECT * FROM (VALUES
                ('NQ',0.25,1),('VIX',0.01,1),('QQQ',0.01,1),('XAUUSD',0.001,100000)
                ) s(symbol,tick_size,volume_scale)''')
            db.execute('''CREATE TABLE coverage AS SELECT * FROM (VALUES
                ('NQ',5,2,$t-5,$t,0),('NQ',60,3,$t-60,$t+60,2),('VIX',300,1,$t,$t,0),
                ('XAUUSD',60,1,$t,$t,0),('QQQ',60,1,$t,$t,0)
                ) c(symbol,seconds,n,first_ts,last_ts,signed_minutes)''', {'t': self.start})
            db.execute('''CREATE TABLE fx_bars AS SELECT * FROM (VALUES
                ('NQ',5,$t,42,42,42,42,7),('NQ',60,$t,42,42,42,42,7),
                ('VIX',300,$t,1300,1301,1299,1300,0),('XAUUSD',60,$t,1234,1234,1234,1234,1184)
                ) b(symbol,seconds,ts,o,h,l,c,v)''', {'t': self.start})
            db.execute('''CREATE TABLE futures_1m AS SELECT * FROM (VALUES
                ('NQ',$t+60,4,4,4,4,3,NULL),('NQ',$t,4,5,4,5,6,2),('NQ',$t-60,4,4,4,4,2,2)
                ) b(symbol,ts,o,h,l,c,v,delta)''', {'t': self.start})
            db.execute('''CREATE TABLE bars AS SELECT * FROM (VALUES
                ('NQ',5,$t,1.00,1.25,1.00,1.25,6),('NQ',5,$t-5,1.00,1.00,1.00,1.00,2),
                ('QQQ',60,$t,33.735,33.779,33.726,33.750,NULL)
                ) b(symbol,seconds,ts,o,h,l,c,v)''', {'t': self.start})
            db.execute('''CREATE TABLE cells AS SELECT * FROM (VALUES
                ('NQ',$t,5,0,4),('NQ',$t,4,2,0),('NQ',$t-60,4,0,2),('NQ',$t+60,4,0,1)
                ) f(symbol,ts,price_ticks,bid,ask)''', {'t': self.start})
            db.execute('''CREATE VIEW footprint_signed_1m AS SELECT cells.* FROM cells
                JOIN futures_1m USING(symbol,ts) WHERE delta IS NOT NULL''')
            db.execute('''CREATE TABLE econ_events AS SELECT * FROM (VALUES
                ('economic_events.jsonl',?,'base',100,'US','USD','Base','low','source','1','2','3'),
                ('market_calendar','a','overlap',100,'US','USD','Old','low','weekly','1','2','3'),
                ('market_calendar','a','other',110,'AU','AUD','Other','low','weekly','1','2','3'),
                ('market_calendar','a','new',120,'US','USD','New','high','weekly','1','2','3')
                ) e(origin,sha256,id,ts,country,currency,title,importance,source,actual,forecast,previous)''',
                       [hashlib.sha256(self.base.read_bytes()).hexdigest()])

    def export(self) -> dict[str, bytes]:
        return dict(unified.parts(self.root, self.data))

    def test_canonical_series_utc_boundaries_metadata_and_signed_ladders(self) -> None:
        blocks = self.export()
        t = self.start
        meta = {row['symbol']: row for row in json.loads(blocks['meta/symbols.json'])}
        self.assertEqual(set(meta), {'NQ', 'VIX', 'QQQ', 'XAUUSD'})
        self.assertTrue(all(row['marketSource'] == 'unified' for row in meta.values()))
        self.assertEqual(meta['NQ']['ranges'], {'1m': {'from': t - 60, 'to': t + 60}, '5s': {'from': t - 5, 'to': t}})
        self.assertEqual(blocks['bars/NQ/2024-01/5s.rbr'], binary([(t - 5, 4, 4, 4, 4, 2)]))
        self.assertEqual(blocks['bars/NQ/2024-02/5s.rbr'], binary([(t, 4, 5, 4, 5, 6)]))
        self.assertEqual(blocks['bars/NQ/2024-02/1m.rbr'], binary([(t, 4, 5, 4, 5, 6), (t + 60, 4, 4, 4, 4, 3)]))
        self.assertEqual(blocks['flow/NQ/2024-01/31.json'], f'[[{t - 60},[[4,0,2]]]]'.encode())
        self.assertEqual(blocks['flow/NQ/2024-02/01.json'], f'[[{t},[[4,2,0],[5,0,4]]]]'.encode())
        self.assertEqual(blocks['bars/VIX/2024-02/1m.rbr'], binary([(t, 1300, 1301, 1299, 1300, 0)], 100))
        self.assertEqual(blocks['bars/QQQ/2024-02/1m.rbr'], binary([(t, 3374, 3378, 3373, 3375, 0)], 100))
        self.assertEqual(blocks['bars/XAUUSD/2024-02/1m.rbr'], binary([(t, 1234, 1234, 1234, 1234, 1184)], 1000))
        self.assertEqual(blocks['econ/economic_events.jsonl'], self.base.read_bytes())
        weekly = json.loads(blocks['econ/usd-weekly.jsonl'])
        self.assertEqual((weekly['id'], weekly['forecast'], weekly['previous']), ('new', '2', '3'))
        self.assertNotIn('actual', weekly)

    def test_refuse_incomplete_or_duplicate_series_and_ladders(self) -> None:
        for sql in ["UPDATE coverage SET n=4 WHERE symbol='NQ' AND seconds=60",
                    'UPDATE futures_1m SET ts=ts+1 WHERE delta IS NULL',
                    'UPDATE futures_1m SET ts=(SELECT max(ts) FROM futures_1m) WHERE delta=2',
                    'UPDATE futures_1m SET h=l-1', 'UPDATE cells SET bid=-1',
                    'UPDATE futures_1m SET v=-1', "UPDATE coverage SET seconds=5 WHERE symbol='QQQ'",
                    'UPDATE cells SET price_ticks=4', 'UPDATE futures_1m SET delta=NULL',
                    "UPDATE fx_scales SET tick_size=0.5 WHERE symbol='NQ'"]:
            with self.subTest(sql=sql):
                with TemporaryDirectory(dir=self.root) as variant:
                    copy = Path(variant) / 'market.duckdb'
                    shutil.copyfile(self.db, copy)
                    with duckdb.connect(str(copy)) as db:
                        db.execute(sql)
                    with self.assertRaises(ValueError):
                        list(unified.parts(copy.parent, self.data))

    def test_calendar_utc_month_keeps_raw_fields_and_weekly_without_actual(self) -> None:
        stamp = self.start
        historical = [dict(ts=stamp-1, id='jan', actual='10.20'), dict(ts=stamp, id='feb')]
        self.base.write_bytes(b''.join(json.dumps(row).encode() + b'\n' for row in historical))
        with duckdb.connect(self.db) as db:
            db.execute("UPDATE econ_events SET sha256=? WHERE origin='economic_events.jsonl'",
                       [hashlib.sha256(self.base.read_bytes()).hexdigest()])
        files = self.export()
        self.assertEqual(json.loads(files['econ-month/2024-01.jsonl']), historical[0])
        self.assertEqual(json.loads(files['econ-month/2024-02.jsonl']), historical[1])
        self.assertEqual(files['econ-month/1970-01.jsonl'], files['econ/usd-weekly.jsonl'])

    def test_refuse_wrong_calendar_snapshot(self) -> None:
        self.base.write_text('{}\n')
        with self.assertRaises(ValueError):
            self.export()
