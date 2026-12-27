"""Xuất Footprint M1 theo ngày UTC từ cặp trang FXReplay 5S/eth đã lưu."""

import json
import sqlite3
from calendar import monthrange
from collections.abc import Iterator
from contextlib import closing
from datetime import UTC, datetime
from itertools import groupby
from operator import itemgetter
from pathlib import Path

# Mã wire, số chữ số thập phân của price_raw, bước giá theo đơn vị wire.
INSTRUMENTS = {
    "CL": ("CME_MINI:CL1", 2, 1),
    "ES": ("CME_MINI:ES1", 2, 25),
    "GC": ("CME_MINI:GC", 1, 1),
    "NQ": ("CME_MINI:NQ1", 2, 25),
    "YM": ("CME_MINI:YM1", 0, 1),
}
_DAY = 86400
_Page = tuple[int, int, int, int]  # Đầu ngày, id trang, lo, hi (đã cắt theo ngày).
_Ladders = dict[int, dict[int, list[int]]]


def _pages(db: sqlite3.Connection, symbol: str, start: int, end: int) -> Iterator[_Page]:
    wire, scale, _ = INSTRUMENTS[symbol]
    query = """
        SELECT id, lo, hi FROM pages
        WHERE instrument=? AND interval='5S' AND session='eth' AND hi>? AND lo<?
        ORDER BY lo
    """
    previous = None
    for page, lo, hi in db.execute(query, (wire, start, end)):
        if type(lo) is not int or type(hi) is not int or lo % 5 or hi % 5 or lo >= hi:
            raise ValueError(f"{symbol}: biên trang 5S không hợp lệ, page={page}")
        if previous is not None and lo < previous:
            raise ValueError(f"{symbol}: trang chồng nhau, page={page}")
        previous = hi
        # Tra từng trang theo PK, không đọc body hay sắp xếp cả bảng responses.
        scales = dict(db.execute("SELECT kind, price_scale FROM responses WHERE page_id=?", (page,)))
        if scales != {"footprint": scale, "cvd": scale}:
            raise ValueError(f"{symbol}: thiếu cặp Footprint/CVD hoặc sai price_scale, page={page}")
        left, right = max(start, lo), min(end, hi)
        for day in range(left - left % _DAY, right, _DAY):
            yield day, page, max(day, left), min(day + _DAY, right)


def _accumulate(db: sqlite3.Connection, part: _Page, tick: int, ladders: _Ladders) -> None:
    day, page, lo, hi = part
    bounds = page, day, day + _DAY
    # Hai cursor theo PK (page_id, ts, ...); so delta từng bucket, không dùng CVD tích lũy.
    cells = db.execute("""
        SELECT ts, price_raw, bid, ask FROM footprint_cells
        WHERE page_id=? AND ts>=? AND ts<? ORDER BY ts, price_raw
    """, bounds)
    bars = db.execute("""
        SELECT ts, delta FROM cvd_bars
        WHERE page_id=? AND ts>=? AND ts<? ORDER BY ts
    """, bounds)
    for ts, rows in groupby(cells, itemgetter(0)):
        if type(ts) is not int or ts % 5 or not lo <= ts < hi:
            raise ValueError(f"Bucket 5S lệch lưới hoặc ngoài trang: page={page}, ts={ts}")
        minute = ts - ts % 60
        ladder = ladders.get(minute)
        if ladder is None:
            ladder = ladders[minute] = {}
        delta = 0
        for _, raw, bid, ask in rows:
            if type(raw) is not int or raw % tick:
                raise ValueError(f"Giá lệch tick: page={page}, ts={ts}")
            if type(bid) is not int or type(ask) is not int or bid < 0 or ask < 0:
                raise ValueError(f"Bid/Ask không hợp lệ: page={page}, ts={ts}")
            if not (bid or ask):
                continue
            delta += ask - bid
            level = ladder.get(raw)
            if level is None:
                ladder[raw] = [raw // tick, bid, ask]
            else:
                level[1] += bid
                level[2] += ask
        bar = next(bars, None)
        if bar is None or type(bar[1]) is not int or bar != (ts, delta):
            raise ValueError(f"Footprint khác CVD: page={page}, ts={ts}")
    extra = next(bars, None)
    if extra is not None:
        raise ValueError(f"CVD thiếu Footprint: page={page}, ts={extra[0]}")


def _daily(db: sqlite3.Connection, symbol: str, start: int, end: int) -> Iterator[tuple[str, bytes]]:
    tick = INSTRUMENTS[symbol][2]
    for day, pages in groupby(_pages(db, symbol, start, end), itemgetter(0)):
        ladders: _Ladders = {}
        partial = set()
        previous = day
        for part in pages:
            _, _, lo, hi = part
            # Có thể thiếu bucket đồng thời ở cả hai luồng khi không có giao dịch.
            # Chỉ lấy phút được các trang liên tiếp phủ kín, kể cả khi cắt giữa phút.
            if lo != previous:
                if previous % 60:
                    partial.add(previous - previous % 60)
                if lo % 60:
                    partial.add(lo - lo % 60)
            _accumulate(db, part, tick, ladders)
            previous = hi
        if previous % 60:
            partial.add(previous - previous % 60)
        rows = [(minute, sorted(levels.values())) for minute, levels in ladders.items()
                if levels and minute not in partial]
        if rows:
            date = datetime.fromtimestamp(day, UTC)
            yield f"flow/{symbol}/{date:%Y-%m/%d}.json", json.dumps(rows, separators=(",", ":")).encode()


def partitions(database: Path, symbols: set[str], from_month: str, to_month: str) -> Iterator[tuple[str, bytes]]:
    """Đọc một snapshot chỉ đọc; trả các ngày có dữ liệu trong khoảng tháng UTC gồm cả hai đầu."""
    if not symbols or not symbols <= INSTRUMENTS.keys():
        raise ValueError(f"Cần chọn mã order flow trong {', '.join(INSTRUMENTS)}")
    first = datetime.fromisoformat(f"{from_month}-01T00:00:00+00:00")
    last = datetime.fromisoformat(f"{to_month}-01T00:00:00+00:00")
    if first > last or first.strftime("%Y-%m") != from_month or last.strftime("%Y-%m") != to_month:
        raise ValueError("Khoảng tháng order flow không hợp lệ")
    start = int(first.timestamp())
    end = int(last.timestamp()) + monthrange(last.year, last.month)[1] * _DAY
    from .sources import sqlite_path
    with closing(sqlite3.connect(sqlite_path(database).resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        for symbol in sorted(symbols):
            yield from _daily(db, symbol, start, end)
