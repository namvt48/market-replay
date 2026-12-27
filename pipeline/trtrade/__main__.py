"""Collector trtrade theo phiên New York, không gửi dữ liệu ra VPS."""
import argparse
import json
import os
import sqlite3
import sys
import time
from contextlib import closing
from datetime import date, datetime, timedelta
from pathlib import Path

from websockets.exceptions import WebSocketException

from .browser import Unavailable, workspace
from .history_calendar import session_close
from .news import refresh
from .publish import publish
from .snapshots import DECODER
from .stream import stream, writer
from .tape import recover
from .store import FEEDS, NY, coverage, database, history_days, ingest_frame

ROOT = Path.home() / '.local/state/market-replay/trtrade'
META = Path('data/meta/symbols.json')
SCHEMA_VERSION = 4


def due(now: int) -> str:
    local = datetime.fromtimestamp(now, NY)
    day = local.date() - timedelta(days=int((local.hour, local.minute) < (17, 30)))
    while day.weekday() >= 5:
        day -= timedelta(days=1)
    return day.isoformat()


def market_days(db: sqlite3.Connection, slot: str) -> list[str]:
    # Không dùng ngày của quote QQQ: có cả quote cuối tuần và ngày lễ.
    days = []
    rows = db.execute("SELECT t FROM minutes WHERE symbol='NQ' AND v>0 ORDER BY t DESC LIMIT 14400")
    for (ts,) in rows:
        local = datetime.fromtimestamp(ts, NY)
        if local.hour != 10 or not session_close(local.date()):
            continue
        day = local.date().isoformat()
        if day <= slot and day not in days:
            days.append(day)
            if len(days) == 2:
                break
    return days


def needs_all(db: sqlite3.Connection, symbol: str) -> bool:
    # Không thể bù xa hơn 11k ladder bằng All. Tìm lỗ bên trong phiên gần nhất.
    rows = db.execute('''WITH recent AS (
        SELECT t,ladder IS NULL AS missing FROM minutes WHERE symbol=? ORDER BY t DESC LIMIT 11000
    ), gaps AS (SELECT t,missing,lead(t) OVER(ORDER BY t) AS following FROM recent)
    SELECT t,following,missing FROM gaps WHERE missing OR following>t+60''', (symbol,))
    for ts, following, missing in rows:
        if missing:
            return True
        left, right = datetime.fromtimestamp(ts, NY), datetime.fromtimestamp(following, NY)
        if (left.hour, left.minute) != (16, 59) or (right.hour, right.minute) != (18, 0):
            return True
        if (right.date() - left.date()).days != (2 if left.weekday() == 4 else 0):
            return True
    return False


def collect(db, chart, report: dict) -> None:
    from .history import daily
    for symbol, feed in FEEDS.items():
        stamp = int(time.time())
        days = history_days(db, symbol, stamp)
        if symbol != 'QQQ' and needs_all(db, symbol):
            days = 0
        data = DECODER.decode(chart.read(feed, days))
        stats = ingest_frame(db, symbol, data, data['observed'])
        if days and (stats['disconnected'] or (symbol != 'QQQ' and needs_all(db, symbol))):
            days = 0
            data = DECODER.decode(chart.read(feed, days))
            stats = ingest_frame(db, symbol, data, data['observed'])
        report['feeds'][symbol] = dict(stats, days=days)
        if stats['invalid'] or stats['rejected']:
            report['errors'][symbol] = 'Có dữ liệu bị loại'
        if symbol != 'QQQ':
            if not stats['tail_matched']:
                report['errors'][symbol] = 'Thiếu Footprint tại đuôi'
            tape = recover(db, chart, symbol, data, recheck=True)
            report['feeds'][symbol]['tickhist'] = tape
            if tape['state'] in ('missing', 'pending'):
                report['errors'][symbol] = 'Chưa nối hết tape'
        if stats['disconnected']:
            report['warnings'].append(f'{symbol}: không có overlap, cần kiểm tra khoảng trống')
        if not stats['positive_volume']:
            report['warnings'].append(f'{symbol}: toàn bộ volume bằng 0')
        if stamp - stats['last'] > 36 * 3600:
            report['warnings'].append(f'{symbol}: đuôi cũ trên 36h, kiểm tra lịch nghỉ')
    days = market_days(db, report['slot'])
    if not days:
        report['errors']['options'] = 'Không có phiên NQ để đối chiếu QQQ'
        return
    report['history'] = daily(db, chart, days)
    report['warnings'].extend(report['history']['warnings'])
    report['errors'].update(report['history']['errors'])


