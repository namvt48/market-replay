"""Xuất riêng các cặp NQ phát sinh sau ảnh Unified, không sao chép SQLite.

Mỗi .bin = JSON header UTF-8 + LF + hai body gốc theo thứ tự và độ dài
trong responses (Footprint rồi CVD). Khôi phục với decode_page của crawler,
dùng roll_up_nq_pair nếu gặp OffGrid. Không ghép delta vào nguồn đã ký.
"""

import json
import re
import sqlite3
from collections.abc import Iterator
from contextlib import closing
from dataclasses import dataclass, field
from datetime import UTC, datetime
from itertools import groupby
from pathlib import Path

import duckdb

from .flow import INSTRUMENTS
from .sources import no_links, paths, sqlite_path

_WIRE, _SCALE, _TICK = INSTRUMENTS['NQ']
_STREAM = (_WIRE, '5S', 'eth')
_MAX_BODY = 8 << 20  # Cùng giới hạn từng HTTP response của crawler.
_COMMON = {'schemaVersion', 'instrument', 'interval', 'tier', 'priceScale', 'tickSize', 'lotSize',
           'cursorMs', 'status', 'session', 'notices', 'bars'}
_Page = tuple[int, int, int]
_Part = tuple[str, bytes]


def _json(data: object) -> bytes:
    return json.dumps(data, separators=(',', ':')).encode()


def _frozen(root: Path, con: duckdb.DuckDBPyConnection) -> list[tuple]:
    stats = json.loads(no_links(root / 'flow.json').read_bytes())
    pages = con.execute('''
        SELECT page_id, instrument, lo, hi FROM read_parquet(?) ORDER BY page_id
    ''', [str(no_links(root / 'flow/pages.parquet'))]).fetchall()
    count = stats['counts']['pages']
    if (not pages or len(pages) != count or stats['counts']['responses'] != 2 * count or
            any(row[0] != expected for expected, row in enumerate(pages, 1)) or
            sum(row[1] == _WIRE for row in pages) != stats['symbols']['NQ']['pages']):
        raise ValueError('flow.json không khớp danh sách trang Unified')
    return pages


def _snapshot(db: sqlite3.Connection, frozen: list[tuple], high_water: int | None) -> tuple[int, list[_Page]]:
    # Crawler chỉ INSERT cặp hoàn chỉnh. Cố định danh sách bằng một SELECT;
    # không giữ read transaction qua nén/SSH, tránh ghim WAL của writer.
    rows = db.execute('''
        SELECT id, instrument, interval, session, lo, hi FROM pages
        WHERE id <= coalesce(?, (SELECT max(id) FROM pages)) ORDER BY id
    ''', (high_water,)).fetchall()
    if len(rows) < len(frozen) or (high_water is not None and len(rows) != high_water):
        raise ValueError('Thiếu trang tới high_water')
    extra = []
    spans = []
    for expected, (page, wire, interval, session, lo, hi) in enumerate(rows, 1):
        if (page != expected or type(lo) is not int or type(hi) is not int or
                lo < 0 or lo >= hi or lo % 5 or hi % 5):
            raise ValueError(f'Thiếu hoặc sai biên trang {expected}')
        if page <= len(frozen):
            if (interval, session) != ('5S', 'eth') or frozen[page - 1] != (page, wire, lo, hi):
                raise ValueError(f'Trang {page} khác ảnh Unified')
        elif (wire, interval, session) == _STREAM:
            extra.append((page, lo, hi))
        if (wire, interval, session) == _STREAM:
            spans.append((lo, hi))
    end = 0
    for lo, hi in sorted(spans):
        if lo < end:
            raise ValueError('Chồng lấn trang NQ 5S')
        end = hi
    return len(rows), extra


def _unique(pairs: list[tuple]) -> dict:
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ValueError('Trùng trường response')
    return data


def _integers(values: list) -> bool:
    return isinstance(values, list) and all(type(v) is int and -(1 << 63) <= v < (1 << 63) for v in values)


