"""Đồng bộ bản gốc và cửa sổ phát lại trtrade trong cùng một revision."""
import fcntl
import json
import re
import sqlite3
import tempfile
from collections.abc import Iterator
from contextlib import ExitStack, closing
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path

from pipeline.trtrade.store import FEEDS, NY

from . import sources, store
from .pull import Cache, materialize, select

ROOT = Path.home() / '.local/state/market-replay/trtrade'
_REQUIRED = {'minutes', 'archive', 'prior', 'receipt'}
_OPTIONAL = {'archive_bounds', 'tick_checkpoint', 'history_queue', 'market_calendar'}
_ECON = re.compile(r'econ/(?:economic_events|forexfactory-\d{8}-\d{8}|usd-weekly)\.jsonl')
_TAPES = {'big', 'heat', 'ticks'}
_OPTIONS = {'levels', 'smile', 'gex', 'ivwalls', 'premium', 'spot', 'dark', 'drift'}
_KINDS = _TAPES | _OPTIONS
_INDEX = 'trtrade/index.json'
_COVERAGE = 'trtrade/coverage.json'
_META = 'meta/symbols.json'


def _parts(db: sqlite3.Connection, work: Path, metadata: Path) -> Iterator[tuple[str, bytes]]:
    from pipeline.trtrade.publish import export
    view = work / 'data'
    view.mkdir()
    # Cửa sổ current luân phiên sau 45 ngày, không phải toàn bộ lịch sử.
    export(db, view, work, metadata, full=True)
    yield _META, (view / _META).read_bytes()
    # Chỉ lấy kết quả đã xác minh từ exporter, không duyệt lịch riêng trong thư mục collector.
    for path in sorted((view / 'econ').glob('*.jsonl')):
        key = path.relative_to(view).as_posix()
        if not _ECON.fullmatch(key):
            raise ValueError(f'Sai tên lịch: {key}')
        yield key, sources.no_links(path).read_bytes()
    for path in sorted((work / 'bars').glob('*/*/1m.rbr')):
        yield path.relative_to(work).as_posix(), path.read_bytes()
    for path in sorted((view / 'flow').glob('*/*/*.json')):
        yield path.relative_to(view).as_posix(), path.read_bytes()
    index = (view / _INDEX).read_bytes()
    for row in _index(index):
        for key in _keys(row):
            yield key, (view / key).read_bytes()
    yield _INDEX, index
    yield _COVERAGE, (view / _COVERAGE).read_bytes()


def sync(root: Path, metadata: Path) -> str:
    """Giữ khóa của collector; không bao giờ tải journal hoặc profile trình duyệt."""
    path = root / 'market.sqlite3'
    sources.no_links(metadata)
    with ExitStack() as locks, tempfile.TemporaryDirectory() as tmp:
        # Stream giữ kết nối SQLite giữa các lần ghi, kể cả lúc WAL rỗng.
        for name in ('.stream.lock', '.lock'):
            lock = locks.enter_context(sources.no_links(root / name).open('a'))
            fcntl.flock(lock, fcntl.LOCK_SH | fcntl.LOCK_NB)
        before = sources.stamp(path)
        with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)) as db:
            db.execute('PRAGMA query_only=ON')
            db.execute('PRAGMA trusted_schema=OFF')
            db.execute('BEGIN')
            tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if not _REQUIRED <= tables <= _REQUIRED | _OPTIONAL:
                raise ValueError('Schema trtrade không hợp lệ; không công bố')

            def stream() -> Iterator[tuple[str, bytes]]:
                yield from _parts(db, Path(tmp), metadata)
                yield from sources.chunks(path, 'raw', before)

            return store.push('trtrade', stream(), replace_prefixes=('raw/', 'econ/'))


def _index(raw: bytes) -> Iterator[list]:
    rows = json.loads(raw, parse_float=Decimal)
    if not isinstance(rows, list):
        raise ValueError('Thiếu danh sách snapshot')
    seen = set()
    for row in rows:
        if not isinstance(row, list) or len(row) not in (5, 6):
            raise ValueError('Sai index trtrade')
        symbol, kind, day, first, last = row[:5]
        if (symbol not in FEEDS or kind not in _KINDS or not isinstance(day, str)
                or date.fromisoformat(day).isoformat() != day or (symbol, kind, day) in seen
                or any(type(stamp) not in (int, Decimal) for stamp in (first, last)) or not 0 < first <= last < 2**32
                or len(row) == 6 and (type(row[5]) is not int or not 1 <= row[5] <= 100_000)):
            raise ValueError('Partition trtrade không hợp lệ hoặc bị trùng')
        seen.add((symbol, kind, day))
        yield row


def _keys(row: list) -> Iterator[str]:
    prefix = f'trtrade/{row[0]}/{row[1]}/{row[2]}'
    yield prefix + '.json'
    if len(row) == 6:
        for part in range(1, row[5]):
            yield f'{prefix}.{part}.json'


