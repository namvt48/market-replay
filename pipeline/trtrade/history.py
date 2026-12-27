"""Hàng đợi lịch sử ETF dùng chung với đối soát cuối phiên và thu trong phiên."""
import sqlite3
import time
from collections.abc import Iterable, Iterator
from datetime import date, datetime, timedelta

from .browser import Chart
from .history_calendar import OPEN, clock, session_close
from .history_payload import Item, Outcome, record
from .store import NY

UW_START = date(2024, 1, 1)
GEX_START = date(2026, 8, 1)
OPTION_START = date(2026, 12, 11)
DAILY_BUDGET = 13
REQUEST_INTERVAL = 0.5
RETRY_DELAYS = (60, 300, 1800)

_SCHEMA = '''
CREATE TABLE IF NOT EXISTS history_queue(
    day TEXT NOT NULL, kind TEXT NOT NULL, ticker TEXT NOT NULL, minute TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING', attempts INTEGER NOT NULL DEFAULT 0,
    next_retry INTEGER NOT NULL DEFAULT 0, observed INTEGER NOT NULL DEFAULT 0,
    actual TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', reconciled TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(day,kind,ticker,minute)
) WITHOUT ROWID
'''
_INSERT = '''
INSERT INTO history_queue(day,kind,ticker,minute,reconciled) VALUES(?,?,?,?,?)
ON CONFLICT(day,kind,ticker,minute) DO UPDATE SET
    status=CASE WHEN status='RETRY' THEN status ELSE 'PENDING' END,
    attempts=CASE WHEN status='RETRY' THEN attempts ELSE 0 END,
    next_retry=CASE WHEN status='RETRY' THEN next_retry ELSE 0 END,
    reconciled=excluded.reconciled
WHERE excluded.reconciled > reconciled AND (minute='' OR status IN ('EMPTY','PARTIAL','FAILED'))
  AND NOT (status='FAILED' AND attempts>=?)
'''
_CHECKPOINT = '''
UPDATE history_queue SET status=?,attempts=?,next_retry=?,observed=?,actual=?,detail=?
WHERE day=? AND kind=? AND ticker=? AND minute=?
'''


def _session(day: date, close: int) -> Iterator[Item]:
    key = day.isoformat()
    yield Item(key, 'drift')
    yield Item(key, 'dark')
    if day >= GEX_START:
        yield Item(key, 'gexday')
        yield Item(key, 'gexday', 'SPY')
    if day >= OPTION_START:
        for minute in range(OPEN, close + 1, 5):
            yield Item(key, 'smile', minute=clock(minute))
            yield Item(key, 'ivwalls', minute=clock(minute))


def _closed(day: date, local: datetime) -> int | None:
    close = session_close(day)
    if day < UW_START or not close or day > local.date():
        return None
    if day == local.date() and local.hour * 60 + local.minute <= close:
        return None
    return close


def _range(start: date, end: date, local: datetime) -> Iterator[Item]:
    day = max(UW_START, start)
    while day <= end:
        if close := _closed(day, local):
            yield from _session(day, close)
        day += timedelta(days=1)


def _enqueue(db: sqlite3.Connection, items: Iterable[Item], reconciled: str = '') -> None:
    with db:
        db.execute(_SCHEMA)
        db.executemany(_INSERT, ((*item, reconciled, len(RETRY_DELAYS) + 1) for item in items))


def _summary() -> dict:
    return dict(requests=0, cached=0, done=0, partial=0, empty=0, retry=0, failed=0, pending=0, errors={}, warnings=[])


def _checkpoint(db: sqlite3.Connection, item: Item, result: Outcome, attempt: int, now: int) -> Outcome:
    next_retry = 0
    if result.status == 'RETRY':
        # flows chỉ trả tape hiện tại. Slot kế tiếp sẽ có request riêng, không gắn nhãn ngược.
        if attempt > len(RETRY_DELAYS) or (item.kind == 'premium' and item.minute):
            result = Outcome('FAILED', result.detail)
        else:
            next_retry = now + RETRY_DELAYS[attempt - 1]
    db.execute(_CHECKPOINT, (result.status, attempt, next_retry, now, result.actual, result.detail, *item))
    return result


