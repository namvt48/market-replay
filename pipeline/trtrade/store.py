"""Hợp nhất từng phút đã đóng. Bản sửa và các ảnh chụp quan sát được giữ riêng."""
import hashlib
import json
import re
import sqlite3
import zlib
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from zoneinfo import ZoneInfo

NY = ZoneInfo('America/New_York')
FEEDS = {'NQ': 'cme|NQ', 'ES': 'cme|ES', 'QQQ': 'etf|QQQ'}
SCALE = {'NQ': 4, 'ES': 4, 'QQQ': 100}


def database(path: Path) -> sqlite3.Connection:
    db = sqlite3.connect(path, timeout=5)
    db.executescript('''
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS minutes(
            symbol TEXT, t INTEGER, o INTEGER, h INTEGER, l INTEGER, c INTEGER,
            v INTEGER, delta INTEGER, ladder BLOB, observed INTEGER,
            PRIMARY KEY(symbol,t)) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS prior AS SELECT * FROM minutes WHERE 0;
        CREATE TRIGGER IF NOT EXISTS keep_prior BEFORE UPDATE ON minutes BEGIN
            INSERT INTO prior VALUES(OLD.symbol,OLD.t,OLD.o,OLD.h,OLD.l,OLD.c,
                OLD.v,OLD.delta,OLD.ladder,OLD.observed);
        END;
        CREATE TABLE IF NOT EXISTS archive(
            symbol TEXT, kind TEXT, sha256 TEXT, observed INTEGER, count INTEGER, payload BLOB,
            PRIMARY KEY(symbol,kind,sha256)) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS receipt(symbol TEXT PRIMARY KEY, observed INTEGER, tail INTEGER);
        CREATE TABLE IF NOT EXISTS archive_bounds(
            symbol TEXT, kind TEXT, sha256 TEXT, first INTEGER, last INTEGER,
            PRIMARY KEY(symbol,kind,sha256)) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS archive_time ON archive_bounds(symbol,kind,last);
        CREATE TABLE IF NOT EXISTS tick_checkpoint(
            symbol TEXT PRIMARY KEY, floor TEXT, anchor TEXT, cursor TEXT, state TEXT, observed INTEGER);
    ''')
    return db


def price(value, scale: int) -> int:
    if type(value) not in (int, Decimal):
        raise ValueError('Kiểu giá sai')
    tick = value * scale
    if not 0 < tick < 2**31 or tick != int(tick):
        raise ValueError('Giá lệch tick')
    return int(tick)


def bars(symbol: str, data: dict, now: int) -> dict[int, tuple]:
    scale = SCALE[symbol]
    if data['feed'] != FEEDS[symbol] or data['tick'] != Decimal(1) / scale:
        raise ValueError('Sai feed hoặc tick')
    result = {}
    previous = 0
    for t, o, h, low, c, v, delta in data['ohlc']:
        if type(t) is not int or t <= previous or t % 60 or t > now:
            raise ValueError('Sai lưới hoặc thứ tự M1')
        previous = t
        if t + 60 > now:
            continue
        op, hi, lo, close = (price(p, scale) for p in (o, h, low, c))
        if not lo <= min(op, close) <= max(op, close) <= hi:
            raise ValueError('Sai biên nến')
        if type(v) is not int or not 0 <= v < 2**32 or type(delta) is not int or abs(delta) > v:
            raise ValueError('Volume hoặc Delta sai')
        result[t] = (op, hi, lo, close, v, delta)
    if not result and data.get('full', True):
        raise ValueError('Không có M1 đã đóng')
    return result


