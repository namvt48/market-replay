"""Xuất ảnh chụp của collector theo ngày New York, không suy thời điểm từ lần thu."""
import hashlib
import math
import re
import sqlite3
import zlib
from collections.abc import Iterator
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from itertools import groupby
from pathlib import Path

from .archive_tape import DECODER, SPACE, canonical, event
from .store import FEEDS, NY

MAX_DAY = 32 << 20  # Cùng giới hạn với serveFlowDay.
MAX_PART = 24 << 20
MAX_PAYLOAD = 96 << 20  # Giới hạn của chart.js cho một bản tin đầy đủ.
TAPE = {'big': 8, 'ticks': 4, 'heat': 3}
WINDOW = timedelta(days=44)  # Tính cả ngày cuối.
Stamp = int | Decimal
Bounds = tuple[Stamp, Stamp]


def decompress(payload: bytes, limit: int) -> bytes:
    if not isinstance(payload, bytes) or limit <= 0:
        raise ValueError('Payload thiếu hoặc quá giới hạn')
    stream = zlib.decompressobj()
    try:
        raw = stream.decompress(payload, limit + 1)
    except zlib.error as exc:
        raise ValueError('Payload zlib hỏng') from exc
    if len(raw) > limit or not stream.eof or stream.unused_data:
        raise ValueError('Payload zlib quá lớn, thiếu hoặc thừa dữ liệu')
    return raw


def _minute(day: date, clock: str) -> int:
    if not re.fullmatch(r'[0-2][0-9]:[0-5][0-9]', clock):
        raise ValueError('Sai nhãn phút NY')
    local = datetime.fromisoformat(f'{day}T{clock}').replace(tzinfo=NY)
    ts = int(local.timestamp())
    if datetime.fromtimestamp(ts, NY) != local:
        raise ValueError('Phút NY không tồn tại')
    return ts


def _available(value: str) -> int:
    stamp = datetime.fromisoformat(value)
    if stamp.tzinfo is None:
        raise ValueError('Thiếu múi giờ Levels')
    return math.ceil(stamp.timestamp())


def _option_stamp(day: date, key: str, row: list) -> Stamp:
    if not isinstance(row, list) or len(row) != (4 if key == 'premium' else 2):
        raise ValueError('Sai cấu trúc options')
    if key != 'gex' and (any(type(v) not in (int, Decimal) for v in row[1:])
                         or row[1] <= 0 or any(v < 0 for v in row[2:])):
        raise ValueError('Sai giá hoặc premium')
    if key == 'premium' and not isinstance(row[0], str):
        ts = event(row[0])
        if datetime.fromtimestamp(int(ts), NY).date() != day or ts % 60:
            raise ValueError('Sai phút premium')
        return ts
    return _minute(day, row[0])


def _bounds(data: dict, symbol: str, key: str, count: int) -> tuple[date, Bounds]:
    kind, _, suffix = key.partition(':')
    if kind in ('drift', 'dark'):
        day = date.fromisoformat(suffix)
        rows = data['rows']
        width = 10 if kind == 'drift' else 11
        if len(rows) != count or any(not isinstance(row, list) or len(row) != width for row in rows):
            raise ValueError('Sai cấu trúc UW')
        stamps = [event(row[0]) for row in rows]
        bounds = min(stamps), max(stamps)
        if any(datetime.fromtimestamp(int(t), NY).date() != day for t in bounds):
            raise ValueError('Sai ngày UW')
        return day, bounds
    if key not in ('smile', 'ivwalls', 'gex', 'levels', 'premium', 'spot'):
        raise ValueError('Sai nguồn snapshot')
    if data['ticker'] != ('SPY' if symbol == 'ES' else 'QQQ'):
        raise ValueError('Sai mã options')
    if key == 'levels':
        version, ticker, trading_day, clock, _ = data['qo1'].split('|', 4)
        if version != 'tr1' or ticker != data['ticker'] or count != 1:
            raise ValueError('Sai Levels')
        day = date.fromisoformat(trading_day)
        _minute(day, clock)
        ts = max(_available(data['spot_ts']), _available(data['generated_at']))
        return day, (ts, ts)
    day = date.fromisoformat(data['date'])
    if key in ('smile', 'ivwalls') and isinstance(data['exps'], list) and len(data['exps']) == count:
        ts = _minute(day, data['ts'])
        return day, (ts, ts)
    if key in ('gex', 'spot', 'premium'):
        field = {'gex': 'slices', 'spot': 'spot', 'premium': 'tape'}[key]
        rows = data[field]
        if not isinstance(rows, list) or len(rows) != count:
            raise ValueError('Sai số dòng options')
        stamps = [_option_stamp(day, key, row) for row in rows]
        if key == 'gex' and 'spot' in data:
            for row in data['spot']:
                _option_stamp(day, 'spot', row)
        return day, (min(stamps), max(stamps))
    raise ValueError('Nguồn hoặc số dòng options sai')


