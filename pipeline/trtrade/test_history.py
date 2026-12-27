import json
import tempfile
import unittest
import zlib
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from . import history
from .browser import Unavailable
from .store import NY, archive, database


DAY = date(2026, 12, 11)


def epoch(day: date, hm: str) -> int:
    return int(datetime.fromisoformat(f'{day}T{hm}').replace(tzinfo=NY).timestamp())


def response(kind, params):
    day = params['date']
    stamp = epoch(date.fromisoformat(day), '09:30')
    if kind in ('dark', 'drift'):
        rows = ({'prints': [[stamp, 652, 10, 6520, 1, 1, None, None, None, 1, 0]]} if kind == 'dark' else
                {'ticks': [[stamp, 100, 50, 25, 0, 0, 0, 0, 0, 0]]})
        return dict(sym='QQQ', day=day, kind=kind, px=[[stamp, 650, 652, 649, 652, 100, 'RTH']], **rows)
    ident = dict(date=day, ticker=params['ticker'])
    if kind == 'gexday':
        return dict(**ident, slices=[['09:30', {'650.0': [100, 30, 15, -2]}]], spot=[['09:30', 652]])
    if kind == 'premium':
        return dict(**ident, tape=[['09:30', 652, 15000, 20000]])
    fields = ({'pts': [[650, 20], [651, 22]]} if kind == 'smile' else
              {'atm': 20, 'walls': {'1': 655, '2': 660, '-1': 645, '-2': 640}})
    return dict(**ident, spot=652, ts=params['minute'], exps=[dict(exp=day, dte=0, **fields)])


class Chart:
    def __init__(self, reply=response):
        self.reply = reply
        self.calls = []

    def read(self, kind, params):
        self.calls.append((kind, params))
        value = self.reply(kind, params)
        return value if isinstance(value, str) else json.dumps(value)


class HistoryTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'market.sqlite3'
        self.db = database(self.path)
        self.addCleanup(self.db.close)
        self.chart = Chart()
        self.now = epoch(date(2026, 12, 26), '10:10')
        self.clock = self.enterContext(patch('time.time', return_value=self.now))
        self.sleep = self.enterContext(patch('time.sleep'))

    def rows(self, query, params=()):
        return self.db.execute(query, params).fetchall()

    def data(self, kind):
        return [(symbol, json.loads(zlib.decompress(raw))) for symbol, raw in
                self.rows('SELECT symbol,payload FROM archive WHERE kind=? ORDER BY symbol', (kind,))]

    def test_calendar_and_boundaries(self):
        for day in ('2024-03-29', '2024-07-04', '2025-01-09', '2026-04-03', '2026-07-03',
                    '2026-11-26', '2026-12-25', '2026-12-26'):
            self.assertIsNone(history.session_close(date.fromisoformat(day)), day)
        for day in ('2024-07-03', '2025-11-28', '2026-12-24'):
            self.assertEqual(history.session_close(date.fromisoformat(day)), 780)
        self.assertEqual(history.session_close(DAY), 960)
        history.backfill(self.db, self.chart, date(2023, 12, 29), date(2024, 1, 2), 8)
        self.assertEqual(sorted((kind, p['date']) for kind, p in self.chart.calls),
                         [('dark', '2024-01-02'), ('drift', '2024-01-02')])
        with self.assertRaises(ValueError):
            history.backfill(self.db, self.chart, DAY, DAY, -1)
        with self.assertRaises(ValueError):
            history.backfill(self.db, self.chart, DAY, DAY - timedelta(days=1), 1)

    def test_checkpoint_resume_and_queue_window(self):
        result = history.backfill(self.db, self.chart, DAY, DAY, 2)
        self.assertEqual((result['requests'], result['pending']), (2, 160))
        self.sleep.assert_called()
        first = self.chart.calls[:]
        with database(self.path) as reopened:
            self.addCleanup(reopened.close)
            history.backfill(reopened, self.chart, DAY, DAY, 3)
        self.assertFalse(any(call in first for call in self.chart.calls[2:]))
        self.assertEqual(len(self.chart.calls), 5)
        other = date(2026, 12, 24)
        history.backfill(self.db, self.chart, other, date(2026, 12, 27), 1)
        self.assertEqual(self.chart.calls[-1][1]['date'], other.isoformat())
        self.assertEqual(self.rows('SELECT count(*),max(minute) FROM history_queue WHERE day>=?', (str(other),)),
                         [(90, '13:00')])

    def test_spot_survives_empty_gex_and_uw_keeps_exact_numbers(self):
        day = date(2026, 8, 3)

        def reply(kind, params):
            value = response(kind, params)
            if kind == 'gexday' and params['ticker'] == 'SPY':
                value['slices'] = []
            return json.dumps(value).replace('652', '652.123456789012345678')

        chart = Chart(reply)
        result = history.backfill(self.db, chart, day, day, 8)
        self.assertEqual((result['requests'], result['pending']), (4, 0))
        self.assertEqual([s for s, _ in self.data('spot')], ['ES', 'NQ', 'QQQ'])
        self.assertEqual([(s, d['ticker'], d['resolution']) for s, d in self.data('gex')],
                         [('NQ', 'QQQ', 15), ('QQQ', 'QQQ', 15)])
        self.assertEqual(self.rows("SELECT status FROM history_queue WHERE ticker='SPY'"), [('PARTIAL',)])
        for kind in ('spot', f'drift:{day}', f'dark:{day}'):
            raw, = self.rows('SELECT payload FROM archive WHERE kind=? LIMIT 1', (kind,))[0]
            self.assertIn(b'652.123456789012345678', zlib.decompress(raw))
        self.assertEqual(self.data(f'dark:{day}')[0][1]['rows'][0][6], None)
        self.assertEqual(history.backfill(self.db, chart, day, day, 4)['requests'], 0)

    def test_retry_persists_without_repeating_existing_work(self):
        day = date(2024, 1, 31)
        chart = Chart(lambda kind, params: {'http': 502 if kind == 'dark' else 202})
        result = history.backfill(self.db, chart, day, day, 5)
        self.assertEqual((result['retry'], result['requests']), (2, 2))
        self.assertEqual(history.backfill(self.db, chart, day, day, 5)['requests'], 0)
        for step in range(1, 4):
            self.clock.return_value = self.now + 86400 * step
            result = history.backfill(self.db, chart, day, day, 5)
        self.assertEqual((result['failed'], len(result['errors'])), (2, 2))
        self.assertEqual(self.rows('SELECT attempts,status FROM history_queue'), [(4, 'FAILED')] * 2)
        self.assertEqual(history.backfill(self.db, chart, day, day, 5)['requests'], 0)

    def test_partial_gex_never_discards_independent_spot(self):
        day = date(2026, 8, 4)

        def reply(kind, params):
            value = response(kind, params)
            if kind == 'gexday':
                value['slices' if params['ticker'] == 'SPY' else 'spot'][0][0] = '10:60'
            return value

        report = history.backfill(self.db, Chart(reply), day, day, 8)
        self.assertEqual(report['partial'], 2)
        self.assertEqual([s for s, _ in self.data('spot')], ['ES'])
        self.assertEqual([s for s, _ in self.data('gex')], ['NQ', 'QQQ'])
        self.assertNotIn('spot', self.data('gex')[0][1])

    def test_actual_minute_reused_without_relabelling_requested_slot(self):
        def reply(kind, params):
            value = response(kind, params)
            if kind == 'smile' and params['minute'] == '09:30':
                value['ts'] = '09:35'
            return value

        chart = Chart(reply)
        history.backfill(self.db, chart, DAY, DAY, 9)
        self.assertEqual(self.rows("SELECT minute,status,actual FROM history_queue WHERE kind='smile' "
                                   "AND minute IN ('09:30','09:35') ORDER BY minute"),
                         [('09:30', 'PARTIAL', '09:35'), ('09:35', 'DONE', '09:35')])
        self.assertNotIn('09:35', [p['minute'] for k, p in chart.calls if k == 'smile'])
        self.assertIn('09:35', [value['ts'] for _, value in self.data('smile')])

    def test_reuse_existing_archived_uw_without_inferring_gex_from_websocket(self):
        day = date(2026, 8, 3)
        key = f'drift:{day}'
        stamp = epoch(day, '10:00')
        with self.db:
            archive(self.db, 'QQQ', key, json.dumps({'rows': [[stamp] + [1] * 9]}), self.now)
            gex = response('gexday', {'ticker': 'QQQ', 'date': str(day)})
            archive(self.db, 'NQ', 'gex', json.dumps(gex), self.now)
        report = history.backfill(self.db, self.chart, day, day, 8)
        self.assertEqual(report['requests'], 3)
        self.assertNotIn('drift', [kind for kind, _ in self.chart.calls])
        self.assertIn(('gexday', {'date': str(day), 'ticker': 'QQQ'}), self.chart.calls)
        self.assertEqual(history.daily(self.db, self.chart, [str(day)])['requests'], 5)

    def test_unavailable_aborts_and_preserves_prior_commit(self):
        def reply(kind, params):
            if len(chart.calls) == 2:
                raise Unavailable('http-429')
            return response(kind, params)

        chart = Chart(reply)
        with self.assertRaises(Unavailable):
            history.backfill(self.db, chart, DAY, DAY, 8)
        self.assertEqual(len(chart.calls), 2)
        self.assertEqual(self.rows("SELECT count(*) FROM history_queue WHERE status IN ('DONE','PARTIAL')"), [(1,)])
        self.assertFalse(self.db.in_transaction)

    def test_daily_only_two_sessions_plus_missing_slots(self):
        days = ['2026-12-24', '2026-12-25', '2026-12-23', '2026-12-22']
        result = history.daily(self.db, self.chart, days)
        self.assertEqual(result['requests'], 13)
        self.assertEqual({p['date'] for _, p in self.chart.calls}, {'2026-12-23', '2026-12-24'})
        self.assertEqual([p for k, p in self.chart.calls if k == 'premium'],
                         [{'ticker': 'QQQ', 'date': '2026-12-24'}])
        self.assertEqual(len(self.data('premium')), 1)
        self.assertEqual(self.rows('SELECT count(*) FROM history_queue'), [(253,)])
        history.daily(self.db, self.chart, days)
        self.assertTrue(all(k in ('smile', 'ivwalls') for k, _ in self.chart.calls[13:]))
        history.daily(self.db, self.chart, ['2026-12-28', '2026-12-24'])
        self.assertNotIn('2026-12-28', {p['date'] for _, p in self.chart.calls})

    def test_reconcile_previous_session_once_for_corrections(self):
        first = ['2026-03-06', '2026-03-05']
        history.daily(self.db, self.chart, first)
        self.assertEqual(history.daily(self.db, self.chart, first)['requests'], 0)
        result = history.daily(self.db, self.chart, ['2026-03-09', '2026-03-06'])
        self.assertEqual(result['requests'], 5)
        self.assertEqual(len(self.data('drift:2026-03-06')), 1)

    def test_intraday_only_due_slots_and_no_future_leak(self):
        def reply(kind, params):
            value = response(kind, params)
            if kind == 'smile':
                value['ts'] = '10:15'
            if kind == 'ivwalls':
                value['ts'] = '10:06'
            return value

        chart = Chart(reply)
        now = epoch(DAY, '10:10')
        for stamp in (epoch(DAY, '09:29'), epoch(date(2026, 12, 25), '10:10')):
            self.assertEqual(history.intraday(self.db, chart, stamp)['requests'], 0)
        result = history.intraday(self.db, chart, now)
        self.assertEqual(result['requests'], 3)
        self.assertEqual(self.data('smile'), [])
        self.assertEqual(self.data('ivwalls')[0][1]['ts'], '10:06')
        self.assertEqual(history.intraday(self.db, chart, now + 1)['requests'], 0)
        self.assertEqual(history.intraday(self.db, chart, now + 60)['requests'], 1)
        self.assertEqual(len(self.data('premium')), 1)
        history.intraday(self.db, chart, now + 300)
        self.assertEqual([d['ts'] for _, d in self.data('smile')], ['10:15'])

    def test_retry_missing_intraday_options_at_close_but_not_unchanged_successes(self):
        def reply(kind, params):
            if kind == 'smile':
                return {'http': 404}
            return response(kind, params)

        now = epoch(DAY, '09:30')
        history.intraday(self.db, Chart(reply), now)
        history.daily(self.db, self.chart, [str(DAY)])
        self.assertIn(('smile', {'ticker': 'QQQ', 'date': str(DAY), 'minute': '09:30'}), self.chart.calls)
        self.assertNotIn(('ivwalls', {'ticker': 'QQQ', 'date': str(DAY), 'minute': '09:30'}), self.chart.calls)

    def test_timeout_and_pending_do_not_skip_later_sessions(self):
        day = date(2026, 3, 6)
        next_day = date(2026, 3, 9)

        def reply(kind, params):
            if params['date'] == str(next_day):
                raise TimeoutError('not logged')
            return response(kind, params)

        report = history.backfill(self.db, Chart(reply), day, next_day, 4)
        self.assertEqual((report['retry'], report['done'], report['pending']), (2, 2, 2))
        self.assertNotIn('not logged', str(report))
        self.clock.return_value += 61
        result = history.backfill(self.db, self.chart, day, next_day, 4)
        self.assertEqual((result['done'], result['pending']), (2, 0))
        self.assertEqual({p['date'] for _, p in self.chart.calls}, {str(next_day)})

    def test_daily_live_only_retry_is_visible_and_can_recover(self):
        def reply(kind, params):
            if kind == 'premium':
                return {'http': 502}
            return response(kind, params)

        days = ['2026-03-06']
        first = history.daily(self.db, Chart(reply), days)
        self.assertEqual(first['retry'], 1)
        self.assertTrue(first['errors'])
        self.clock.return_value += 3600
        second = history.daily(self.db, self.chart, days)
        self.assertEqual((second['requests'], second['pending'], second['errors']), (1, 0, {}))
        self.assertEqual(self.chart.calls[0][0], 'premium')

    def test_numeric_flow_and_expired_live_minute(self):
        def reply(kind, params):
            value = response(kind, params)
            if kind == 'premium':
                value['tape'][0][0] = epoch(DAY, '09:31')
            return value

        now = epoch(DAY, '09:30')
        chart = Chart(lambda kind, params: {'http': 202} if kind == 'premium' else response(kind, params))
        history.intraday(self.db, chart, now)
        history.intraday(self.db, Chart(reply), now + 60)
        self.assertEqual(self.data('premium')[0][1]['tape'][0][0], now + 60)
        self.assertEqual(self.rows("SELECT minute,status FROM history_queue WHERE kind='premium' ORDER BY minute"),
                         [('09:30', 'FAILED'), ('09:31', 'DONE')])

    def test_slot_outside_session_or_stale_is_not_marked_current(self):
        def reply(kind, params):
            value = response(kind, params)
            if kind == 'smile':
                value['ts'] = '00:00'
            if kind == 'ivwalls':
                value['ts'] = '09:32'
            return value

        history.intraday(self.db, Chart(reply), epoch(DAY, '10:10'))
        self.assertEqual(self.rows("SELECT kind,status FROM history_queue WHERE kind!='premium' ORDER BY kind"),
                         [('ivwalls', 'PARTIAL'), ('smile', 'FAILED')])
        self.assertEqual(self.data('smile'), [])

    def test_retry_limit_survives_daily_reconciliation(self):
        day = date(2024, 2, 1)
        chart = Chart(lambda kind, params: {'http': 502})
        for step in range(4):
            self.clock.return_value = self.now + 86400 * step
            history.backfill(self.db, chart, day, day, 3)
        history.daily(self.db, self.chart, [str(day)])
        self.assertEqual([k for k, _ in self.chart.calls], ['premium'])
        self.assertEqual(self.rows("SELECT attempts,status FROM history_queue WHERE kind='drift'"), [(4, 'FAILED')])

    def test_older_daily_feeds_not_starved_by_many_missing_slots(self):
        first = date(2026, 12, 10)
        history.backfill(self.db, self.chart, first, DAY, 8)
        self.assertTrue(any(p['date'] == str(first) for _, p in self.chart.calls))
        self.assertTrue(any(k in ('smile', 'ivwalls') for k, _ in self.chart.calls))

    def test_rollback_if_second_archive_fails(self):
        day = date(2026, 8, 3)

        def reject_second(db, symbol, kind, raw, now):
            if symbol == 'QQQ' and kind == 'gex':
                raise ValueError('Invalid test data')
            return archive(db, symbol, kind, raw, now)

        with patch('pipeline.trtrade.history_payload.archive', side_effect=reject_second):
            result = history.backfill(self.db, self.chart, day, day, 4)
        self.assertEqual(result['failed'], 1)
        self.assertEqual([s for s, _ in self.data('gex')], ['ES'])
        self.assertEqual([s for s, _ in self.data('spot')], ['ES'])
        self.assertEqual(self.rows("SELECT count(*) FROM archive_bounds WHERE symbol='NQ'"), [(0,)])

    def test_intraday_pending_never_becomes_history_before_close(self):
        self.clock.return_value = epoch(DAY, '10:00')
        history.intraday(self.db, Chart(lambda k, p: {'http': 502}), self.clock.return_value)
        self.clock.return_value += 300
        self.assertEqual(history.backfill(self.db, self.chart, DAY, DAY, 8)['requests'], 0)
        self.assertFalse(self.chart.calls)

    def test_off_grid_gex_retains_actual_minutes_without_inventing_resolution(self):
        day = date(2026, 9, 1)

        def reply(kind, params):
            value = response(kind, params)
            if kind == 'gexday':
                value['slices'].append(['09:31', {'652': [4]}])
            return value

        result = history.backfill(self.db, Chart(reply), day, day, 8)
        self.assertEqual(result['partial'], 2)
        self.assertEqual(len(self.data('spot')), 3)
        self.assertEqual([(s, data['slices'][1][0], data.get('resolution')) for s, data in self.data('gex')],
                         [('ES', '09:31', None), ('NQ', '09:31', None), ('QQQ', '09:31', None)])

    def test_queue_uses_actual_clock_for_retried_intraday_slots(self):
        now = epoch(DAY, '10:05')
        report = history.intraday(self.db, Chart(lambda k, p: {'http': 502}), now)
        self.assertEqual(report['pending'], 2)
        same = history.intraday(self.db, self.chart, now + 1)
        self.assertEqual((same['requests'], same['pending']), (0, 2))
        self.assertEqual(history.intraday(self.db, self.chart, now + 61)['done'], 3)

    def test_empty_and_missing_days_are_terminal_without_inventing_data(self):
        day = date(2026, 8, 3)

        def reply(kind, params):
            if kind == 'gexday':
                return dict(ticker=params['ticker'], date=params['date'], spot=[], slices=[])
            return {'http': 404}

        result = history.backfill(self.db, Chart(reply), day, day, 4)
        self.assertEqual((result['empty'], result['pending']), (4, 0))
        self.assertEqual(self.rows('SELECT count(*) FROM archive'), [(0,)])
        self.assertEqual(history.backfill(self.db, self.chart, day, day, 4)['requests'], 0)

    def test_invalid_date_ticker_timestamp_fail_without_partial_uw(self):
        def reply(kind, params):
            value = response(kind, params)
            if kind == 'dark':
                value['prints'][0][0] -= 86400
            elif kind == 'drift':
                value['day'] = '2026-12-10'
            elif kind == 'gexday':
                value['ticker'] = 'OTHER'
            elif kind == 'premium':
                value['tape'][0][0] = epoch(DAY, '12:00') + 86400
            else:
                value['ts'] = '24:00'
            return value

        result = history.daily(self.db, Chart(reply), [str(DAY)])
        self.assertGreaterEqual(result['failed'], 5)
        self.assertEqual(self.rows('SELECT count(*) FROM archive'), [(0,)])
        self.assertNotIn('OTHER', str(result))