def ladder(cells: dict, bar: tuple, scale: int) -> bytes:
    op, hi, lo, close, volume, delta = bar
    levels = []
    total = diff = 0
    for key, (bid, ask) in cells.items():
        tick = price(Decimal(key), scale)
        if type(bid) is not int or type(ask) is not int or min(bid, ask) < 0:
            raise ValueError('Sai Bid/Ask')
        if bid or ask:
            levels.append((tick, bid, ask))
            total += bid + ask
            diff += ask - bid
    levels.sort()
    ticks = {cell[0] for cell in levels}
    if (not levels or len(ticks) != len(levels) or levels[0][0] != lo or levels[-1][0] != hi
            or op not in ticks or close not in ticks or (total, diff) != (volume, delta)):
        raise ValueError('Lệch OHLCV hoặc Delta')
    return zlib.compress(json.dumps(levels, separators=(',', ':')).encode(), 1)


def footprints(symbol: str, rows: dict, data: dict, now: int) -> tuple[dict, int]:
    mapped = {}
    rejected = 0
    previous = 0
    for t, cells in data['flow']:
        if type(t) is not int or t <= previous or t % 60 or not isinstance(cells, dict):
            raise ValueError('Sai timestamp Footprint')
        previous = t
        if t + 60 > now:
            continue
        if t not in rows:
            raise ValueError('Footprint không có nến')
        try:
            mapped[t] = ladder(cells, rows[t], SCALE[symbol])
        except (ValueError, ArithmeticError, TypeError):
            rejected += 1
    return mapped, rejected


UPSERT = '''
    INSERT INTO minutes VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(symbol,t) DO UPDATE SET
        o=excluded.o,h=excluded.h,l=excluded.l,c=excluded.c,v=excluded.v,delta=excluded.delta,
        ladder=CASE WHEN (o,h,l,c,v,delta)=(excluded.o,excluded.h,excluded.l,excluded.c,excluded.v,excluded.delta)
                    THEN coalesce(excluded.ladder,ladder) ELSE excluded.ladder END,
        observed=excluded.observed
    WHERE excluded.observed>=observed AND (
        (o,h,l,c,v,delta)!=(excluded.o,excluded.h,excluded.l,excluded.c,excluded.v,excluded.delta)
        OR (excluded.ladder IS NOT NULL AND excluded.ladder IS NOT ladder))
'''


def archive(db: sqlite3.Connection, symbol: str, kind: str, raw: str, now: int) -> int:
    from .snapshots import DECODER, _bounds
    if symbol not in FEEDS or type(now) is not int or now <= 0:
        raise ValueError('Sai nguồn hoặc thời điểm thu')
    value = DECODER.decode(raw)
    if kind in ('ticks', 'big', 'heat'):
        size = {'ticks': 4, 'big': 8, 'heat': 3}[kind]
        if not isinstance(value, list) or not all(isinstance(r, list) and len(r) == size for r in value):
            raise ValueError('Sai cấu trúc tape')
        count = len(value)
        if not count or any(type(r[0]) not in (int, Decimal) or not 0 < r[0] < 2**32 for r in value):
            raise ValueError('Sai mốc tape')
        if kind == 'ticks':
            for _, px, qty, side in value:
                if type(px) not in (int, Decimal) or not 0 < px < 2**31:
                    raise ValueError('Giá giao dịch sai')
                if type(qty) is not int or not 0 < qty < 2**32 or type(side) is not int or side not in (0, 1):
                    raise ValueError('Sai khối lượng hoặc phía giao dịch')
        bounds = min(r[0] for r in value), max(r[0] for r in value)
    elif kind in ('levels', 'gex', 'smile', 'ivwalls', 'spot', 'premium'):
        if value.get('ticker') != ('SPY' if symbol == 'ES' else 'QQQ'):
            raise ValueError('Sai mã options')
        if kind == 'levels':
            count = int(bool(value['qo1'] and value['generated_at']))
        else:
            field = {'gex': 'slices', 'spot': 'spot', 'premium': 'tape'}.get(kind, 'exps')
            count = len(value[field])
    elif re.fullmatch(r'(drift|dark):\d{4}-\d\d-\d\d', kind):
        rows = value['rows']
        size = 10 if kind.startswith('drift:') else 11
        if not isinstance(rows, list) or not all(isinstance(row, list) and len(row) == size
                                                 and type(row[0]) in (int, Decimal) for row in rows):
            raise ValueError('Sai cấu trúc QQQ')
        count = len(rows)
    else:
        raise ValueError('Sai nguồn snapshot')
    if not count:
        raise ValueError('Ảnh chụp rỗng')
    if kind not in ('ticks', 'big', 'heat'):
        _, bounds = _bounds(value, symbol, kind, count)
    payload = raw.encode()
    digest = hashlib.sha256(payload).hexdigest()
    identity = (symbol, kind, digest)
    if not db.execute('SELECT 1 FROM archive WHERE symbol=? AND kind=? AND sha256=?', identity).fetchone():
        db.execute('INSERT INTO archive VALUES (?,?,?,?,?,?)',
                   (*identity, now, count, zlib.compress(payload, 3)))
    db.execute('INSERT OR IGNORE INTO archive_bounds VALUES (?,?,?,?,?)',
               (*identity, int(bounds[0]), int(bounds[1])))
    return count


