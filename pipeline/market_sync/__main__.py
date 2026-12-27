"""Dịch vụ chạy theo yêu cầu, không cài agent trên VPS."""
import argparse
import json
import os
import re
import sqlite3
import subprocess
import sys
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path

from . import sources, store
from .pull import current, locked, pull, pull_locked, restore_source

DATA = Path('data')
DEFAULT_CACHE = Path.home() / '.cache/market-replay/shards'
TRTRADE_CACHE = Path.home() / '.cache/market-replay/trtrade-shards'
UNIFIED_CACHE = Path.home() / '.cache/market-replay/vps-shards'
UNIFIED_ROOT = Path.home() / '.local/share/market-replay/unified-vdNnpU7i'
INVENTORY = Path('../fxr-crawl/local-inventory.json')


def month(value: str) -> str:
    if not re.fullmatch(r'(?:19|20)\d\d-(?:0[1-9]|1[0-2])', value):
        raise argparse.ArgumentTypeError('Dùng tháng UTC YYYY-MM')
    return value


def selection(value: str) -> set[str]:
    if value == '@all':
        return {value}
    codes = set(value.split(','))
    if any(not re.fullmatch(r'[A-Za-z0-9_-]{1,32}', code) for code in codes):
        raise argparse.ArgumentTypeError('Ví dụ: NQ,ES')
    return codes


def replay_parts(data: Path, symbols: set[str], start: str, end: str,
                 inventory: Path | None) -> Iterator[tuple[str, bytes]]:
    from . import bars
    metadata = sources.no_links(data / 'meta/symbols.json')
    sources.no_links(data / 'bin')
    original = metadata.read_bytes()
    yield 'meta/symbols.json', original
    for file in sorted((data / 'econ').glob('*.jsonl')):
        yield 'econ/' + file.name, sources.no_links(file).read_bytes()
    found = False
    for key, block in bars.partitions(data, symbols, start, end, inventory):
        found = True
        yield key, block
    if not found or metadata.read_bytes() != original:
        raise ValueError('Thiếu nến hoặc metadata đã thay đổi, không công bố')


Part = tuple[str, bytes]


def merge_flow(base: Iterator[Part], additions: Iterator[Part]) -> Iterator[Part]:
    """Ghép phút đã xác minh; xung đột là lỗi, không cộng hai nguồn."""
    extra = dict(additions)
    for key, data in base:
        if key in extra:
            rows = sorted(json.loads(data) + json.loads(extra.pop(key)), key=lambda row: row[0])
            if any(a[0] == b[0] for a, b in zip(rows, rows[1:])):
                raise ValueError(f'Phút đã tồn tại trong Unified: {key}')
            data = json.dumps(rows, separators=(',', ':')).encode()
        yield key, data
    yield from extra.items()


def _push_delta(args: argparse.Namespace) -> int:
    from . import live_delta
    snapshot = {}

    def stream() -> Iterator[Part]:
        for key, block in live_delta.parts(args.unified_root, args.inventory):
            if key == 'fxdelta/manifest.json':
                snapshot.update(json.loads(block))
            yield key, block

    store.push('fxdelta', stream())
    print(json.dumps(snapshot), flush=True)
    return snapshot['high_water']


def sync(args: argparse.Namespace) -> None:
    if args.kind == 'fxdelta':
        _push_delta(args)
        return
    if args.kind == 'unified':
        from . import unified
        parts = unified.parts(args.unified_root, DATA)
        if args.with_delta:
            from . import live_delta
            mark = _push_delta(args)
            parts = merge_flow(parts, live_delta.overlay(args.unified_root, args.inventory, high_water=mark))
        store.push('unified', parts)
        return
    if args.kind == 'trtrade':
        from . import trtrade
        trtrade.sync(args.trtrade_root or trtrade.ROOT, DATA / 'meta/symbols.json')
        return
    from . import flow
    base = {item['symbol'] for item in json.loads(sources.no_links(DATA / 'meta/symbols.json').read_bytes())}
    if args.kind in ('replay', 'flow', 'all'):
        sources.no_links(args.inventory)
    symbols = args.symbols or base
    if not symbols <= base:
        raise ValueError(f'Mã chưa cài: {sorted(symbols - base)}')
    if args.kind in ('replay', 'all'):
        inventory = args.inventory if symbols & {'NQ', 'ES'} else None
        store.push('replay', replay_parts(DATA, symbols, args.start, args.end, inventory))
    if args.kind in ('flow', 'all'):
        codes = symbols & flow.INSTRUMENTS.keys()
        if codes:
            database = sources.paths(args.inventory)[1]
            store.push('flow', flow.partitions(database, codes, args.start, args.end))
        elif args.kind == 'flow':
            raise ValueError('Không có mã order flow trong lựa chọn')
    if args.kind in ('sources', 'all'):
        sources.sync_sources(args.inventory)


