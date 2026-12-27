"""Stream the published Unified snapshot into the player's RBR1 and signed M1 formats."""
import hashlib
import json
import re
import tempfile
from collections import Counter, defaultdict
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from fractions import Fraction
from io import BytesIO
from itertools import batched
from pathlib import Path

import duckdb
import numpy as np

from . import bars, flow, sources

_Part = tuple[str, bytes]
_DB = duckdb.DuckDBPyConnection
_COLUMNS = ('ts', 'o', 'h', 'l', 'c', 'v')


@dataclass(frozen=True)
class _Series:
    symbol: str
    seconds: int
    count: int
    first: int
    last: int
    signed: int
    tick: Fraction

    @property
    def frame(self) -> str:
        # The player reads the sparse five-minute VIX observations from its 1m slot.
        return '5s' if self.seconds == 5 else '1m'


def _metadata(db: _DB, data: Path) -> tuple[list[_Series], bytes]:
    records = bars._metadata(sources.no_links(data / 'meta/symbols.json'))
    series = []
    ranges: dict[str, dict] = {}
    rows = db.execute('''SELECT symbol, seconds, n, first_ts, last_ts, signed_minutes, tick_size
        FROM coverage LEFT JOIN fx_scales USING(symbol) ORDER BY symbol, seconds''').fetchall()
    for symbol, seconds, n, first, last, signed, tick in rows:
        if (symbol not in records or tick is None or tick <= 0 or Fraction(tick) != Fraction(str(records[symbol]['tickSize']))
                or seconds not in ((300,) if symbol == 'VIX' else (5, 60)) or not 0 <= first <= last < 2**32
                or n <= 0 or not 0 <= signed <= n or signed and seconds != 60):
            raise ValueError(f'Invalid Unified coverage or tick: {symbol}/{seconds}')
        item = _Series(symbol, seconds, n, first, last, signed, Fraction(tick))
        frames = ranges.setdefault(symbol, {})
        if item.frame in frames:
            raise ValueError(f'Duplicate Unified series: {symbol}/{seconds}')
        frames[item.frame] = {'from': first, 'to': last}
        series.append(item)
    if (not series or set(ranges) != records.keys() - {'NQTV'}
            or any(frames.keys() != records[s]['ranges'].keys() for s, frames in ranges.items())):
        raise ValueError('Incomplete Unified symbol or timeframe catalog')
    metadata = [{**records[s], 'marketSource': 'unified', 'ranges': frames} for s, frames in ranges.items()]
    return series, json.dumps(metadata, allow_nan=False, separators=(',', ':')).encode()


def _calendar(db: _DB, data: Path) -> Iterator[_Part]:
    # Only the pinned player shards, never other files found under data/econ.
    base = db.execute('''SELECT DISTINCT origin, sha256 FROM econ_events
        WHERE origin <> 'market_calendar' ORDER BY origin''').fetchall()
    if not base:
        raise ValueError('Missing Unified calendar')
    months: dict[str, bytearray] = defaultdict(bytearray)
    for name, digest in base:
        if not re.fullmatch(r'(?:economic_events|forexfactory-\d{8}-\d{8})\.jsonl', name):
            raise ValueError(f'Invalid calendar shard: {name}')
        raw = sources.no_links(data / 'econ' / name).read_bytes()
        if hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError(f'Calendar differs from Unified: {name}')
        yield f'econ/{name}', raw
        _split_calendar(raw, months)
    # As in trtrade.news, weekly is a USD schedule, not a source of actuals.
    rows = db.execute('''SELECT id,ts,country,currency,title,importance,source,forecast,previous
        FROM econ_events WHERE origin='market_calendar' AND currency='USD'
        AND ts > (SELECT coalesce(max(ts),0) FROM econ_events WHERE origin<>'market_calendar' AND currency='USD')
        ORDER BY ts,id''').fetchall()
    if rows:
        fields = [col[0] for col in db.description]
        events = ({k: v for k, v in zip(fields, row, strict=True) if v is not None} for row in rows)
        weekly = ''.join(json.dumps(e, separators=(',', ':')) + '\n' for e in events).encode()
        yield 'econ/usd-weekly.jsonl', weekly
        _split_calendar(weekly, months)
    for month, content in sorted(months.items()):
        yield f'econ-month/{month}.jsonl', bytes(content)


