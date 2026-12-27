import json
import tempfile
import unittest
import zlib
from datetime import datetime
from pathlib import Path

from .store import NY, archive, database, history_days, ingest
from .test_collector import T, sample


class StreamTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.db = database(self.root / 'market.sqlite3')
        self.addCleanup(self.db.close)

    def test_option_bounds_use_returned_day_and_minute(self):
        snapshot = {'date': '2026-03-09', 'ticker': 'QQQ', 'ts': '10:15', 'exps': [{'walls': {'1': 632}}]}
        for key, value in [('ivwalls', snapshot), ('spot', {**snapshot, 'spot': [['10:15', 631]]}),
                           ('premium', {**snapshot, 'tape': [['10:15', 631, 1024, 232]]})]:
            archive(self.db, 'QQQ', key, json.dumps(value), T + 1800)
            self.assertEqual(self.db.execute('SELECT first,last FROM archive_bounds WHERE kind=?',
                                             (key,)).fetchone(), (T + 900, T + 900))
        with self.assertRaises(ValueError):
            archive(self.db, 'ES', 'ivwalls', json.dumps(snapshot), T)

    def test_overlap_repeat_and_partial_history(self):
        from .tape import recover
        page = [[T + 1, 100, 3, 1], [T + 1, 100, 3, 1], [T + 2, 100, 4, 0]]
        replies = iter([json.dumps(dict(symbol='NQ', ticks=page)), json.dumps(dict(symbol='NQ', ticks=[]))])

        class Chart:
            def read(self, kind, params):
                return next(replies)

        snapshot = {'firstPrint': T + 60, 'tickFrom': T, 'feed': 'cme|NQ',
                    'archives': {'ticks': json.dumps([[T + 60, 100, 4, 0]])}}
        self.assertEqual(recover(self.db, Chart(), 'NQ', snapshot)['received'], 3)
        self.assertEqual(recover(self.db, Chart(), 'NQ', snapshot)['received'], 0)
        saved = self.db.execute("SELECT payload FROM archive WHERE kind='ticks'").fetchone()
        self.assertEqual(json.loads(zlib.decompress(saved[0])), page)

    def test_before_boundary_identity_and_order(self):
        from .tape import recover
        snapshot = {'firstPrint': T + 5, 'tickFrom': T, 'feed': 'cme|ES',
                    'archives': {'ticks': json.dumps([[T + 5, 100, 4, 0]])}}
        for sym, times in [('NQ', [T]), ('ES', [T + 5]), ('ES', [T + 1, T])]:
            class Chart:
                def read(self, kind, params):
                    return json.dumps(dict(symbol=sym, ticks=[[t, 100, 2, 1] for t in times]))
            with self.assertRaises(ValueError):
                recover(self.db, Chart(), 'ES', snapshot)
        self.assertEqual(self.db.execute('SELECT count(*) FROM archive').fetchone(), (0,))

    def test_coverage_is_based_on_canonical_tape_not_volume_alone(self):
        from .publish import publish
        from .__main__ import market_days
        self.assertEqual(market_days(self.db, '2026-03-09'), [])
        meta = self.root / 'symbols.json'
        meta.write_text('[{"symbol":"NQ","tickSize":0.25,"name":"NQ","kind":"future"}]')
        ingest(self.db, 'NQ', sample([T, T + 60]), T + 120)
        rows = [[T, 100, 3, 1], [T, 100, 3, 1], [T + 2, 100, 4, 0]]
        archive(self.db, 'NQ', 'ticks', json.dumps(rows), T + 125)
        archive(self.db, 'NQ', 'ticks', json.dumps(rows + [[T + 60, 101, 10, 1]]), T + 130)
        publish(self.db, self.root, meta)
        report = json.loads((self.root / 'current/trtrade/coverage.json').read_bytes())
        tick, = [r for r in report['rows'] if r['kind'] == 'ticks']
        self.assertEqual((tick['matched'], tick['total'], tick['status']), (1, 2, 'PARTIAL'))

    def test_equity_holiday_does_not_displace_previous_etf_session(self):
        from .__main__ import market_days
        times = [int(datetime(2026, 11, day, 10, tzinfo=NY).timestamp()) for day in (24, 25, 26)]
        ingest(self.db, 'NQ', sample(times), times[-1] + 60)
        self.assertEqual(market_days(self.db, '2026-11-26'), ['2026-11-25', '2026-11-24'])

    def test_nq_reports_recorded_qqq_companion_without_leaking_to_es(self):
        from .quality import write_coverage
        index = [['QQQ', 'smile', '2026-03-09', T, T], ['QQQ', 'drift', '2026-03-09', T, T]]
        (self.root / 'index.json').write_text(json.dumps(index))
        ingest(self.db, 'NQ', sample([T]), T + 120)
        write_coverage(self.db, self.root, {'NQ': T, 'ES': T})
        rows = json.loads((self.root / 'coverage.json').read_bytes())['rows']
        paired = {r['kind']: r['status'] for r in rows if r['symbol'] == 'NQ'}
        self.assertEqual(paired['drift'], 'UNVERIFIED')
        self.assertEqual(paired['smile'], 'UNVERIFIED')
        self.assertFalse(any(r['symbol'] == 'ES' and r['kind'] == 'smile' for r in rows))

    def test_reconnect_requires_new_snapshot_and_never_retries_access_denial(self):
        from contextlib import contextmanager
        from unittest.mock import patch
        from .stream import stream, Unavailable
        calls = []

        @contextmanager
        def offline():
            calls.append(1)
            raise Unavailable('trtrade: disconnected' if len(calls) == 1 else 'trtrade: http-429')
            yield

        with patch('pipeline.trtrade.stream.workspace', offline), patch('pipeline.trtrade.stream.active', return_value=True), \
                patch('pipeline.trtrade.stream.time.sleep') as delay:
            self.assertEqual(stream(self.root, 0), 1)
            delay.assert_called_once_with(5)
        status = json.loads((self.root / 'stream.json').read_bytes())
        self.assertEqual((len(calls), status['state'], status['reconnects']), (2, 'interrupted', 1))

    def test_live_first_minute_keeps_events_without_a_closed_candle(self):
        from .stream import consume
        packet = dict(json.loads(sample([T])), full=False, observed=T + 2)
        packet['archives'] = {'ticks': json.dumps([[T + 1, 100, 1, 1]])}
        consume(self.db, None, 'NQ', json.dumps(packet), T + 2)
        self.assertEqual(self.db.execute('SELECT count(*) FROM minutes').fetchone(), (0,))
        self.assertEqual(self.db.execute('SELECT count FROM archive').fetchone(), (1,))

    def test_recheck_resumes_an_incomplete_page_and_never_rewinds_cursor(self):
        from .tape import recover
        calls = []

        class Chart:
            def read(self, kind, params):
                calls.append(params['before'])
                return json.dumps(dict(symbol='NQ', ticks=[[T + 30 if len(calls) == 1 else T, 100, 1, 1]]))

        snapshot = dict(feed='cme|NQ', firstPrint=T + 60, tickFrom=T,
                        archives={'ticks': json.dumps([[T + 60, 100, 2, 1]])})
        self.assertEqual(recover(self.db, Chart(), 'NQ', snapshot, pages=1)['state'], 'pending')
        self.assertEqual(recover(self.db, Chart(), 'NQ', snapshot, recheck=True)['state'], 'floor')
        self.assertEqual(calls, [str(T + 60), str(T + 30)])

    def test_stream_reconnect_does_not_mask_lost_daily_sessions(self):
        from .__main__ import needs_all
        from .stream import consume
        ingest(self.db, 'NQ', sample([T]), T + 60)
        later = T + 3 * 86400
        frame = dict(json.loads(sample([later])), full=True, observed=later + 60)
        consume(self.db, None, 'NQ', json.dumps(frame), later + 60)
        self.assertEqual(history_days(self.db, 'NQ', later + 60), 0)
        self.assertTrue(needs_all(self.db, 'NQ'))

    def test_premium_by_strike_cannot_use_a_later_observation(self):
        from .publish import publish
        meta = self.root / 'symbols.json'
        meta.write_text('[{"symbol":"NQ","tickSize":0.25,"name":"NQ","kind":"future"},'
                        '{"symbol":"QQQ","tickSize":0.01,"name":"QQQ","kind":"stock"}]')
        ingest(self.db, 'NQ', sample([T]), T + 60)
        ingest(self.db, 'QQQ', sample([T], flow=False).replace('cme|NQ', 'etf|QQQ').replace('0.25', '0.01'), T + 60)
        common = dict(ticker='QQQ', date='2026-03-09', profile={'spot': 100},
                      tape=[['10:00', 100, 1, 2]])
        for observed, status, first in [(T + 86400, 'BLOCKED', None), (T + 32, 'UNVERIFIED', T + 32)]:
            raw = json.dumps(dict(common, premium={'rows': [[100, observed, 2]]}))
            archive(self.db, 'QQQ', 'premium', raw, observed)
            publish(self.db, self.root, meta)
            report = json.loads((self.root / 'current/trtrade/coverage.json').read_bytes())
            rows = [r for r in report['rows'] if r['kind'] == 'premstrike']
            self.assertEqual([(r['symbol'], r['status'], r.get('first')) for r in rows],
                             [('NQ', status, first), ('QQQ', status, first)])

    def test_eth_and_weekend(self):
        from .stream import active
        self.assertFalse(active(datetime(2026, 3, 8, 17, 59, tzinfo=NY)))
        self.assertTrue(active(datetime(2026, 3, 8, 18, 0, tzinfo=NY)))
        self.assertFalse(active(datetime(2026, 3, 13, 18, 0, tzinfo=NY)))
        self.assertTrue(active(datetime(2026, 3, 13, 16, 59, tzinfo=NY)))

    def test_live_replay_delta_does_not_truncate_history(self):
        from .stream import consume
        ingest(self.db, 'NQ', sample([T - 60, T]), T + 120)
        delta = dict(json.loads(sample([T, T + 60])), full=False, observed=T + 120)
        delta['archives'] = {'ticks': json.dumps([[T, 100, 3, 1], [T, 100, 3, 1]])}
        for _ in range(2):
            consume(self.db, None, 'NQ', json.dumps({'frames': [delta]}), T + 120)
        self.assertEqual(self.db.execute('SELECT count(*) FROM minutes').fetchone(), (3,))
        self.assertEqual(self.db.execute("SELECT count(*),sum(count) FROM archive WHERE kind='ticks'").fetchone(),
                         (1, 2))