def _envelope(kind: str, body: bytes, anchor: int | None, lo: int, hi: int) -> dict:
    # Cho phép đúng các trường dữ liệu thị trường, kể cả bên trong array.
    # Không sửa/ẩn trường lạ: từ chối cả cặp trước khi xuất body nguyên bản.
    data = json.loads(body, object_pairs_hook=_unique)
    allowed = {'segments'} if kind == 'footprint' else {'anchor', 'reset', 'resetBoundaries', 'filtered'}
    if (not isinstance(data, dict) or data.keys() - _COMMON - allowed or
            (data.get('instrument'), data.get('interval'), data.get('session', 'eth')) != _STREAM or
            data.get('status') != 'ready' or data.get('schemaVersion') != '2.0' or
            data.get('priceScale') != _SCALE or data.get('tickSize') != _TICK or
            not _integers([data.get(k, 0) for k in ('tier', 'lotSize', 'cursorMs')]) or
            data.get('cursorMs', 0) < hi * 1000 or data.get('notices', []) != [] or
            data.get('anchor') != anchor or (anchor is not None and not _integers([anchor]))):
        raise ValueError('Sai metadata response NQ hoặc có trường ngoài danh sách')
    if kind == 'footprint':
        if data.get('session') != 'eth' or not isinstance(data.get('segments', []), list):
            raise ValueError('Sai phiên Footprint')
        for seg in data.get('segments', []):
            if (not isinstance(seg, dict) or seg.keys() != {'contract', 'fromSeconds', 'toSeconds'} or
                    not isinstance(seg['contract'], str) or not re.fullmatch(r'NQ[HMUZ][0-9]{4}', seg['contract']) or
                    not _integers([seg['fromSeconds'], seg['toSeconds']])):
                raise ValueError('Sai segment Footprint')
    else:
        resets = data.get('resetBoundaries', [])
        if (data.get('filtered', False) is not False or data.get('reset', 'daily') != 'daily' or
                not _integers(resets) or any(not lo <= ts <= hi or ts % 5 for ts in resets) or
                resets != sorted(set(resets))):
            raise ValueError('Sai reset CVD')
    return data


def _read_pair(db: sqlite3.Connection, part: _Page) -> tuple[list, list, list]:
    page, lo, hi = part
    rows = db.execute('''
        SELECT kind, version, price_scale, anchor,
               CASE WHEN length(body)<=? THEN body END FROM responses
        WHERE page_id=? ORDER BY kind DESC
    ''', (_MAX_BODY, page)).fetchall()
    if [r[0] for r in rows] != ['footprint', 'cvd']:
        raise ValueError(f'Thiếu cặp Footprint/CVD trang {page}')
    metadata, bodies, parsed = [], [], []
    for kind, version, scale, anchor, body in rows:
        if (version, scale) != (2, _SCALE) or not isinstance(body, bytes) or not 0 < len(body) <= _MAX_BODY:
            raise ValueError(f'Sai phiên bản, giá hoặc kích thước trang {page}')
        parsed.append(_envelope(kind, body, anchor, lo, hi))
        metadata.append(dict(kind=kind, version=version, price_scale=scale, anchor=anchor, bytes=len(body)))
        bodies.append(body)
    if parsed[0]['cursorMs'] != parsed[1]['cursorMs']:
        raise ValueError(f'Khác cursor trang {page}')
    return metadata, bodies, parsed


