"""Chỉ công nhận độ phủ kiểm chứng được trên chính cửa sổ Replay đã xuất."""
import json
import sqlite3
from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path

from .store import NY, SCALE


def session(symbol: str, ts: int) -> str:
    local = datetime.fromtimestamp(ts, NY)
    return (local.date() + timedelta(days=int(symbol != 'QQQ' and local.hour >= 18))).isoformat()


def _fold(bucket: dict, ts: int, px: int, qty: int, side: int) -> None:
    # Giữ thứ tự open/close kể cả khi cùng timestamp có nhiều giao dịch giống nhau.
    row = bucket.get(ts)
    if row is None:
        bucket[ts] = [px, px, px, px, qty, qty if side else -qty]
        return
    row[1] = max(px, row[1])
    row[2] = min(px, row[2])
    row[3] = px
    row[4] += qty
    row[5] += qty if side else -qty


def _events(folder: Path, entry: list, ticks: dict, minutes: dict) -> None:
    symbol, kind, day, _, _, *parts = entry
    for i in range(parts[0] if parts else 1):
        suffix = f'.{i}' if i else ''
        path = folder / symbol / kind / f'{day}{suffix}.json'
        for snapshot in json.loads(path.read_bytes(), parse_float=Decimal):
            for event in snapshot['data']:
                ts = int(event[0]) // 60 * 60
                if kind == 'ticks':
                    _, price, qty, side = event
                    _fold(ticks, ts, price * SCALE[symbol], qty, side)
                else:
                    minutes[kind].add(ts)


def _row(symbol: str, day: str, kind: str, status: str, n: int | None, total: int | None, text: str) -> dict:
    return dict(symbol=symbol, day=day, kind=kind, status=status, matched=n, total=total, detail=text)


def _ratio(n: int, total: int) -> str:
    return 'COMPLETE' if n == total and n else 'PARTIAL' if n else 'MISSING'


def _market(symbol: str, day: str, rows: list, ticks: dict, minutes: dict):
    n = len(rows)
    if symbol == 'QQQ':
        volume = sum(r[5] > 0 for r in rows)
        yield _row(symbol, day, 'ohlc', 'UNVERIFIED', n, None, 'Quote minutes · not traded volume')
        yield _row(symbol, day, 'volume', _ratio(volume, n), volume, n, 'Minutes with positive volume')
        return
    # Ngày nghỉ và phiên rút ngắn không thể kết luận đủ nếu chỉ có nến đầu/cuối.
    gaps = (rows[-1][0] - rows[0][0]) // 60 + 1 - n
    regular = n == 1380 and not gaps and datetime.fromtimestamp(rows[0][0], NY).strftime('%H:%M') == '18:00'
    status = 'COMPLETE' if regular else 'PARTIAL' if gaps else 'UNVERIFIED'
    yield _row(symbol, day, 'ohlc', status, n, 1380 if regular else None,
               f'ETH · {gaps} internal minutes absent; closures not inferred')
    count = sum(r[-1] for r in rows)
    yield _row(symbol, day, 'footprint', _ratio(count, n), count, n, 'Validated ladders / stored M1')
    valid = sum(ticks.get(row[0]) == list(row[1:7]) for row in rows)
    seen = sum(row[0] in ticks for row in rows)
    yield _row(symbol, day, 'ticks', _ratio(valid, n), valid, n,
               f'OHLC, volume and delta vs M1 · {seen - valid} mismatched, {n - seen} absent')
    for kind in ('big', 'heat'):
        hit = sum(row[0] in minutes[kind] for row in rows)
        yield _row(symbol, day, kind, 'UNVERIFIED' if hit else 'MISSING', hit, n,
                   'Minutes with events / stored M1 · no guaranteed event cadence')