def _split_calendar(raw: bytes, months: dict[str, bytearray]) -> None:
    # Giữ nguyên văn bản gốc và độ chính xác các trường khi tách theo UTC.
    for line in BytesIO(raw):
        if not line.strip() or line.lstrip().startswith(b'#'):
            continue
        event = json.loads(line)
        stamp = event.get('ts') if isinstance(event, dict) else None
        if type(stamp) is not int or not 0 <= stamp < 2**32:
            raise ValueError('Invalid calendar timestamp')
        month = datetime.fromtimestamp(stamp, UTC).strftime('%Y-%m')
        months[month].extend(line)
        if not line.endswith(b'\n'):
            months[month].append(10)


def _columns(db: _DB, item: _Series, lo: int, hi: int) -> dict[str, np.ndarray]:
    # Read the integer projections behind unified_ohlcv directly for non-composite
    # series. This also preserves the original scaled FX volume and VIX zero sentinel.
    args = [item.symbol, lo, hi]
    if item.seconds == 60 and item.symbol in flow.INSTRUMENTS:
        sql = '''SELECT ts::UINTEGER ts,o,h,l,c,v::UINTEGER v FROM futures_1m
            WHERE symbol=? AND ts>=? AND ts<? ORDER BY ts'''
    elif item.symbol in ('NQ', 'QQQ'):
        # NQ 5s has a source cutover and excluded sessions; QQQ has sub-cent
        # prices. Cast DECIMAL to nearest player tick; NULL QQQ volume is unknown.
        if item.tick.numerator != 1:
            raise ValueError(f'Unsupported Unified tick: {item.tick}')
        sql = '''SELECT ts::UINTEGER ts,(o*$5)::INTEGER o,(h*$5)::INTEGER h,(l*$5)::INTEGER l,(c*$5)::INTEGER c,
            (CASE WHEN symbol='QQQ' THEN coalesce(v,0) ELSE v END)::UINTEGER v FROM bars
            WHERE symbol=$1 AND ts>=$2 AND ts<$3 AND seconds=$4 ORDER BY ts'''
        args.extend((item.seconds, item.tick.denominator))
    else:
        sql = '''SELECT ts::UINTEGER ts,o,h,l,c,v::UINTEGER v FROM fx_bars
            WHERE symbol=? AND ts>=? AND ts<? AND seconds=? ORDER BY ts'''
        args.append(item.seconds)
    try:
        cols = db.execute(sql, args).fetchnumpy()
    except duckdb.ConversionException as exc:
        raise ValueError(f'{item.symbol}/{item.seconds}: value outside RBR1 range') from exc
    if any(np.ma.is_masked(col) or col.dtype != np.dtype('<' + code)
           for col, code in zip(cols.values(), bars._TYPES, strict=True)):
        raise ValueError(f'{item.symbol}: NULL or invalid RBR1 column')
    times, o, h, low, c, _ = cols.values()
    if (np.any(times[1:] <= times[:-1]) or np.any(times % item.seconds)
            or np.any(low > o) or np.any(low > c) or np.any(o > h) or np.any(c > h)):
        raise ValueError(f'{item.symbol}/{item.seconds}: invalid timestamp or OHLC in [{lo},{hi})')
    return cols


def _months(first: int, last: int) -> Iterator[tuple[str, int, int]]:
    start = datetime.fromtimestamp(first, UTC).strftime('%Y-%m')
    end = datetime.fromtimestamp(last, UTC).strftime('%Y-%m')
    return bars._months(start, end)


