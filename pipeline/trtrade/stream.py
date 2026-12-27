"""Thu liên tục trong phiên ETH, nhả khóa giữa các đợt ghi, nối lại bằng snapshot."""
import fcntl
import json
import shutil
import sqlite3
import time
from contextlib import closing, contextmanager
from datetime import datetime
from pathlib import Path

from websockets.exceptions import WebSocketException

from .browser import Chart, Unavailable, workspace
from .snapshots import DECODER
from .store import FEEDS, NY, database, ingest_frame
from .tape import recover


def active(local: datetime) -> bool:
    weekday = local.weekday()
    return (weekday < 5 and local.hour < 17) or (weekday in (6, 0, 1, 2, 3) and local.hour >= 18)


@contextmanager
def writer(root: Path):
    with (root / '.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if shutil.disk_usage(root).free < 2 << 30:
            raise OSError('Không đủ 2 GiB dự phòng')
        yield


def consume(db: sqlite3.Connection, chart: Chart, symbol: str, raw: str, now: int) -> dict:
    packet = DECODER.decode(raw)
    frames = packet['frames'] if 'frames' in packet else [packet]
    result = dict(frames=len(frames), full=0, ticks=0, heat=0, big=0, writes=0)
    for data in frames:
        observed = data['observed']
        if type(observed) is not int or not 0 < observed <= now + 5:
            raise ValueError('Sai thời điểm nhận frame')
        # Không công nhận cây nến đang chạy khi xử lý một batch bị chậm.
        stats = ingest_frame(db, symbol, {**data, 'stream': True}, observed)
        if stats['rejected'] or stats['invalid']:
            raise ValueError('Frame chứa dữ liệu không hợp lệ')
        result['writes'] += stats['writes_including_prior']
        for kind in ('ticks', 'heat', 'big'):
            result[kind] += stats['snapshots'].get(kind, 0)
        if data['full']:
            result['full'] += 1
            if symbol != 'QQQ':
                history = recover(db, chart, symbol, data)
                history['received'] += result.get('history', {}).get('received', 0)
                result['history'] = history
    return result


def _status(root: Path, report: dict) -> None:
    tmp = root / '.stream.tmp'
    tmp.write_text(json.dumps(dict(report, observed=int(time.time())), ensure_ascii=False))
    tmp.replace(root / 'stream.json')


def _drain(root: Path, db: sqlite3.Connection, chart: Chart, report: dict) -> None:
    for symbol, feed in FEEDS.items():
        raw = chart.read(feed, {'stream': True, 'range': 2})
        with writer(root):
            stats = consume(db, chart, symbol, raw, int(time.time()))
        total = report['feeds'].setdefault(symbol, {})
        for key, value in stats.items():
            if key == 'history':
                prior = total.get(key, {})
                total[key] = {**prior, **value, 'received': prior.get('received', 0) + value['received']}
            else:
                total[key] = total.get(key, 0) + value


def _session(root: Path, db: sqlite3.Connection, end: float | None, report: dict) -> None:
    from .history import intraday
    minute = None
    with workspace() as chart:
        while end is not None or active(datetime.now(NY)):
            _drain(root, db, chart, report)
            now = int(time.time())
            if now // 60 != minute:
                with writer(root):
                    report['options'] = intraday(db, chart, now)
                minute = now // 60
            report['state'] = 'streaming'
            _status(root, report)
            if end is not None and time.monotonic() >= end:
                # Vét các bản tin đã đến trong lúc đọc các snapshot ban đầu.
                _drain(root, db, chart, report)
                break
            time.sleep(2)


def stream(root: Path, seconds: int) -> int:
    end = time.monotonic() + seconds if seconds else None
    report = dict(feeds={}, reconnects=0, started=int(time.time()))
    with (root / '.stream.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if not seconds and not active(datetime.now(NY)):
            return 0
        with writer(root):
            db = database(root / 'market.sqlite3')
        with closing(db):
            for attempt in range(4):
                try:
                    _session(root, db, end, report)
                    report['state'] = 'closed'
                    _status(root, report)
                    print(json.dumps(report), flush=True)
                    return 0
                except (Unavailable, WebSocketException, OSError, ValueError, ArithmeticError,
                        KeyError, TypeError, sqlite3.Error) as exc:
                    reason = str(exc) if isinstance(exc, Unavailable) else type(exc).__name__
                    _status(root, dict(report, state='interrupted', error=reason))
                    if (attempt == 3 or seconds or 'http-' in reason or 'đăng nhập' in reason
                            or not isinstance(exc, (Unavailable, WebSocketException, TimeoutError, ConnectionError))):
                        print('Stream: ' + reason, flush=True)
                        return 1
                    report['reconnects'] += 1
                    time.sleep(5 * 2**attempt)
    return 1