def _reuse(db: sqlite3.Connection, item: Item, reconcile: bool) -> bool:
    if item.kind in ('drift', 'dark') and not reconcile:
        # Một kho cũ chưa có hàng đợi vẫn có thể đã thu cả ngày UW.
        close = clock(session_close(date.fromisoformat(item.day)))
        ts = int(datetime.fromisoformat(f'{item.day}T{close}').replace(tzinfo=NY).timestamp())
        row = db.execute('SELECT max(observed) FROM archive WHERE symbol=? AND kind=? AND observed>=?',
                         (item.ticker, f'{item.kind}:{item.day}', ts)).fetchone()
    elif item.kind in ('smile', 'ivwalls'):
        # ts thực trùng chính xác slot khác; không dùng slot gần nhất hoặc giờ yêu cầu thay cho ts.
        ts = int(datetime.fromisoformat(f'{item.day}T{item.minute}').replace(tzinfo=NY).timestamp())
        row = db.execute('''SELECT a.observed FROM archive_bounds b JOIN archive a USING(symbol,kind,sha256)
                            WHERE b.symbol=? AND b.kind=? AND b.last=? AND b.first=? LIMIT 1''',
                         (item.ticker, item.kind, ts, ts)).fetchone()
    else:
        return False
    if not row or row[0] is None:
        return False
    with db:
        db.execute('''UPDATE history_queue SET status='DONE',observed=?,actual=?,detail='archive',next_retry=0
                      WHERE day=? AND kind=? AND ticker=? AND minute=?''', (row[0], item.minute, *item))
    return True


def _fetch(db: sqlite3.Connection, chart: Chart, item: Item, attempt: int, now: int) -> Outcome:
    params = {'ticker': item.ticker, 'date': item.day}
    if item.minute and item.kind != 'premium':
        params['minute'] = item.minute
    # Không giữ transaction khi chờ mạng. Unavailable phải dừng cả lượt thu.
    started = time.monotonic()
    try:
        raw = chart.read(item.kind, params)
        observed = now + int(time.monotonic() - started)
        with db:
            result = record(db, item, raw, observed)
            return _checkpoint(db, item, result, attempt, observed)
    except TimeoutError:
        result = Outcome('RETRY', 'timeout')
    except (KeyError, TypeError, ValueError, ArithmeticError, RecursionError):
        # Không ghi thông báo ngoại lệ chứa dữ liệu từ HTTP vào journal.
        result = Outcome('FAILED', 'Sai dữ liệu hoặc thời điểm')
    with db:
        return _checkpoint(db, item, result, attempt, now + int(time.monotonic() - started))


def _run(db: sqlite3.Connection, chart: Chart, rows: Iterable[tuple], now: int) -> dict:
    report = _summary()
    start = time.monotonic()
    next_request = start
    for day, kind, ticker, minute, attempts, reconcile in rows:
        item = Item(day, kind, ticker, minute)
        if _reuse(db, item, reconcile):
            report['cached'] += 1
            continue
        delay = next_request - time.monotonic()
        if delay > 0:
            time.sleep(delay)
        before = time.monotonic()
        next_request = before + REQUEST_INTERVAL
        result = _fetch(db, chart, item, attempts + 1, now + int(before - start))
        report['requests'] += 1
        report[result.status.lower()] += 1
        key = ':'.join(filter(None, (kind, ticker, day, minute)))
        if result.status == 'FAILED' or (kind == 'premium' and result.status == 'RETRY'):
            report['errors'][key] = result.detail
        elif result.status != 'DONE':
            report['warnings'].append(f'{key} {result.status}: {result.detail}')
    return report