@dataclass
class _Minute:
    contract: str | None
    expected: dict[int, tuple[int, ...]]
    levels: dict[int, dict[int, list[int]]] = field(default_factory=dict)
    conflict: bool = False

    def add(self, ts: int, price: int, bid: int, ask: int, segments: list[dict]) -> None:
        if self.contract:
            contracts = {s['contract'][:3] + s['contract'][-2:] for s in segments
                         if s['fromSeconds'] <= ts <= s['toSeconds']}
            if contracts != {self.contract}:
                self.conflict = True
        levels = self.levels.setdefault(ts - ts % 5, {})
        _add(levels, price, bid, ask)

    def ladder(self) -> list[list[int]]:
        if self.conflict or self.levels.keys() != self.expected.keys():
            return []
        merged = {}
        for ts, levels in self.levels.items():
            op, high, low, close, volume = self.expected[ts]
            if (min(levels) != low or max(levels) != high or op not in levels or close not in levels or
                    sum(b + a for _, b, a in levels.values()) != volume):
                return []
            for price, bid, ask in levels.values():
                _add(merged, price, bid, ask)
        return sorted(merged.values())


def _add(levels: dict, price: int, bid: int, ask: int) -> None:
    entry = levels.get(price)
    if entry is None:
        levels[price] = [price, bid, ask]
    else:
        entry[1] += bid
        entry[2] += ask