def ingest(db: sqlite3.Connection, symbol: str, raw: str, now: int) -> dict:
    return ingest_frame(db, symbol, json.loads(raw, parse_float=Decimal), now)


def ingest_frame(db: sqlite3.Connection, symbol: str, data: dict, now: int) -> dict:
    rows = bars(symbol, data, now)
    flow, rejected = footprints(symbol, rows, data, now)
    first, last = next(iter(rows), None), next(reversed(rows), None)
    previous = db.execute('SELECT tail FROM receipt WHERE symbol=?', (symbol,)).fetchone() if rows else None
    if previous and last < previous[0] and not data.get('stream'):
        raise ValueError('Nguồn lùi so với lần trước')
    report = dict(first=first, last=last, bars=len(rows), footprint=len(flow), rejected=rejected,
                  tail_matched=last in flow, disconnected=bool(previous and first > previous[0] + 60),
                  positive_volume=sum(r[4] > 0 for r in rows.values()), snapshots={}, invalid=[])
    with db:
        before = db.total_changes
        db.executemany(UPSERT, ((symbol, t, *bar, flow.get(t), now) for t, bar in rows.items()))
        report['writes_including_prior'] = db.total_changes - before
        for kind, payload in data['archives'].items():
            try:
                report['snapshots'][kind] = archive(db, symbol, kind, payload, now)
            except (KeyError, TypeError, ValueError, AttributeError):
                report['invalid'].append(kind)
        if (not data.get('stream') and data.get('full', True) and not rejected
                and not report['invalid'] and (symbol == 'QQQ' or last in flow)):
            db.execute('INSERT OR REPLACE INTO receipt VALUES(?,?,?)', (symbol, now, last))
    return report


def coverage(db: sqlite3.Connection) -> dict:
    result = {}
    for symbol in FEEDS:
        bounds = db.execute('''SELECT min(t),max(t),count(*),min(t) FILTER(WHERE ladder IS NOT NULL),
            max(t) FILTER(WHERE ladder IS NOT NULL),count(ladder) FROM minutes WHERE symbol=?''', (symbol,)).fetchone()
        if not bounds[2]:
            continue
        gaps = db.execute('''SELECT t,following FROM (SELECT t,lead(t) OVER(ORDER BY t) AS following
            FROM minutes WHERE symbol=?) WHERE following > t+60 ORDER BY t DESC LIMIT 20''', (symbol,)).fetchall()
        result[symbol] = dict(zip(('first', 'last', 'minutes', 'flow_first', 'flow_last', 'flow_minutes'), bounds),
                              recent_breaks_including_closures=gaps)
    return result


def history_days(db: sqlite3.Connection, symbol: str, now: int) -> int:
    row = db.execute('SELECT observed, tail FROM receipt WHERE symbol=?', (symbol,)).fetchone()
    # Dùng All lần đầu, khi lỡ phiên hoặc đối soát cuối tuần. Mặc định chồng hai phiên.
    if not row or now - min(row) > 36 * 3600 or datetime.fromtimestamp(now, NY).weekday() == 4:
        return 0
    return 2
