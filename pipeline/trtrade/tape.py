"""Nối trang trước snapshot. Checkpoint chỉ tiến cùng giao dịch SQLite đã ghi tape."""
import sqlite3
import time
from decimal import Decimal
from itertools import groupby

from .browser import Chart
from .snapshots import DECODER
from .store import FEEDS, SCALE, archive, price


def _page(raw: str, symbol: str, before: Decimal, floor: Decimal) -> list:
    data = DECODER.decode(raw)
    if data.get('symbol') != symbol or not isinstance(data.get('ticks'), list):
        raise ValueError('Sai mã hoặc payload tickhist')
    previous = floor
    for ts, px, qty, side in data['ticks']:
        if (type(ts) not in (int, Decimal) or not previous <= ts < before
                or type(qty) is not int or not 0 < qty < 2**32
                or type(side) is not int or side not in (0, 1)):
            raise ValueError('Sai thứ tự hoặc biên tickhist')
        price(px, SCALE[symbol])
        previous = ts
    return data['ticks']


def _save_page(db: sqlite3.Connection, symbol: str, rows: list, now: int) -> None:
    # Cùng timestamp luôn cùng khối; giữ cả các giao dịch có bốn cột trùng nhau.
    for _, group in groupby(rows, lambda row: int(row[0]) // 3600):
        text = '[' + ','.join(f'[{t},{p},{q},{s}]' for t, p, q, s in group) + ']'
        archive(db, symbol, 'ticks', text, now)


def recover(db: sqlite3.Connection, chart: Chart, symbol: str, snapshot: dict, *,
            pages: int = 3, recheck: bool = False) -> dict:
    if symbol not in ('NQ', 'ES') or snapshot.get('feed') != FEEDS[symbol]:
        raise ValueError('Sai mã snapshot tick')
    if not snapshot.get('firstPrint'):
        return dict(state='missing', received=0)
    anchor = Decimal(snapshot['firstPrint'])
    floor = Decimal(snapshot['tickFrom'])
    head, _ = DECODER.raw_decode(snapshot['archives']['ticks'], 1)
    if not 0 < floor <= anchor < 2**32 or anchor != head[0]:
        raise ValueError('Sai mốc trang tick')
    previous = db.execute('SELECT floor,anchor,cursor,state FROM tick_checkpoint WHERE symbol=?',
                          (symbol,)).fetchone()
    cursor, received = anchor, 0
    if previous and (floor, anchor) == tuple(map(Decimal, previous[:2])):
        if previous[3] == 'pending':
            cursor = Decimal(previous[2])
        elif not recheck:
            return dict(state=previous[3], received=0, cached=True)
    state = 'pending'
    for _ in range(pages):
        rows = _page(chart.read('tickhist', {'feed': FEEDS[symbol], 'before': str(cursor)}),
                     symbol, cursor, floor)
        now = int(time.time())
        if not rows:
            state = 'exhausted'
        else:
            cursor = Decimal(rows[0][0])
            received += len(rows)
            if cursor == floor:
                state = 'floor'
        with db:
            _save_page(db, symbol, rows, now)
            db.execute('INSERT OR REPLACE INTO tick_checkpoint VALUES (?,?,?,?,?,?)',
                       (symbol, str(floor), str(anchor), str(cursor), state, now))
        if state != 'pending':
            break
    return dict(state=state, received=received, before=str(cursor), floor=str(floor))
