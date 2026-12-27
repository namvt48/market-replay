"""Kiểm danh tính và mốc thực trước khi chuyển dữ liệu lịch sử vào archive."""
import json
import re
import sqlite3
from datetime import date, datetime
from decimal import Decimal
from typing import NamedTuple

from .history_calendar import OPEN, clock, session_close
from .snapshots import DECODER
from .store import NY, archive

_NUMBER_LIMIT = 10**308


class Item(NamedTuple):
    day: str
    kind: str
    ticker: str = 'QQQ'
    minute: str = ''


class Outcome(NamedTuple):
    status: str
    detail: str = ''
    actual: str = ''


def _json(value) -> str:
    # Các mảng phải tách khỏi envelope. Không đi vòng qua float hay đổi số thành chuỗi.
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, list):
        return '[' + ','.join(map(_json, value)) + ']'
    if isinstance(value, dict):
        return '{' + ','.join(json.dumps(k) + ':' + _json(v) for k, v in value.items()) + '}'
    if type(value) is int:
        return str(value)
    return json.dumps(value, allow_nan=False)


def _number(value) -> bool:
    return type(value) in (int, Decimal) and -_NUMBER_LIMIT < value < _NUMBER_LIMIT


def _require(ok: bool) -> None:
    if not ok:
        raise ValueError('Dữ liệu lịch sử sai cấu trúc hoặc thời điểm')


def _stamp(day: str, hm: str, now: int) -> int:
    _require(bool(re.fullmatch(r'[0-2][0-9]:[0-5][0-9]', hm)))
    stamp = int(datetime.fromisoformat(f'{day}T{hm}').replace(tzinfo=NY).timestamp())
    _require(stamp <= now)
    return stamp


def _event(day: str, value, now: int, minute: bool = True) -> None:
    _require(_number(value) and 0 < value <= now and datetime.fromtimestamp(int(value), NY).date().isoformat() == day)
    if minute:
        _require(value % 60 == 0)


def _uw(db, item: Item, data: dict, now: int) -> Outcome:
    day, kind, ticker, _ = item
    _require((data['day'], data['kind'], data['sym']) == (day, kind, ticker))
    dark = kind == 'dark'
    rows = data['prints' if dark else 'ticks']
    _require(isinstance(rows, list))
    if not rows:
        return Outcome('EMPTY', 'UW: 0')
    for row in rows:
        _require(isinstance(row, list) and len(row) == (11 if dark else 10))
        _event(day, row[0], now, not dark)
        _require(all((dark and v is None) or _number(v) for v in row))
        if dark:
            _require(row[1] > 0 and row[2] > 0 and row[2] % 1 == 0 and row[3] >= 0 and
                     row[4] in (-1, 0, 1) and row[5] in (0, 1) and row[10] in (0, 1))
    payload = {'rows': rows}
    if data.get('px') is not None:
        _require(isinstance(data['px'], list))
        for row in data['px']:
            _require(isinstance(row, list) and len(row) >= 5 and all(map(_number, row[1:5])))
            _event(day, row[0], now)
            op, high, low, close = row[1:5]
            _require(0 < low <= min(op, close) <= max(op, close) <= high)
        payload['px'] = data['px']
    archive(db, ticker, f'{kind}:{day}', _json(payload), now)
    return Outcome('DONE')


def _surface(rows: list, day: str, now: int, spot: bool) -> set[str]:
    _require(isinstance(rows, list))
    times = set()
    for row in rows:
        _require(isinstance(row, list) and len(row) == 2)
        hm, value = row
        _stamp(day, hm, now)
        _require(hm not in times)
        times.add(hm)
        if spot:
            _require(_number(value) and value > 0)
            continue
        _require(isinstance(value, dict) and bool(value))
        for strike, greeks in value.items():
            _require(bool(re.fullmatch(r'[0-9]+(?:\.[0-9]+)?', strike)) and Decimal(strike) > 0)
            _require(isinstance(greeks, list) and 1 <= len(greeks) <= 6 and
                     any(v is not None for v in greeks) and all(v is None or _number(v) for v in greeks))
    return times