def status(verify: bool, kind: str | None = None, revision: str | None = None) -> None:
    for name in ((kind,) if kind else ('replay', 'flow', 'sources')):
        rev, files = store.load(name, revision=revision)
        if verify:
            store.check_remote({entry[0] for entry in files.values()})
        print(f'{name}: {rev}  entries={len(files)}  compressed={sum(e[1] for e in files.values()):,} bytes')
        groups: dict[str, list[str]] = {}
        for key in files:
            if key.startswith(('flow/', 'bars/')):
                prefix, symbol, period, _ = key.split('/')
                groups.setdefault(f'{prefix}/{symbol}', []).append(period)
            elif key.startswith(('trtrade/NQ/', 'trtrade/ES/', 'trtrade/QQQ/')):
                _, symbol, feed, day = key.split('/')
                groups.setdefault(f'{feed}/{symbol}', []).append(day[:10])
        for symbol, periods in sorted(groups.items()):
            print(f'  {symbol:16s} {min(periods)} .. {max(periods)} ({len(periods)} files)')


def run_local(root: Path, port: int, *, trtrade: bool = False, symbols: set[str] | None = None,
              start: str = '', end: str = '', revision: str | None = None,
              unified: bool = False, refresh: bool = False, supplements: bool = False) -> None:
    """Giữ cùng khóa từ lúc tải đến khi thoát, tránh đổi cửa sổ trước exec."""
    binary = Path('bin/replay-server' if unified else 'bin/replay-synced').resolve()
    if not binary.is_file():
        raise ValueError('Chạy make build trước' if unified else 'Chạy make sync-build trước')
    if not 1024 <= port <= 65535:
        raise ValueError('Cổng ngoài khoảng 1024–65535')
    with locked(root, exclusive=bool(symbols)) as lock:
        if unified:
            from .pull import pull_unified_locked, reuse_unified_locked
            if not symbols:
                raise ValueError('Cần chọn cửa sổ Unified')
            window = None if refresh or revision else reuse_unified_locked(
                root, symbols, start, end, supplements=supplements)
            if window is None:
                with store.connection():
                    window = pull_unified_locked(root, symbols, start, end, revision, supplements=supplements)
            else:
                print('Unified: cache đã kiểm tra, không kết nối VPS', flush=True)
        else:
            if symbols:
                pull_locked(root, symbols, start, end, True, trtrade=trtrade, revision=revision)
            window = current(root, trtrade)
        if window is None:
            raise ValueError('Chạy pull trước khi khởi động')
        path = window.resolve(strict=True)
        os.set_inheritable(lock.fileno(), True)
        address = f'127.0.0.1:{port}'
        env = dict(os.environ, HTTP_ADDR=address)
        if unified:
            # Go vẫn giải quyết DB_PATH và config.yaml như khi khởi động local.
            env['MARKET_REPLAY_UNIFIED_DIR'] = str(path)
        else:
            env.pop('MARKET_REPLAY_UNIFIED_DIR', None)
            env['DATA_DIR'] = str(path)
            if not env.get('DB_PATH'):
                state = Path.home() / '.local/state/market-replay'
                state.mkdir(parents=True, exist_ok=True)
                env['DB_PATH'] = str(state / ('synced-trtrade.db' if trtrade else 'synced.db'))
        print(f'http://{address}  market data={path}', flush=True)
        os.execve(binary, [str(binary)], env)


def _arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    actions = parser.add_subparsers(dest='action', required=True)
    up = actions.add_parser('push', help='Đẩy dữ liệu lên VPS')
    up.add_argument('--kind', choices=['all', *store.CATALOGS], default='all', help='all chỉ gồm replay, flow, sources')
    up.add_argument('--with-delta', action='store_true', help='Chốt thêm các cặp NQ đã commit sau ảnh Unified')
    up.add_argument('--trtrade-root', type=Path, help='Kho chứa market.sqlite3; chỉ với --kind trtrade')
    up.add_argument('--inventory', type=Path, default=INVENTORY)
    up.add_argument('--unified-root', type=Path, default=UNIFIED_ROOT)
    down = actions.add_parser('pull', help='Tạo cửa sổ chạy local; tháng UTC gồm cả hai đầu')
    options = down.add_mutually_exclusive_group()
    options.add_argument('--bars-only', action='store_true')
    options.add_argument('--flow-revision', help='Revision flow cho FXReplay')
    options.add_argument('--trtrade', action='store_true')
    options.add_argument('--unified', action='store_true')
    run = actions.add_parser('run', allow_abbrev=False, help='Chạy offline hoặc tải cửa sổ --unified / --trtrade')
    for p in (up, down, run):
        p.add_argument('--symbols', type=selection, required=p is down)
        p.add_argument('--from', dest='start', type=month, required=p is down)
        p.add_argument('--to', dest='end', type=month, required=p is down)
    for p in (down, run):
        p.add_argument('--cache', type=Path)
    source = run.add_mutually_exclusive_group()
    source.add_argument('--trtrade', action='store_true')
    source.add_argument('--unified', action='store_true')
    run.add_argument('--supplements', action='store_true', help='Lấy thêm archive trtrade và pack tham chiếu VPS')
    run.add_argument('--refresh', action='store_true', help='Luôn đối chiếu Unified với VPS trước khi mở')
    run.add_argument('--port', type=int)
    info = actions.add_parser('status', help='Xem biên tháng, không khẳng định giữa kỳ không có gap')
    info.add_argument('--verify', action='store_true')
    info.add_argument('--kind', choices=store.CATALOGS)
    history = actions.add_parser('history', help='Liệt kê revision, bản hiện hành đầu tiên')
    history.add_argument('--kind', choices=store.CATALOGS, required=True)
    recover = actions.add_parser('source', help='Lấy lại SQLite nguyên bản vào file mới')
    recover.add_argument('name', choices=sorted([*sources.TABLES, 'market.sqlite3']))
    recover.add_argument('target', type=Path)
    for p in (down, run, recover, info):
        p.add_argument('--revision', help='SHA-256 manifest của nguồn đã chọn')
    args = parser.parse_args()
    _validate(parser, args)
    return args