def _bars(db: _DB, item: _Series) -> Iterator[_Part]:
    count = 0
    last = None
    for window in batched(_months(item.first, item.last), 6 if item.seconds == 5 else 24):
        cols = _columns(db, item, window[0][1], window[-1][2])
        times = cols['ts']
        if not len(times):
            continue
        if not count and times[0] != item.first:
            raise ValueError(f'{item.symbol}/{item.seconds}: wrong first bar')
        last = int(times[-1])
        count += len(times)
        left = 0
        for month, _, hi in window:
            right = int(times.searchsorted(hi))
            if right > left:
                header = bars._HEADER.pack(b'RBR1', 1, 1, right - left, item.tick.numerator, item.tick.denominator, 0)
                raw = b''.join([header, *(cols[name][left:right] for name in _COLUMNS)])
                yield f'bars/{item.symbol}/{month}/{item.frame}.rbr', raw
            left = right
    if (count, last) != (item.count, item.last):
        raise ValueError(f'{item.symbol}/{item.seconds}: incomplete Unified bars ({count}/{item.count})')


# Sort whole triples lexicographically (prices are unique) before encoding.
# Keep 135M+ individual price levels out of the Python object heap.
_DAILY = '''WITH minutes AS (
    SELECT symbol,ts, to_json(list_sort(list([price_ticks,bid,ask]))) ladder,
        ts%60<>0 OR count(DISTINCT price_ticks)<>count(*) OR count(bid)<>count(*) OR count(ask)<>count(*)
        OR min(least(bid,ask))<0 OR min(bid+ask)<=0 AS invalid
    FROM footprint_signed_1m WHERE ts>=? AND ts<? GROUP BY symbol,ts
)
SELECT symbol,ts//86400 AS utc_day,count(*),bool_or(invalid),
    '[' || string_agg('[' || ts || ',' || ladder || ']', ',' ORDER BY ts) || ']'
FROM minutes GROUP BY symbol,utc_day ORDER BY symbol,utc_day'''


def _flow(db: _DB, series: list[_Series]) -> Iterator[_Part]:
    signed = {item.symbol: item for item in series if item.signed}
    if not signed:
        return
    counts: Counter[str] = Counter()
    first = min(item.first for item in signed.values())
    last = max(item.last for item in signed.values())
    for _, lo, hi in _months(first, last):
        for symbol, day, n, invalid, payload in db.execute(_DAILY, [lo, hi]).fetchall():
            if invalid or symbol not in signed:
                raise ValueError(f'Invalid signed Unified footprint: {symbol}/{day}')
            counts[symbol] += n
            date = datetime.fromtimestamp(day * 86400, UTC)
            yield f'flow/{symbol}/{date:%Y-%m/%d}.json', payload.encode()
    for symbol, item in signed.items():
        if counts[symbol] != item.signed:
            raise ValueError(f'{symbol}: incomplete signed Unified footprint ({counts[symbol]}/{item.signed})')


def parts(root: Path, data: Path) -> Iterator[_Part]:
    """Export one read-only Unified snapshot, never merging overlapping raw feeds."""
    path = sources.no_links(root / 'market.duckdb')
    with tempfile.TemporaryDirectory(prefix='unified-export-') as tmp:
        config = {'threads': 4, 'memory_limit': '1500MB', 'temp_directory': tmp, 'preserve_insertion_order': False}
        with duckdb.connect(str(path), read_only=True, config=config) as db:
            # Snapshot views contain absolute Parquet paths; reject stale copies pointing elsewhere.
            db.execute('SET allowed_directories = ?', [[str(root.resolve())]])
            db.execute('SET enable_external_access = false')
            db.execute('SET lock_configuration = true')
            series, metadata = _metadata(db, data)
            yield 'meta/symbols.json', metadata
            yield from _calendar(db, data)
            for item in series:
                yield from _bars(db, item)
            yield from _flow(db, series)
