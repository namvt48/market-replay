import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

from .news import capture, export_news
from .store import NY, database


class CalendarTest(unittest.TestCase):
    def test_revised_week_and_no_duplicate_base_events(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            db = database(root / 'market.sqlite3')
            self.addCleanup(db.close)
            now = int(datetime(2026, 12, 26, 5, tzinfo=NY).timestamp())
            row = dict(country='USD', date='2026-12-22T10:00:00-05:00', impact='High', title='GDP',
                       forecast='3%', previous='2%', actual='surprise')
            initial = json.dumps([row, dict(row, country='JPY')]).encode()
            self.assertEqual(capture(db, initial, now)['events'], 1)
            updated = dict(row, date='2026-12-22T11:00:00-05:00')
            capture(db, json.dumps([updated]).encode(), now + 1)
            with self.assertRaises(ValueError):
                capture(db, initial, now + 86400 * 8)
            self.assertEqual(db.execute('SELECT count(*) FROM market_calendar').fetchone()[0], 2)
            target = root / 'current'
            target.mkdir()
            export_news(db, root / 'base', target)
            record = json.loads((target / 'econ/usd-weekly.jsonl').read_bytes())
            self.assertNotIn('actual', record)
            self.assertEqual(record['ts'], int(datetime.fromisoformat(updated['date']).timestamp()))
            base = root / 'base'
            base.mkdir()
            (base / 'economic_events.jsonl').write_text(json.dumps(dict(record, id='first')) + '\n')
            (root / 'second').mkdir()
            export_news(db, base, root / 'second')
            self.assertFalse((root / 'second/econ/usd-weekly.jsonl').exists())
            self.assertEqual(json.loads((root / 'second/econ/economic_events.jsonl').read_text())['id'], 'first')