def _validate(parser: argparse.ArgumentParser, args: argparse.Namespace) -> None:
    if getattr(args, 'supplements', False) and (not args.unified or args.revision):
        parser.error('--supplements cần Unified hiện hành; không ghép với revision cũ')
    if getattr(args, 'symbols', None) == {'@all'} and not getattr(args, 'unified', False):
        parser.error('@all chỉ dùng với --unified')
    if args.action == 'status' and args.revision and not args.kind:
        parser.error('--revision cần --kind')
    if args.action == 'push':
        if args.kind in ('trtrade', 'unified', 'fxdelta') and (args.symbols or args.start or args.end):
            parser.error(f'push {args.kind} luôn đồng bộ toàn kho, chọn cửa sổ khi pull')
        if args.with_delta and args.kind != 'unified':
            parser.error('--with-delta cần --kind unified')
        if args.trtrade_root and args.kind != 'trtrade':
            parser.error('--trtrade-root cần --kind trtrade')
        args.start = args.start or '1900-01'
        args.end = args.end or datetime.now(UTC).strftime('%Y-%m')
    if args.action in ('pull', 'run'):
        if args.unified:
            args.cache = args.cache or UNIFIED_CACHE
            if any(args.cache.resolve().is_relative_to(other.resolve()) for other in (DEFAULT_CACHE, TRTRADE_CACHE)):
                parser.error('Dùng cache riêng cho Unified')
            if not (args.symbols and args.start and args.end):
                parser.error('Unified cần --symbols --from --to')
        elif args.action == 'run' and args.refresh:
            parser.error('--refresh cần --unified')
        args.cache = args.cache or (TRTRADE_CACHE if args.trtrade else DEFAULT_CACHE)
        if args.trtrade and args.cache.resolve().is_relative_to(DEFAULT_CACHE.resolve()):
            parser.error('Dùng cache khác với FXReplay')
        if args.action == 'run' and (args.symbols or args.start or args.end or args.revision):
            if not ((args.trtrade or args.unified) and args.symbols and args.start and args.end):
                parser.error('Tự tải cần --trtrade hoặc --unified cùng --symbols --from --to')
    if args.action in ('push', 'pull', 'run') and args.start and args.start > args.end:
        parser.error('Tháng đầu phải trước hoặc bằng tháng cuối')


def main() -> None:
    os.umask(0o077)
    args = _arguments()
    if args.action == 'push':
        with store.connection():
            sync(args)
    elif args.action == 'pull' and args.unified:
        from .pull import pull_unified_locked
        with locked(args.cache, exclusive=True), store.connection():
            pull_unified_locked(args.cache, args.symbols, args.start, args.end, args.revision)
    elif args.action == 'pull':
        pull(args.cache, args.symbols, args.start, args.end, not args.bars_only,
             trtrade=args.trtrade, revision=args.revision, flow_revision=args.flow_revision)
    elif args.action == 'run':
        port = args.port if args.port is not None else (18743 if args.unified else 18744)
        run_local(args.cache, port, trtrade=args.trtrade, symbols=args.symbols,
                  start=args.start, end=args.end, revision=args.revision, unified=args.unified, refresh=args.refresh,
                  supplements=args.supplements)
    elif args.action == 'source':
        restore_source(args.name, args.target, revision=args.revision)
    elif args.action == 'history':
        print(*store.history(args.kind), sep='\n')
    else:
        with store.connection():
            status(args.verify, args.kind, args.revision)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, sqlite3.Error, subprocess.SubprocessError) as exc:
        sys.exit(f'market-sync: {exc}')