def reason(exc: Exception) -> str:
    # Không đưa thông báo ngoại lệ từ browser hoặc payload vào journal.
    if isinstance(exc, Unavailable):
        return str(exc)
    if type(exc) is ValueError and str(exc) in {
        'Sai feed hoặc tick', 'Sai lưới hoặc thứ tự M1', 'Sai biên nến', 'Volume hoặc Delta sai',
        'Không có M1 đã đóng', 'Sai timestamp Footprint', 'Footprint không có nến',
        'Nguồn lùi so với lần trước', 'Giá lệch tick', 'Kiểu giá sai',
    }:
        return str(exc)
    return type(exc).__name__


def save(path: Path, report: dict) -> None:
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    temp.replace(path)


def run(root: Path, scheduled: bool) -> int:
    now = int(time.time())
    slot = due(now)
    status = root / 'status.json'
    last = json.loads(status.read_text()) if status.exists() else {}
    if scheduled and last.get('slot') == slot and last.get('version') == SCHEMA_VERSION:
        if last.get('ok') or now - last['started'] < 50 * 60:
            return 0
    report = dict(version=SCHEMA_VERSION, slot=slot, started=now, feeds={}, errors={}, warnings=[], ok=False)
    try:
        with closing(database(root / 'market.sqlite3')) as db:
            with workspace() as chart:
                collect(db, chart, report)
            refresh(db, report)
            report['coverage'] = coverage(db)
            if report['feeds']:
                publish(db, root, META)
    except (Unavailable, WebSocketException, OSError, sqlite3.Error, ValueError, KeyError, ArithmeticError, TypeError) as exc:
        report['errors']['collector'] = reason(exc)
    report['ended'] = int(time.time())
    report['ok'] = not report['errors'] and len(report['feeds']) == len(FEEDS)
    save(status, report)
    if report['ok']:
        save(root / 'last-success.json', report)
    print(json.dumps({k: v for k, v in report.items() if k != 'coverage'}, ensure_ascii=False))
    return 0 if report['ok'] else 1


def history_run(args: argparse.Namespace) -> int:
    from .history import backfill
    with closing(database(args.root / 'market.sqlite3')) as db:
        if args.publish:
            publish(db, args.root, META)
            return 0
        with workspace() as chart:
            report = backfill(db, chart, args.start, args.end, args.budget)
        save(args.root / 'history.json', report)
        print(json.dumps(report, ensure_ascii=False))
        if not args.no_publish and report['requests'] and db.execute('SELECT 1 FROM minutes LIMIT 1').fetchone():
            publish(db, args.root, META)
        return int(bool(report['errors'] or report['failed']))


def main() -> int:
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--scheduled', action='store_true')
    mode.add_argument('--stream', action='store_true', help='Thu ETH; ngoài phiên chỉ chạy nếu có --seconds')
    mode.add_argument('--backfill', action='store_true')
    mode.add_argument('--publish', action='store_true', help='Chỉ dựng lại chart từ SQLite')
    parser.add_argument('--seconds', type=int, default=0)
    parser.add_argument('--from', dest='start', type=date.fromisoformat, default=date(2024, 1, 1))
    last = date.fromisoformat(due(int(time.time())))
    parser.add_argument('--to', dest='end', type=date.fromisoformat, default=last)
    parser.add_argument('--budget', type=int, default=24)
    parser.add_argument('--no-publish', action='store_true', help='Chờ lượt đối soát để dựng cửa sổ')
    parser.add_argument('--root', type=Path, default=ROOT)
    args = parser.parse_args()
    if args.no_publish and not args.backfill:
        parser.error('--no-publish cần --backfill')
    if args.start > args.end or args.end > last or not 1 <= args.budget <= 128:
        parser.error('Chọn các phiên đã kết thúc và ngân sách 1..128')
    if not 0 <= args.seconds <= 86400 or (args.seconds and not args.stream):
        parser.error('Chỉ dùng --seconds 1..86400 với --stream')
    args.root.mkdir(parents=True, exist_ok=True, mode=0o700)
    if args.stream:
        return stream(args.root, args.seconds)
    with writer(args.root):
        if args.backfill or args.publish:
            return history_run(args)
        return run(args.root, args.scheduled)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (Unavailable, WebSocketException, OSError, sqlite3.Error, ValueError, KeyError, ArithmeticError) as exc:
        sys.exit('trtrade: ' + reason(exc))