def _drain(db: sqlite3.Connection, chart: Chart, bounds: tuple, now: int, budget: int, daily: bool) -> dict:
    # Danh sách cố định: không bắn lại cùng item trong lượt dài dù đã qua next_retry.
    where = ("day IN (?,?) AND (kind!='premium' OR (day=? AND minute=''))" if daily else
             "day BETWEEN ? AND ? AND kind!='premium'")
    # Tách quota ngày/slot: hàng trăm slot mới mỗi ngày không được chặn UW/GEX cũ.
    # Daily ưu tiên các feed cuối phiên trước khi bù Smile/IV Walls.
    order = 'DESC' if daily else 'ASC'
    query = f'''SELECT day,kind,ticker,minute,attempts,reconciled!='' FROM history_queue
        WHERE {where} AND status IN ('PENDING','RETRY') AND next_retry<=? AND (minute='')=?
        ORDER BY kind='premium' DESC,status='RETRY' DESC,day {order},minute,kind,ticker LIMIT ?'''
    days = db.execute(query, (*bounds, now, True, budget)).fetchall()
    reserve = len(days) if daily else min(len(days), (budget + 1) // 2)
    slots = db.execute(query, (*bounds, now, False, budget - reserve)).fetchall()
    rows = days[:budget - len(slots)] + slots
    report = _run(db, chart, rows, now)
    report['pending'], = db.execute(f'''SELECT count(*) FROM history_queue
        WHERE {where} AND status IN ('PENDING','RETRY')''', bounds).fetchone()
    return report


def backfill(db: sqlite3.Connection, chart: Chart, start: date, end: date, budget: int) -> dict:
    """Thu tối đa budget HTTP request của các phiên đã đóng trong [start, end]."""
    if type(budget) is not int or not 0 <= budget < 2**63 or start > end:
        raise ValueError('Sai khoảng ngày hoặc hạn mức backfill')
    now = int(time.time())
    local = datetime.fromtimestamp(now, NY)
    today = local.date()
    end = min(end, today if _closed(today, local) else today - timedelta(days=1))
    _enqueue(db, _range(start, end, local))
    return _drain(db, chart, (str(start), str(end)), now, budget, False)


def daily(db: sqlite3.Connection, chart: Chart, days: list[str]) -> dict:
    """Đối soát hai phiên gần nhất, chỉ gọi flows cho phiên mới nhất."""
    now = int(time.time())
    local = datetime.fromtimestamp(now, NY)
    days_ny = sorted({date.fromisoformat(day) for day in days}, reverse=True)
    sessions = [(day, close) for day in days_ny if (close := _closed(day, local))][:2]
    if not sessions:
        return _summary()
    latest = sessions[0][0].isoformat()
    items = [Item(latest, 'premium')]
    for day, close in sessions:
        items.extend(_session(day, close))
    _enqueue(db, items, latest)
    with db:
        db.execute('''UPDATE history_queue SET status='FAILED',detail='flows expired',next_retry=0
                      WHERE kind='premium' AND (day<? OR (day=? AND minute!=''))
                      AND status IN ('PENDING','RETRY')''', (latest, latest))
    bounds = (latest, sessions[-1][0].isoformat(), latest)
    return _drain(db, chart, bounds, now, DAILY_BUDGET, True)


def intraday(db: sqlite3.Connection, chart: Chart, now: int) -> dict:
    """Premium mỗi phút, Smile/IV Walls mỗi 5 phút; không tải lặp cùng slot."""
    local = datetime.fromtimestamp(now, NY)
    day = local.date()
    close = session_close(day)
    minute = local.hour * 60 + local.minute
    if not close or not OPEN <= minute <= close:
        return _summary()
    items = [Item(str(day), 'premium', minute=clock(minute))]
    if day >= OPTION_START:
        slot = clock(minute - minute % 5)
        items.extend(Item(str(day), kind, minute=slot) for kind in ('smile', 'ivwalls'))
    _enqueue(db, items)
    rows = []
    deferred = 0
    for item in items:
        row = db.execute('''SELECT attempts,next_retry FROM history_queue
                            WHERE day=? AND kind=? AND ticker=? AND minute=? AND status IN ('PENDING','RETRY')''',
                         item).fetchone()
        if row and row[1] <= now:
            rows.append((*item, row[0], False))
        elif row:
            deferred += 1
    report = _run(db, chart, rows, now)
    report['pending'] = deferred + report['retry']
    return report
