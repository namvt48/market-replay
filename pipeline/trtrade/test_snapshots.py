import json
import sqlite3
import tempfile
import unittest
import zlib
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from .publish import publish
from .snapshots import write_snapshots
from .store import NY, archive, database, ingest
from .test_collector import sample

MIDNIGHT = datetime(2026, 3, 9, tzinfo=NY)
T = int(MIDNIGHT.timestamp())
DAY = '2026-03-09'


class SnapshotTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.db = database(self.root / 'test.db')
        self.addCleanup(self.db.close)
        self.meta = self.root / 'symbols.json'
        self.meta.write_text('[{"symbol":"NQ","tickSize":0.25,"name":"NQ","kind":"future"}]')
        ingest(self.db, 'NQ', sample([T]), T + 120)
        self.out = self.root / 'current' / 'trtrade'

    def add(self, kind, data, observed=T + 7200):
        archive(self.db, 'NQ', kind, json.dumps(data), observed)

    def read(self, kind, day=DAY):
        return json.loads((self.out / 'NQ' / kind / f'{day}.json').read_bytes())

    def index(self):
        return json.loads((self.out / 'index.json').read_bytes())

    def test_ordered_tapes_split_at_ny_midnight_not_utc_or_collection(self):
        before = [T - 0.001, 100, 25, 1, 2, 20, 100, 101]
        first = [T, 101, 31, 0, 1, 0, 101, 101]
        second = [T, 102, 50, 1, 1, 0, 102, 102]
        self.add('big', [first, second, second], T + 100)
        self.add('big', [before, first, second], T + 90)
        self.add('heat', [[T + 86400, [[100, 1]], [[101, 2]]]], T + 86500)
        publish(self.db, self.root, self.meta)
        self.assertEqual(self.read('big', '2026-03-08'), [{'observed': T + 90, 'data': [before]}])
        self.assertEqual(self.read('big'), [{'observed': T + 100, 'data': [first, second, second]}])
        self.assertEqual(self.index(), [['NQ', 'big', '2026-03-08', before[0], before[0]],
                                        ['NQ', 'big', DAY, T, T],
                                        ['NQ', 'heat', '2026-03-10', T + 86400, T + 86400]])

    def test_retention_counts_ny_dates_across_dst_and_preserves_raw_numbers(self):
        start = MIDNIGHT - timedelta(days=44)
        lo = int(start.timestamp())
        raw = f'[[{lo-1},100,1,1],[{lo},123.45000000000000001,3,1],[{T},100,1,1]]'
        archive(self.db, 'NQ', 'ticks', raw, T + 400)
        publish(self.db, self.root, self.meta)
        self.assertEqual(self.index(), [['NQ', 'ticks', start.date().isoformat(), lo, lo],
                                        ['NQ', 'ticks', DAY, T, T]])
        path = self.out / 'NQ' / 'ticks' / f'{start.date()}.json'
        self.assertIn(b'123.45000000000000001', path.read_bytes())

    def test_option_clocks_and_paired_rows(self):
        levels = dict(ticker='QQQ', qo1=f'tr1|QQQ|{DAY}|00:01|100|0DTE',
                      generated_at='2026-03-09T04:02:00.001+00:00', spot_ts='2026-03-09T00:01:58-04:00')
        self.add('levels', levels)
        self.add('levels', {**levels, 'spot_ts': '2026-03-09T04:03:01.000001Z'}, T + 7201)
        self.add('smile', dict(ticker='QQQ', date=DAY, ts='00:03', exps=[{'pts': []}]))
        self.add('gex', dict(ticker='QQQ', date=DAY, slices=[['00:05', {}], ['00:02', {}]]))
        rows = dict(rows=[[T + 5] + [0] * 9], px=[[T, 100]])
        self.add('drift:' + DAY, rows)
        self.add('dark:' + DAY, dict(rows=[[T + 4] + [0] * 10], px=[]))
        publish(self.db, self.root, self.meta)
        self.assertEqual(self.read('levels')[0]['data'], levels)
        self.assertEqual(self.read('drift')[0]['data'], rows)
        self.assertEqual(self.index(), [['NQ', 'dark', DAY, T + 4, T + 4],
                                        ['NQ', 'drift', DAY, T + 5, T + 5],
                                        ['NQ', 'gex', DAY, T + 120, T + 300],
                                        ['NQ', 'levels', DAY, T + 121, T + 182],
                                        ['NQ', 'smile', DAY, T + 180, T + 180]])

    def test_overlapping_ticks_preserve_order_and_multiplicity_across_parts(self):
        a, b, c = [[T + 5, px, 1, 1] for px in [100, 101, 102]]
        first, last = [T + 1, 99, 5, 0], [T + 6, 103, 2, 0]
        self.add('ticks', [b, first, a, a], T + 20)
        self.add('ticks', [a, b, b, c, last], T + 30)
        raw = f'[[{T+5}.0,100.00,1,1],[{T+5},101,1,1]]'
        archive(self.db, 'NQ', 'ticks', raw, T + 40)
        self.out = self.root / 'archive'
        with patch('pipeline.trtrade.snapshots.MAX_PART', 155):
            write_snapshots(self.db, self.out, {'NQ': T})
        self.assertEqual(self.index(), [['NQ', 'ticks', DAY, T + 1, T + 6, 3]])
        self.assertEqual(self.read('ticks'), [{'observed': T + 20, 'data': [first]}])
        self.assertEqual(self.read('ticks', DAY + '.1'), [{'observed': T + 30, 'data': [a, b, b, c, a]}])
        self.assertEqual(self.read('ticks', DAY + '.2'), [{'observed': T + 30, 'data': [last]}])
        for path in (self.out / 'NQ/ticks').glob('*.json'):
            self.assertLessEqual(path.stat().st_size, 155)

    def test_option_revisions_split_by_observation_with_source_clocks(self):
        common = dict(ticker='QQQ', date=DAY)
        first = dict(**common, tape=[['00:03', 100, 15, 20]], profile={'spot': 100})
        second = dict(**common, tape=[[T + 240, 101, 30, 50]], profile={'spot': 101})
        self.add('premium', second, T + 600)
        self.add('premium', first, T + 500)
        self.add('spot', dict(**common, spot=[['00:07', 102], ['00:02', 99]]))
        self.add('ivwalls', dict(**common, ts='00:06', exps=[{'walls': {'1': 100}}]))
        gex = dict(**common, slices=[['00:15', {'99': [3]}]], resolution=15, spot=[['00:03', 100]])
        self.add('gex', gex)
        self.out = self.root / 'archive'
        with patch('pipeline.trtrade.snapshots.MAX_PART', 195):
            write_snapshots(self.db, self.out, {'NQ': T})
        self.assertEqual(self.index(), [['NQ', 'gex', DAY, T + 900, T + 900],
                                        ['NQ', 'ivwalls', DAY, T + 360, T + 360],
                                        ['NQ', 'premium', DAY, T + 180, T + 240, 2],
                                        ['NQ', 'spot', DAY, T + 120, T + 420]])
        self.assertEqual(self.read('premium'), [{'observed': T + 500, 'data': first}])
        self.assertEqual(self.read('premium', DAY + '.1'), [{'observed': T + 600, 'data': second}])
        self.assertEqual(self.read('gex')[0]['data'], gex)
        with self.assertRaises(ValueError):
            self.add('premium', dict(**common, tape=[[T - 1, 99, 1, 2]]))

    def test_large_surface_splits_on_minutes_without_losing_metadata(self):
        slices = [[f'00:{minute:02d}', {'99': [1, 2, 3, 4]}] for minute in range(0, 60, 5)]
        common = dict(ticker='QQQ', date=DAY, resolution=15, spot=[['00:03', 100]])
        self.add('gex', dict(**common, slices=slices))
        self.out = self.root / 'archive'
        with patch('pipeline.trtrade.snapshots.MAX_PART', 244):
            write_snapshots(self.db, self.out, {'NQ': T})
        entry, = self.index()
        self.assertEqual(entry[:5], ['NQ', 'gex', DAY, T, T + 55 * 60])
        rebuilt = []
        for i in range(entry[5]):
            key = DAY if not i else f'{DAY}.{i}'
            self.assertLessEqual((self.out / 'NQ/gex' / f'{key}.json').stat().st_size, 244)
            for snapshot in self.read('gex', key):
                rebuilt.extend(snapshot['data'].pop('slices'))
                self.assertEqual(snapshot, {'observed': T + 7200, 'data': common})
        self.assertEqual(rebuilt, slices)

    def test_overlap_spanning_several_days_merges_in_receipt_order(self):
        t = T + 86400
        a, b = [t, 100, 1, 0], [t, 101, 2, 1]
        self.add('ticks', [b, a], t + 5)
        self.add('ticks', [[T, 99, 1, 0], a, b], t + 6)
        self.add('ticks', [[t + 86400, 99, 1, 0]], t + 86401)
        self.out = self.root / 'archive'
        write_snapshots(self.db, self.out, {'NQ': T})
        self.assertEqual(self.read('ticks', '2026-03-10'), [{'observed': t + 5, 'data': [b, a]}])
        self.assertEqual(self.read('ticks', '2026-03-11'), [{'observed': t + 86401, 'data': [[t + 86400, 99, 1, 0]]}])

    def test_full_legacy_archive_without_minutes(self):
        before = MIDNIGHT - timedelta(days=50)
        lo = int(before.timestamp())
        self.add('ticks', [[lo, 100, 1, 1], [T, 101, 2, 0]])
        archive(self.db, 'QQQ', 'heat', json.dumps([[lo, [[99, 1]], [[100, 1]]]]), T + 5)
        legacy = sqlite3.connect(':memory:')
        self.addCleanup(legacy.close)
        legacy.execute('CREATE TABLE archive(symbol,kind,sha256,observed,count,payload)')
        legacy.executemany('INSERT INTO archive VALUES (?,?,?,?,?,?)', self.db.execute('SELECT * FROM archive'))
        legacy.execute('PRAGMA query_only=ON')
        self.out = self.root / 'archive'
        write_snapshots(legacy, self.out, {'NQ': T}, full=True)
        old = before.date().isoformat()
        seed_day = datetime.fromtimestamp(123, NY).date().isoformat()
        self.assertEqual(self.index(), [['NQ', 'big', seed_day, 123, 123],
                                        ['NQ', 'ticks', old, lo, lo], ['NQ', 'ticks', DAY, T, T],
                                        ['QQQ', 'heat', old, lo, lo]])

    def test_stale_payload_skipped_by_event_bounds_not_receipt(self):
        old = int((MIDNIGHT - timedelta(days=50)).timestamp())
        self.add('ticks', [[old, 100, 1, 0]], T + 600)
        self.db.execute("UPDATE archive SET payload=x'00' WHERE kind='ticks'")
        self.add('ticks', [[T, 101, 2, 0]], T + 5)
        self.out = self.root / 'archive'
        write_snapshots(self.db, self.out, {'NQ': T})
        self.assertEqual(self.index(), [['NQ', 'ticks', DAY, T, T]])
        with self.assertRaises(ValueError):
            write_snapshots(self.db, self.root / 'full', {'NQ': T}, full=True)

    def test_corruption_never_replaces_view(self):
        self.add('ticks', [[T, 100, 1, 1]])
        publish(self.db, self.root, self.meta)
        previous = self.out.resolve()
        payload, = self.db.execute("SELECT payload FROM archive WHERE kind='ticks'").fetchone()
        for bad in [payload[:-1], payload + b'x', zlib.compress(b'[[1,1,1,1]]')]:
            self.db.execute("UPDATE archive SET payload=? WHERE kind='ticks'", (bad,))
            with self.assertRaises(ValueError):
                publish(self.db, self.root, self.meta)
        self.db.execute("UPDATE archive SET payload=?,count=2 WHERE kind='ticks'", (payload,))
        with self.assertRaises(ValueError):
            publish(self.db, self.root, self.meta)
        self.assertEqual(previous, self.out.resolve())

    def test_rotation_after_player_generated_rollup(self):
        publish(self.db, self.root, self.meta)
        initial = self.out.resolve().parent
        (initial / 'bin/NQ.1m.roll').write_bytes(b'RROL\x01\x00' + bytes(80))
        publish(self.db, self.root, self.meta)
        self.assertFalse(initial.exists())
        extra = self.out.resolve().parent / 'bin/NQ.1m.roll'
        extra.write_bytes(b'personal file')
        publish(self.db, self.root, self.meta)
        self.assertEqual(extra.read_bytes(), b'personal file')

    def test_size_limits_and_unknown_files_survive_rotation(self):
        self.add('ticks', [[T, 100, 1, 1]] * 30)
        with patch('pipeline.trtrade.snapshots.MAX_PAYLOAD', 128), self.assertRaises(ValueError):
            publish(self.db, self.root, self.meta)
        with patch('pipeline.trtrade.snapshots.MAX_DAY', 128), self.assertRaises(ValueError):
            publish(self.db, self.root, self.meta)
        publish(self.db, self.root, self.meta)
        extra = self.out.resolve() / 'NQ' / 'ticks' / 'private.txt'
        extra.write_text('keep')
        publish(self.db, self.root, self.meta)
        previous = self.out.resolve()
        publish(self.db, self.root, self.meta)
        self.assertFalse(previous.exists())
        self.assertEqual(extra.read_text(), 'keep')
