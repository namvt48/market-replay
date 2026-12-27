"""Lịch USD được công bố theo tuần; không suy ra actual từ forecast."""
import hashlib
import json
import re
import shutil
import sqlite3
import time
from contextlib import closing
from datetime import date, datetime, timedelta
from http.client import HTTPException, HTTPSConnection
from pathlib import Path

from .store import NY

HOST = 'nfs.faireconomy.media'
PATH = '/ff_calendar_thisweek.json'
LIMIT = 1 << 20


def _sunday(day: date) -> date:
    return day - timedelta(days=(day.weekday() + 1) % 7)


def _events(raw: bytes, week: date) -> list[dict]:
    if len(raw) > LIMIT:
        raise ValueError('Lịch vượt giới hạn')
    rows = json.loads(raw)
    if not isinstance(rows, list):
        raise ValueError('Sai định dạng lịch')
    events = {}
    for row in rows:
        if row['country'] != 'USD':
            continue
        stamp = datetime.fromisoformat(row['date'])
        if stamp.tzinfo is None or _sunday(stamp.astimezone(NY).date()) != week:
            raise ValueError('Lịch không thuộc tuần hiện tại')
        ts, title = int(stamp.timestamp()), row['title'].strip()
        importance = {'Holiday': 'none', 'Low': 'low', 'Medium': 'medium', 'High': 'high'}[row['impact']]
        key = 'weekly:' + hashlib.sha256(f'USD:{ts}:{title}'.encode()).hexdigest()
        if not title or len(title) > 512 or key in events:
            raise ValueError('Sự kiện rỗng hoặc trùng')
        event = dict(id=key, ts=ts, country='US', currency='USD', title=title, importance=importance,
                     source='forexfactory-weekly')
        for field in ('forecast', 'previous'):
            if row.get(field):
                if not isinstance(row[field], str) or len(row[field]) > 128:
                    raise ValueError('Sai forecast/previous')
                event[field] = row[field]
        events[key] = event
    if not events:
        raise ValueError('Lịch không có USD')
    return sorted(events.values(), key=lambda event: (event['ts'], event['id']))


def capture(db: sqlite3.Connection, raw: bytes, now: int) -> dict:
    week = _sunday(datetime.fromtimestamp(now, NY).date())
    rows = _events(raw, week)
    digest = hashlib.sha256(raw).hexdigest()
    with db:
        db.execute('''CREATE TABLE IF NOT EXISTS market_calendar(
            week TEXT, observed INTEGER, sha256 TEXT, payload BLOB, PRIMARY KEY(week,observed)) WITHOUT ROWID''')
        last = db.execute('SELECT sha256 FROM market_calendar WHERE week=? ORDER BY observed DESC LIMIT 1',
                          (str(week),)).fetchone()
        if last != (digest,):
            db.execute('INSERT INTO market_calendar VALUES (?,?,?,?)', (str(week), now, digest, raw))
    return dict(week=str(week), events=len(rows), sha256=digest, source=HOST + PATH, actual=False)


def refresh(db: sqlite3.Connection, report: dict) -> None:
    try:
        with closing(HTTPSConnection(HOST, timeout=12)) as client:
            client.request('GET', PATH)
            response = client.getresponse()
            if response.status != 200:
                raise ValueError('HTTP lịch không thành công')
            report['calendar'] = capture(db, response.read(LIMIT + 1), int(time.time()))
    except (OSError, HTTPException, KeyError, AttributeError, TypeError, ValueError) as exc:
        report['warnings'].append('Không cập nhật được lịch USD: ' + type(exc).__name__)


def _base(source: Path, target: Path) -> int:
    tail = 0
    if source.is_symlink():
        raise ValueError('Không đọc liên kết lịch')
    for file in sorted(source.glob('*.jsonl')):
        if not re.fullmatch(r'(?:economic_events|forexfactory-\d{8}-\d{8})\.jsonl', file.name):
            continue
        if file.is_symlink() or not file.is_file():
            raise ValueError('Cần file lịch thường')
        target.mkdir(exist_ok=True)
        dest = target / file.name
        shutil.copyfile(file, dest)
        with dest.open('rb') as stream:
            for line in stream:
                if b'USD' in line:
                    item = json.loads(line)
                    if item.get('currency') == 'USD':
                        tail = max(tail, item['ts'])
    return tail


def export_news(db: sqlite3.Connection, source: Path, stage: Path) -> None:
    folder = stage / 'econ'
    tail = _base(source, folder)
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='market_calendar'").fetchone():
        return
    weeks = db.execute('''SELECT week,sha256,payload FROM market_calendar
        JOIN (SELECT week,max(observed) observed FROM market_calendar GROUP BY week)
        USING(week,observed) ORDER BY week''')
    for week, digest, raw in weeks:
        if hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError('Sai checksum lịch USD')
        events = _events(raw, date.fromisoformat(week))
        fresh = [row for row in events if row['ts'] > tail]
        if fresh:
            folder.mkdir(exist_ok=True)
            with (folder / 'usd-weekly.jsonl').open('a') as output:
                for row in fresh:
                    output.write(json.dumps(row, separators=(',', ':')) + '\n')