def _days(start: str, end: str) -> tuple[str, str]:
    # Nến và ladder chia theo UTC; tape chia tại 00:00 NY, coverage futures tại 18:00 NY.
    first = datetime.fromisoformat(start + '-01').replace(tzinfo=UTC)
    month = datetime.fromisoformat(end + '-01').replace(tzinfo=UTC)
    following = (month + timedelta(days=32)).replace(day=1)
    left = first.astimezone(NY)
    right = (following - timedelta(seconds=1)).astimezone(NY)
    return left.date().isoformat(), right.date().isoformat()


def _wanted(symbol: str, kind: str, symbols: set[str]) -> bool:
    # Một số chỉ báo NQ đọc QQQ theo ngày ngay cả khi không có nến QQQ trong tháng.
    return symbol in symbols or (symbol == 'QQQ' and 'NQ' in symbols and kind in _OPTIONS)


def select_view(files: store.Catalog, symbols: set[str], start: str, end: str) -> store.Catalog:
    if not symbols or not symbols <= FEEDS.keys() or start > end:
        raise ValueError('Mã hoặc khoảng tháng trtrade không hợp lệ')
    if not {_INDEX, _COVERAGE, _META} <= files.keys():
        raise ValueError('Thiếu index, coverage hoặc metadata trtrade')
    entries = select(files, symbols, start, end, flow=True)
    entries.update({key: files[key] for key in (_INDEX, _COVERAGE, _META)})
    first, last = _days(start, end)
    for key, entry in files.items():
        if _ECON.fullmatch(key):
            entries[key] = entry
            continue
        match = re.fullmatch(r'bars/(NQ|ES|QQQ)/(\d{4}-\d{2})/1m\.rbr', key)
        if match and match[1] in symbols and start <= match[2] <= end:
            entries[key] = entry
        match = re.fullmatch(r'trtrade/(NQ|ES|QQQ)/([a-z]+)/(\d{4}-\d\d-\d\d)(?:\.[1-9]\d*)?\.json', key)
        if (match and match[2] in _KINDS and _wanted(match[1], match[2], symbols)
                and first <= match[3] <= last):
            entries[key] = entry
    return entries


def _snapshot_files(cache: Cache, entries: store.Catalog, stage: Path, symbols: set[str], start: str, end: str) -> None:
    first, last = _days(start, end)
    output = []
    for row in _index(cache.read(entries[_INDEX])):
        symbol, kind, day = row[:3]
        if not _wanted(symbol, kind, symbols) or not first <= day <= last:
            continue
        for key in _keys(row):
            if key not in entries:
                raise ValueError(f'Thiếu phần snapshot {key}')
            path = stage / key
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(cache.read(entries[key]))
        # Giữ toàn bộ phần lẻ của thời điểm trade mà không ép Decimal qua float.
        fields = [json.dumps(value) for value in row[:3]] + [str(value) for value in row[3:]]
        output.append('[' + ','.join(fields) + ']')
    (stage / _INDEX).write_text('[' + ','.join(output) + ']')


def _coverage_rows(coverage: dict, stage: Path, symbols: set[str], start: str, end: str) -> Iterator[dict]:
    first, last = _days(start, end)
    sessions = {symbol: json.loads((stage / 'bin' / f'{symbol}.1m.idx').read_bytes()) for symbol in symbols}
    clipped = set()
    for row in coverage['rows']:
        symbol, day, kind = row['symbol'], row['day'], row['kind']
        if not _wanted(symbol, 'premium' if kind == 'premstrike' else kind, symbols):
            continue
        if kind in _OPTIONS or kind == 'premstrike':
            if first <= day <= last:
                yield row
            continue
        if day not in sessions[symbol]:
            continue
        size = sessions[symbol][day]['count']
        if kind == 'ohlc' and row['matched'] != size:
            clipped.add((symbol, day))
        if (symbol, day) in clipped or (kind != 'ohlc' and row['total'] not in (size, None)):
            # Không dùng tỷ lệ của cả phiên khi cửa sổ UTC chỉ chứa một phần phiên.
            yield dict(row, status='PARTIAL', matched=size if kind == 'ohlc' else None, total=None,
                       detail='UTC window cuts this session; full-session counts excluded')
        else:
            yield row


def restore_view(cache: Cache, entries: store.Catalog, stage: Path, start: str, end: str) -> None:
    materialize(cache, {k: v for k, v in entries.items() if not k.startswith('trtrade/')}, stage)
    records = json.loads((stage / _META).read_bytes())
    if any(r.get('marketSource') != 'trtrade' for r in records):
        raise ValueError('Sai nguồn metadata trtrade')
    symbols = {r['symbol'] for r in records}
    (stage / 'trtrade').mkdir()
    _snapshot_files(cache, entries, stage, symbols, start, end)
    coverage = json.loads(cache.read(entries[_COVERAGE]))
    if not isinstance(coverage, dict) or coverage.get('version') != 1 or not isinstance(coverage.get('rows'), list):
        raise ValueError('Coverage trtrade không hợp lệ')
    rows = list(_coverage_rows(coverage, stage, symbols, start, end))
    (stage / _COVERAGE).write_text(json.dumps({'version': 1, 'rows': rows}, separators=(',', ':'), ensure_ascii=False))
    from pipeline.trtrade.publish import _contents
    (stage / '.trtrade').write_text(json.dumps(_contents(stage)))