def _prefix(observed: int) -> bytes:
    return b'{"observed":' + str(observed).encode() + b',"data":'


class _Day:
    def __init__(self, folder: Path, day: date, bounds: Bounds):
        self.folder = folder
        self.day = day
        self.lo, self.hi = bounds
        self.part = 0
        self.size = 0
        folder.mkdir(parents=True, exist_ok=True)

    def _path(self, part: int) -> Path:
        suffix = f'.{part}' if part else ''
        return self.folder / f'{self.day}{suffix}.json'

    def append(self, observed: int, bounds: Bounds, data: bytes | bytearray) -> None:
        prefix = _prefix(observed)
        size = len(prefix) + len(data) + 2  # Dấu mở mảng hoặc dấu phẩy, và dấu đóng object.
        if size + 1 > min(MAX_DAY, MAX_PART):
            raise ValueError('Một snapshot hoặc nhóm timestamp vượt giới hạn file trtrade')
        if self.size + size + 1 > min(MAX_DAY, MAX_PART):
            self._close()
            self.part += 1
            self.size = 0
        with self._path(self.part).open('ab') as output:
            output.write((b',' if self.size else b'[') + prefix)
            output.write(data)
            output.write(b'}')
        self.size += size
        self.lo = min(self.lo, bounds[0])
        self.hi = max(self.hi, bounds[1])

    def _close(self) -> None:
        with self._path(self.part).open('ab') as output:
            output.write(b']')

    def finish(self, symbol: str, kind: str, start: date) -> Iterator[str]:
        if self.day < start:
            for i in range(self.part + 1):
                self._path(i).unlink()
            return
        self._close()
        suffix = f',{self.part + 1}' if self.part else ''
        yield f'["{symbol}","{kind}","{self.day}",{self.lo},{self.hi}{suffix}]'


def _records(db: sqlite3.Connection, symbol: str, cutoff: int):
    # Không đưa BLOB vào bộ sort của SQLite. Kho cũ không có archive_bounds vẫn được xác minh.
    indexed = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='archive_bounds'").fetchone()
    if indexed and cutoff:
        return db.execute('''SELECT kind,sha256,observed,count FROM archive
                             LEFT JOIN archive_bounds USING(symbol,kind,sha256)
                             WHERE symbol=? AND (last IS NULL OR last>=?)
                             ORDER BY kind,observed,sha256''', (symbol, cutoff))
    return db.execute('''SELECT kind,sha256,observed,count FROM archive WHERE symbol=?
                         ORDER BY kind,observed,sha256''', (symbol,))


def _payloads(db: sqlite3.Connection, symbol: str, records: Iterator) -> Iterator[tuple[int, int, bytes]]:
    for key, digest, observed, count in records:
        if type(count) is not int or count <= 0:
            raise ValueError('Số dòng snapshot sai')
        payload, = db.execute('SELECT CASE WHEN length(payload)<=? THEN payload END FROM archive '
                              'WHERE symbol=? AND kind=? AND sha256=?',
                              (MAX_PAYLOAD, symbol, key, digest)).fetchone()
        raw = decompress(payload, MAX_PAYLOAD)
        if hashlib.sha256(raw).hexdigest() != digest or type(observed) is not int or observed <= 0:
            raise ValueError('Sai SHA-256 hoặc thời điểm thu snapshot')
        yield observed, count, raw


def _tapes(folder: Path, payloads: Iterator, width: int, cutoff: int):
    # Mỗi nhóm cùng timestamp là bất khả phân; không để reader gộp nhầm hai phần thành một print.
    data = bytearray()
    previous = None
    first = last = capacity = 0
    for lo, hi, observed, body in canonical(folder, payloads, width, cutoff, min(MAX_DAY, MAX_PART)):
        day = datetime.fromtimestamp(int(lo), NY).date()
        if data and (previous != (day, observed) or len(data) + len(body) + 2 > capacity):
            data.extend(b']')
            yield previous[0], previous[1], (first, last), data
            data = bytearray()
        if not data:
            first = lo
            previous = day, observed
            capacity = min(MAX_DAY, MAX_PART) - len(_prefix(observed)) - 3
        data.extend(b',' if data else b'[')
        data.extend(body)
        last = hi
    if data:
        data.extend(b']')
        yield previous[0], previous[1], (first, last), data