def _validate_rows(fp: dict, cvd: dict, part: _Page, candidates: dict[int, _Minute]) -> tuple[int, int]:
    page, lo, hi = part
    rows, cols = fp.get('bars'), cvd.get('bars')
    if (not isinstance(rows, list) or not isinstance(cols, dict) or
            cols.keys() not in ({'t', 'd'}, {'t', 'd', 'hi', 'lo'}) or
            any(not _integers(c) or len(c) != len(rows) for c in cols.values())):
        raise ValueError(f'Sai cột Footprint/CVD trang {page}')
    ts = levels = count = 0
    for row, dt, delta in zip(rows, cols['t'], cols['d'], strict=True):
        if (not _integers(row) or len(row) < 2 or row[0] != dt or dt <= 0 or
                row[1] < 0 or len(row) != 2 + 4 * row[1]):
            raise ValueError(f'Sai hàng Footprint trang {page}')
        ts += dt
        if not lo <= ts <= hi:
            raise ValueError(f'Ngoài biên trang {page}')
        n, price, signed = row[1], 0, 0
        minute = candidates.get(ts - ts % 60) if ts < hi else None
        for i in range(2, 2 + n):
            price += row[i]
            bid, ask, trades = row[i + n], row[i + 2 * n], row[i + 3 * n]
            if row[i] <= 0 or price % _TICK or min(bid, ask, trades) < 0:
                raise ValueError(f'Sai giá hoặc khối lượng trang {page}')
            signed += ask - bid
            if minute is not None and (bid or ask):
                minute.add(ts, price // _TICK, bid, ask, fp.get('segments', []))
        if ts == hi:  # Crawler giữ body nhưng không nhận bucket chưa đóng.
            continue
        if signed != delta:
            raise ValueError(f'Delta CVD sai trang {page}, ts={ts}')
        count += 1
        levels += n
    return count, levels


def _candidates(root: Path, con: duckdb.DuckDBPyConnection, pages: list[_Page]) -> tuple[int, dict[int, _Minute]]:
    if not pages:
        return 0, {}
    # Chỉ lấy phút nằm trọn trong hợp các trang, kể cả khi cắt giữa phút.
    left, right = [], []
    for _, lo, hi in sorted(pages, key=lambda p: p[1]):
        if right and right[-1] == lo:
            right[-1] = hi
        else:
            left.append(lo)
            right.append(hi)
    gaps = con.execute('''
        SELECT ts, o, h, l, c, v, contract FROM read_parquet(?)
        JOIN (SELECT unnest(?) AS lo, unnest(?) AS hi) AS ranges ON ts >= lo AND ts+60 <= hi
        WHERE symbol='NQ' AND ts>=? AND ts<? AND delta IS NULL ORDER BY ts
    ''', [str(no_links(root / 'canonical/NQ.parquet')), left, right, left[0], right[-1]]).fetchall()
    if not gaps:
        return 0, {}
    # Ladder không giữ thứ tự khớp; đối chiếu O/C bằng nến 5S gốc.
    stamps = [g[0] for g in gaps]
    candles = con.execute('''
        SELECT ts, o, h, l, c, v FROM read_parquet(?)
        WHERE symbol='NQ' AND seconds=5 AND ts>=? AND ts<? AND ts-ts%60 IN (SELECT unnest(?))
        ORDER BY ts
    ''', [str(no_links(root / 'bars/NQ.5s.parquet')), stamps[0], stamps[-1] + 60, stamps]).fetchall()
    buckets = {}
    for ts, *values in candles:
        minute = buckets.setdefault(ts - ts % 60, {})
        if ts % 5 or ts in minute:
            raise ValueError('Nến NQ 5S trùng hoặc lệch lưới')
        minute[ts] = tuple(values)
    result = {}
    for ts, op, high, low, close, volume, contract in gaps:
        bars = buckets.get(ts)
        if not bars:
            continue
        observed = (bars[min(bars)][0], max(b[1] for b in bars.values()), min(b[2] for b in bars.values()),
                    bars[max(bars)][3], sum(b[4] for b in bars.values()))
        if observed == (op, high, low, close, volume):
            result[ts] = _Minute(contract, bars)
    return len(gaps), result


def _export(root: Path, inventory: Path, high_water: int | None, raw: bool) -> Iterator[_Part]:
    database = sqlite_path(paths(inventory)[1])
    with closing(sqlite3.connect(database.resolve().as_uri() + '?mode=ro', uri=True)) as db:
        db.execute('PRAGMA query_only=ON')
        with duckdb.connect(config={'threads': 2}) as con:
            frozen = _frozen(root, con)
            mark, pages = _snapshot(db, frozen, high_water)
            missing, candidates = _candidates(root, con, pages)
        stats = dict(version=1, instrument=_WIRE, interval='5S', session='eth', frozen_pages=len(frozen),
                     high_water=mark, pages=len(pages), responses=2 * len(pages), body_bytes=0,
                     lo=min((p[1] for p in pages), default=None), hi=max((p[2] for p in pages), default=None),
                     covered_seconds=sum(hi - lo for _, lo, hi in pages), missing_signed_minutes=missing,
                     wire_rows=0, wire_levels=0)
        for part in pages:
            page, lo, hi = part
            if not raw and not any(ts < hi and ts + 60 > lo for ts in candidates):
                continue
            metadata, bodies, (fp, cvd) = _read_pair(db, part)
            count, levels = _validate_rows(fp, cvd, part, candidates)
            if raw:
                stats['body_bytes'] += sum(map(len, bodies))
                stats['wire_rows'] += count
                stats['wire_levels'] += levels
                header = dict(version=1, id=page, instrument=_WIRE, interval='5S', session='eth',
                              lo=lo, hi=hi, cursor_ms=fp['cursorMs'], responses=metadata)
                yield f'fxdelta/NQ/{page:012d}.bin', b''.join((_json(header), b'\n', *bodies))
    rows = [(ts, ladder) for ts, minute in candidates.items() if (ladder := minute.ladder())]
    if raw:
        yield 'fxdelta/manifest.json', _json(dict(stats, overlay_minutes=len(rows)))
    else:
        for day, items in groupby(rows, lambda row: row[0] // 86400):
            date = datetime.fromtimestamp(day * 86400, UTC)
            yield f'flow/NQ/{date:%Y-%m/%d}.json', _json(list(items))


def parts(root: Path, inventory: Path) -> Iterator[_Part]:
    """Xuất từ trang sau ảnh Unified đến ID đã commit cuối cùng lúc đọc danh sách."""
    yield from _export(root, inventory, None, raw=True)


def overlay(root: Path, inventory: Path, *, high_water: int | None = None) -> Iterator[_Part]:
    """Chỉ các phút bổ sung; người gọi ghép theo ts, không thay cả ngày đã có."""
    yield from _export(root, inventory, high_water, raw=False)
