import fcntl
import json
import struct
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from .__main__ import due, market_days, run
from .browser import Unavailable, endpoint
from .publish import publish
from .store import NY, archive, coverage, database, history_days, ingest

T = int(datetime(2026, 3, 9, 10, tzinfo=NY).timestamp())


def sample(times, *, delta=2, price=100, flow=True):
    return json.dumps(dict(feed='cme|NQ', tick=0.25,
                           ohlc=[[t, price, price, price, price, 10, delta] for t in times],
                           flow=[[t, {str(price): [4, 6]}] for t in times] if flow else [],
                           archives={'big': '[[123,100,2,1,1,0,100,100]]'}))


class CollectorTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.db = database(self.root / 'test.db')
        self.addCleanup(self.db.close)
        self.meta = self.root / 'symbols.json'
        self.meta.write_text('[{"symbol":"NQ","tickSize":0.25,"name":"NQ","kind":"future"}]')

    def add(self, raw):
        return ingest(self.db, 'NQ', raw, T + 120)

    def test_duplicate_partial_and_late_gap(self):
        self.add(sample([T - 60, T + 60, T + 120]))
        self.assertEqual(coverage(self.db)['NQ']['recent_breaks_including_closures'], [(T - 60, T + 60)])
        self.add(sample([T, T + 60]))
        result = self.add(sample([T + 60], flow=False))
        self.assertEqual(result['writes_including_prior'], 0)
        self.assertEqual(coverage(self.db)['NQ']['flow_minutes'], 3)
        self.assertEqual(self.db.execute('SELECT count(*) FROM archive').fetchone(), (1,))
        self.assertEqual(self.db.execute('SELECT count(*) FROM prior').fetchone(), (0,))
        self.assertEqual(history_days(self.db, 'NQ', T + 200), 2)
        self.assertEqual(history_days(self.db, 'ES', T + 200), 0)
        self.assertEqual(history_days(self.db, 'NQ', T + 3 * 86400), 0)

    def test_correction_invalidates_old_ladder_and_keeps_original(self):
        self.add(sample([T]))
        self.add(sample([T], price=101, flow=False))
        self.assertEqual(self.db.execute('SELECT c,ladder FROM minutes').fetchone(), (404, None))
        self.assertEqual(self.db.execute('SELECT c,ladder IS NOT NULL FROM prior').fetchone(), (400, 1))

    def test_two_sided_heat_and_bad_snapshot(self):
        data = json.loads(sample([T]))
        data['archives']['heat'] = json.dumps([[T, [[100, 2]], [[101, 3]]]])
        self.assertEqual(self.add(json.dumps(data))['snapshots']['heat'], 1)
        data['archives']['heat'] = json.dumps([[T, [[100, 2]]]])
        self.assertEqual(self.add(json.dumps(data))['invalid'], ['heat'])
        self.assertEqual(self.db.execute("SELECT count(*) FROM archive WHERE kind='heat'").fetchone(), (1,))

    def test_dark_print_preserves_numeric_columns_without_text_identifiers(self):
        row = [T, 601, 200, 120200, 0, 1, None, None, None, 1, 0]
        key = 'dark:2026-03-09'
        self.assertEqual(archive(self.db, 'QQQ', key, json.dumps({'rows': [row]}), T + 10), 1)
        with self.assertRaises(ValueError):
            archive(self.db, 'QQQ', key, json.dumps({'rows': [row[:-1]]}), T + 12)
        self.assertEqual(self.db.execute('SELECT observed FROM archive').fetchall(), [(T + 10,)])

    def test_invalid_feed_or_bars_do_not_advance(self):
        self.add(sample([T]))
        for invalid in (sample([]), sample([T - 60]), sample([T, T]), sample([T + 1]),
                        sample([T], price=100.01), sample([T]).replace('cme|NQ', 'cme|ES')):
            with self.assertRaises(ValueError):
                self.add(invalid)
        self.assertEqual(self.db.execute('SELECT tail FROM receipt').fetchone(), (T,))

    def test_rejects_inverted_delta_without_faking_flow(self):
        result = self.add(sample([T], delta=-2))
        self.assertEqual((result['footprint'], result['rejected']), (0, 1))
        self.assertEqual(self.db.execute('SELECT count(*) FROM receipt').fetchone(), (0,))

    def test_real_rbr_and_utc_ladder_publish_while_previous_in_use(self):
        self.add(sample([T]))
        publish(self.db, self.root, self.meta)
        old = (self.root / 'current').resolve()
        with (old / '.trtrade').open() as reader:
            fcntl.flock(reader, fcntl.LOCK_SH)
            self.add(sample([T + 60]))
            publish(self.db, self.root, self.meta)
            self.assertTrue(old.is_dir())
            view = self.root / 'current'
            self.assertEqual(struct.unpack_from('<II', (view / 'bin/NQ.1m.bin').read_bytes(), 24), (T, T + 60))
            rows = json.loads((view / 'flow/NQ/2026-03/09.json').read_bytes())
            self.assertEqual(rows, [[T, [[400, 4, 6]]], [T + 60, [[400, 4, 6]]]])
            with self.assertRaises(FileNotFoundError):
                publish(self.db, self.root, self.root / 'absent')
            self.assertEqual(json.loads((view / 'meta/symbols.json').read_bytes())[0]['ranges']['1m']['to'], T + 60)

    def test_options_use_observed_equity_sessions_not_weekend_quotes(self):
        self.add(sample([int(datetime(2026, 3, day, 10, tzinfo=NY).timestamp()) for day in (5, 6, 9)]))
        self.assertEqual(market_days(self.db, '2026-03-08'), ['2026-03-06', '2026-03-05'])
        self.assertEqual(market_days(self.db, '2026-03-09'), ['2026-03-09', '2026-03-06'])

    def test_clock_across_dst_and_weekend(self):
        self.assertEqual(due(int(datetime.fromisoformat('2026-03-09T21:29:59+00:00').timestamp())), '2026-03-06')
        self.assertEqual(due(int(datetime.fromisoformat('2026-03-09T21:30:00+00:00').timestamp())), '2026-03-09')
        self.assertEqual(due(int(datetime.fromisoformat('2026-11-02T22:29:59+00:00').timestamp())), '2026-10-30')

    def test_browser_unavailable_preserves_last_view_and_retry(self):
        with self.assertRaises(Unavailable):
            endpoint(self.root)
        with patch('pipeline.trtrade.__main__.workspace', side_effect=Unavailable('offline')) as relay:
            for now, code in [(T, 1), (T + 60, 0), (T + 3600, 1)]:
                with patch('time.time', return_value=now):
                    self.assertEqual(run(self.root, True), code)
            self.assertEqual(relay.call_count, 2)
            self.assertFalse(json.loads((self.root / 'status.json').read_text())['ok'])
            self.assertFalse((self.root / 'last-success.json').exists())