def _array_parts(text: str, field: str, capacity: int) -> Iterator[bytes]:
    # Giữ từng chữ số và các trường đi kèm. Chỉ chia mảng độc lập, không chia một snapshot IV.
    pos = SPACE.match(text).end()
    while True:
        name, pos = DECODER.raw_decode(text, SPACE.match(text, pos + 1).end())
        pos = SPACE.match(text, SPACE.match(text, pos).end() + 1).end()
        if name == field:
            break
        _, pos = DECODER.raw_decode(text, pos)
        pos = SPACE.match(text, pos).end()
    prefix = text[:pos + 1].encode()
    end = DECODER.raw_decode(text, pos)[1]
    suffix = text[end - 1:].encode()
    room = capacity - len(prefix) - len(suffix)
    data = bytearray()
    while pos < end - 1:
        start = SPACE.match(text, pos + 1).end()
        row, stop = DECODER.raw_decode(text, start)
        first = row[0]
        pos = SPACE.match(text, stop).end()
        while pos < end - 1:
            row, following = DECODER.raw_decode(text, SPACE.match(text, pos + 1).end())
            if row[0] != first:
                break
            stop = following
            pos = SPACE.match(text, stop).end()
        group = text[start:stop].encode()
        if len(group) > room:
            raise ValueError('Một nhóm options vượt giới hạn file trtrade')
        if data and len(data) + 1 + len(group) > room:
            yield b''.join((prefix, data, suffix))
            data = bytearray()
        if data:
            data.extend(b',')
        data.extend(group)
    yield b''.join((prefix, data, suffix))


def _snapshots(payloads: Iterator, symbol: str, key: str, start: date):
    field = {'gex': 'slices', 'spot': 'spot', 'premium': 'tape', 'dark': 'rows', 'drift': 'rows'}.get(key.partition(':')[0])
    for observed, count, raw in payloads:
        day, bounds = _bounds(DECODER.decode(raw.decode()), symbol, key, count)
        if day < start:
            continue
        capacity = min(MAX_DAY, MAX_PART) - len(_prefix(observed)) - 3
        if field and len(raw) > capacity:
            for part in _array_parts(raw.decode(), field, capacity):
                yield day, observed, bounds, part
        else:
            yield day, observed, bounds, raw


def _export_symbol(db: sqlite3.Connection, folder: Path, symbol: str, tail: int, full: bool) -> Iterator[str]:
    start = date.min if full else datetime.fromtimestamp(tail, NY).date() - WINDOW
    cutoff = 0 if full else int(datetime.combine(start, time(), NY).timestamp())
    periods: dict[tuple[str, date], _Day] = {}
    for key, records in groupby(_records(db, symbol, cutoff), lambda r: r[0]):
        payloads = _payloads(db, symbol, records)
        kind = key.partition(':')[0]
        batches = (_tapes(folder, payloads, TAPE[key], cutoff) if key in TAPE
                   else _snapshots(payloads, symbol, key, start))
        for day, observed, bounds, data in batches:
            if not full:
                start = max(start, day - WINDOW)
                if day < start:
                    continue
            if (kind, day) not in periods:
                periods[kind, day] = _Day(folder / symbol / kind, day, bounds)
            periods[kind, day].append(observed, bounds, data)
    for (kind, _), period in sorted(periods.items()):
        yield from period.finish(symbol, kind, start)


def write_snapshots(db: sqlite3.Connection, folder: Path, tails: dict[str, int], *, full: bool = False) -> None:
    if not tails.keys() <= FEEDS.keys():
        raise ValueError('Sai mã trtrade')
    folder.mkdir()
    with (folder / 'index.json').open('x') as index:
        index.write('[')
        sep = ''
        try:
            for symbol in sorted(FEEDS if full else tails):
                for entry in _export_symbol(db, folder, symbol, tails.get(symbol, 0), full):
                    index.write(sep + entry)
                    sep = ','
        except (KeyError, TypeError, AttributeError, ArithmeticError, RecursionError) as exc:
            raise ValueError('Snapshot trtrade không hợp lệ') from exc
        index.write(']')