def _option_rows(db: sqlite3.Connection, symbol: str, entries: list, sessions: dict, start: str):
    options = {kind: {} for kind in ('gex', 'spot', 'levels')}
    if symbol != 'ES':
        options.update({k: {} for k in ('smile', 'ivwalls', 'premium', 'drift', 'dark')})
    for _, kind, day, first, last, *_ in entries:
        if kind in options:
            options[kind][day] = first, last
    jobs = defaultdict(list)
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='history_queue'").fetchone():
        ticker = 'SPY' if symbol == 'ES' else 'QQQ'
        for day, kind, status, n in db.execute('''SELECT day,kind,status,count(*) FROM history_queue
            WHERE ticker=? AND day>=? AND status!='DONE' GROUP BY day,kind,status''',
                                              (ticker, start)):
            jobs[day, 'gex' if kind == 'gexday' else kind].append((status, n))
    for kind, days in options.items():
        targets = set(days) | {d for d, k in jobs if k == kind} | set(sessions)
        for day in sorted(targets):
            issues = jobs[day, kind]
            if day in days:
                first, last = days[day]
                lo, hi = (datetime.fromtimestamp(int(ts), NY) for ts in (first, last))
                status = 'PARTIAL' if issues else 'UNVERIFIED'
                text = f'{lo:%H:%M}–{hi:%H:%M} NY · recorded, publication time not guaranteed'
                if kind == 'levels' and (lo.date().isoformat() > day or
                                         (day in sessions and first > sessions[day][-1][0] + 59)):
                    status, text = 'BLOCKED', 'Published after the last recorded bar'
            elif issues:
                status = 'RETRY' if any(s == 'RETRY' for s, n in issues) else 'MISSING'
                text = 'No usable snapshot'
            else:
                status, text = 'MISSING', 'Not recorded for this NY day'
            if issues:
                text += ' · ' + ', '.join(f'{s}: {n}' for s, n in issues)
            yield _row(symbol, day, kind, status, None, None, text)


def _symbol_rows(db: sqlite3.Connection, folder: Path, symbol: str, entries: list, cutoff: int):
    groups = defaultdict(list)
    for row in db.execute('''SELECT t,o,h,l,c,v,delta,ladder IS NOT NULL FROM minutes
        WHERE symbol=? AND t>=? ORDER BY t''', (symbol, cutoff)):
        groups[session(symbol, row[0])].append(row)
    ticks, minutes = {}, defaultdict(set)
    for entry in entries:
        if entry[1] in ('ticks', 'heat', 'big'):
            _events(folder, entry, ticks, minutes)
    for day, rows in groups.items():
        yield from _market(symbol, day, rows, ticks, minutes)
    yield from _option_rows(db, symbol, entries, groups, date.min.isoformat() if not cutoff else session(symbol, cutoff))


def _strike_clock(folder: Path, entry: list) -> int | None:
    # Không có giờ nguồn cho profile: chỉ tính từ lúc quan sát trong cùng ngày NY.
    symbol, kind, day, _, _, *parts = entry
    for i in range(parts[0] if parts else 1):
        suffix = f'.{i}' if i else ''
        path = folder / symbol / kind / f'{day}{suffix}.json'
        for snapshot in json.loads(path.read_bytes(), parse_float=Decimal):
            stamp, data = snapshot['observed'], snapshot['data']
            if datetime.fromtimestamp(stamp, NY).date().isoformat() != day:
                continue
            profile, premium = data.get('profile'), data.get('premium')
            if not isinstance(profile, dict) or not isinstance(premium, dict):
                continue
            rows, spot = premium.get('rows'), profile.get('spot')
            if (type(spot) in (int, Decimal) and spot > 0 and isinstance(rows, list) and rows
                    and all(isinstance(r, list) and len(r) == 3 and all(type(v) in (int, Decimal) for v in r)
                            and r[0] > 0 and min(r[1:]) >= 0 for r in rows)):
                return stamp
    return None



def write_coverage(db: sqlite3.Connection, folder: Path, tails: dict, *, full: bool = False) -> None:
    index = json.loads((folder / 'index.json').read_bytes())
    by_symbol = defaultdict(list)
    for entry in index:
        by_symbol[entry[0]].append(entry)
        # Cùng định tuyến với worker: NQ dùng UW và IV của QQQ; ES chỉ dùng SPY.
        if entry[0] == 'QQQ' and 'NQ' in tails and entry[1] in ('smile', 'ivwalls', 'premium', 'drift', 'dark'):
            by_symbol['NQ'].append(entry)
    strike = {e[2]: _strike_clock(folder, e) for e in by_symbol.get('QQQ', []) if e[1] == 'premium'}
    rows = []
    for symbol in sorted(tails.keys() | by_symbol.keys()):
        cutoff = 0 if full else max(0, tails.get(symbol, 0) - 45 * 86400)
        rows.extend(_symbol_rows(db, folder, symbol, by_symbol[symbol], cutoff))
        if symbol in ('NQ', 'QQQ'):
            for day, first in sorted(strike.items()):
                if first is None:
                    rows.append(_row(symbol, day, 'premstrike', 'BLOCKED', None, None,
                                     'No valid strike profile observed on this NY day'))
                else:
                    observed = datetime.fromtimestamp(first, NY)
                    rows.append(dict(_row(symbol, day, 'premstrike', 'UNVERIFIED', None, None,
                                          f'First observed {observed:%H:%M:%S} NY'), first=first))
    (folder / 'coverage.json').write_text(json.dumps({'version': 1, 'rows': rows}, separators=(',', ':')))