def _gex(db, item: Item, data: dict, now: int) -> Outcome:
    # Spot có thể còn lịch sử khi không có surface (và ngược lại).
    symbols = ('NQ', 'QQQ') if item.ticker == 'QQQ' else ('ES',)
    common = {'ticker': item.ticker, 'date': item.day}
    times = {}
    invalid = []
    for field in ('spot', 'slices'):
        try:
            times[field] = _surface(data.get(field, []), item.day, now, field == 'spot')
        except (TypeError, ValueError, ArithmeticError):
            invalid.append(field)
            times[field] = set()
    if not any(times.values()):
        return Outcome('FAILED' if invalid else 'EMPTY', 'GEX/spot: ' + (','.join(invalid) or '0'))
    if times['spot']:
        raw = _json(dict(common, spot=data['spot']))
        for symbol in symbols:
            archive(db, symbol, 'spot', raw, now)
    if times['slices']:
        payload = dict(common, slices=data['slices'], source='gexday')
        if all(int(hm[-2:]) % 15 == 0 for hm in times['slices']):
            payload['resolution'] = 15
        else:
            invalid.append('resolution')
        if times['spot']:
            payload['spot'] = data['spot']
        raw = _json(payload)
        for symbol in symbols:
            archive(db, symbol, 'gex', raw, now)
    close = session_close(date.fromisoformat(item.day))
    expected = {clock(i) for i in range(OPEN, close + 1, 15)}
    matched = len(expected & times['slices'] & times['spot'])
    detail = f"gex={len(times['slices'])}, spot={len(times['spot'])}, paired={matched}/{len(expected)}"
    if invalid:
        return Outcome('PARTIAL', detail + ', invalid=' + ','.join(invalid))
    return Outcome('DONE' if matched == len(expected) else 'PARTIAL', detail)


def _expiry(kind: str, exp: dict) -> None:
    _require(isinstance(exp, dict) and date.fromisoformat(exp['exp']).isoformat() == exp['exp'])
    _require(_number(exp['dte']) and exp['dte'] >= 0)
    if 'atm' in exp:
        _require(_number(exp['atm']) and exp['atm'] > 0)
    if kind == 'smile':
        _require(isinstance(exp['pts'], list) and bool(exp['pts']))
        previous = 0
        for pair in exp['pts']:
            _require(isinstance(pair, list) and len(pair) == 2 and all(map(_number, pair)))
            _require(pair[0] > previous and pair[1] > 0)
            previous = pair[0]
    else:
        for key in ('-1', '1', '-2', '2'):
            _require(_number(exp['walls'][key]) and exp['walls'][key] > 0)


def _options(db, item: Item, data: dict, raw: str, now: int) -> Outcome:
    actual = data['ts']
    at = _stamp(item.day, actual, now)
    close = session_close(date.fromisoformat(item.day))
    _require(clock(OPEN) <= actual <= clock(close + 15))
    _require(isinstance(data['exps'], list))
    if not data['exps']:
        return Outcome('EMPTY', 'exps: 0', actual)
    _require(_number(data['spot']) and data['spot'] > 0)
    if data.get('hv20') is not None:
        _require(_number(data['hv20']) and data['hv20'] >= 0)
    for exp in data['exps']:
        _expiry(item.kind, exp)
    # Không đổi ts theo minute yêu cầu. Nếu là lịch sử, vẫn lưu bản thực ở slot sau.
    archive(db, item.ticker, item.kind, raw, now)
    if actual > item.minute:
        return Outcome('PARTIAL', 'ts > minute', actual)
    if _stamp(item.day, item.minute, now) - at >= 300:
        return Outcome('PARTIAL', 'ts thuộc slot trước', actual)
    return Outcome('DONE', actual=actual)


def _premium(db, item: Item, data: dict, raw: str, now: int) -> Outcome:
    rows = data['tape']
    _require(isinstance(rows, list))
    if not rows:
        return Outcome('EMPTY', 'tape: 0')
    last = 0
    for row in rows:
        _require(isinstance(row, list) and len(row) == 4 and all(map(_number, row[1:])))
        if isinstance(row[0], str):
            at = _stamp(item.day, row[0], now)
        else:
            _event(item.day, row[0], now)
            at = int(row[0])
        _require(at > last and row[1] > 0 and row[2] >= 0 and row[3] >= 0)
        last = at
    archive(db, item.ticker, 'premium', raw, now)
    return Outcome('DONE', actual=datetime.fromtimestamp(last, NY).strftime('%H:%M'))


def record(db: sqlite3.Connection, item: Item, raw: str, now: int) -> Outcome:
    data = DECODER.decode(raw)
    _require(isinstance(data, dict))
    if 'http' in data:
        status = data['http']
        _require(type(status) is int and 100 <= status <= 599)
        if status in (202, 408) or status >= 500:
            return Outcome('RETRY', f'HTTP {status}')
        return Outcome('EMPTY' if status in (204, 404) else 'FAILED', f'HTTP {status}')
    if item.kind in ('dark', 'drift'):
        return _uw(db, item, data, now)
    _require((data['ticker'], data['date']) == (item.ticker, item.day))
    if item.kind == 'gexday':
        return _gex(db, item, data, now)
    if item.kind == 'premium':
        return _premium(db, item, data, raw, now)
    return _options(db, item, data, raw, now)
